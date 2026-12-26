/**
 * Hand-written recipes run to the end on the local chain (docs/AI_EXTENSIONS.md
 * M7-6): a token transfer, an allowance followed by a deposit whose floor is
 * worked out from a read, and calls that are not about tokens.
 * Run with `npm run test:anvil`. Uses anvil's public test accounts only.
 */
import { erc20Abi, parseAbi } from 'viem';

import { createChainClient } from '@/core/chain/client';
import { quoteFee } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { waitForOutcome } from '@/core/tokens/transfer';
import { signAndSend } from '@/test/chainSend';

import { DEV_BOARD, DEV_RECIPES, DEV_TOKEN, DEV_VAULT } from '../devFixture';
import type { Recipe } from '../recipe';
import { buildStep, buildSteps, type BuiltStep, type InputValue, type RunEnv } from '../run';
import { chainReader, simulate, wouldFail } from '../simulate';

// anvil's second test account (public). The first one is the emulator's test wallet; it is left alone.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const FRIEND = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65';

const client = createChainClient(NETWORKS.local);
const [sendJpyc, depositToVault, postToBoard, voteYes, sendPicked] = DEV_RECIPES;
const boardAbi = parseAbi(['function posts() view returns (uint256)', 'function yes(uint256) view returns (uint256)']);

const env = (inputs: Record<string, InputValue>): RunEnv => ({ self: ME, inputs, now: Math.floor(Date.now() / 1000), read: chainReader(client) });
const balance = (token: `0x${string}`, who: `0x${string}`) => client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });

async function send(step: BuiltStep): Promise<void> {
  const fee = await quoteFee(client, step.tx);
  const hash = await signAndSend(client, KEY, step.tx, fee);
  expect(await waitForOutcome(client, hash, 10_000)).toBe('confirmed');
}

jest.setTimeout(60_000);

describe('recipes on anvil', () => {
  it('sends a token to an address typed on a screen', async () => {
    const amount = 25n * 10n ** 18n;
    const inputs = { to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: amount, token: DEV_TOKEN } } as const;
    const before = await balance(DEV_TOKEN, FRIEND);
    const step = await buildStep(sendJpyc, 0, env(inputs));
    const sim = await simulate(client, ME, [step.tx]);
    expect(sim).toMatchObject({ kind: 'full', steps: [{ status: 'success' }], changes: [{ token: DEV_TOKEN, symbol: 'JPYC', decimals: 18, diff: -amount }] });
    await send(step);
    expect((await balance(DEV_TOKEN, FRIEND)) - before).toBe(amount);
  });

  it('allows the vault, then deposits with a floor worked out from a read', async () => {
    const amount = 100n * 10n ** 18n;
    const shares = (amount * 98n) / 100n;
    const inputs = { amount: { kind: 'amount', value: amount, token: DEV_TOKEN } } as const;
    const sharesBefore = await balance(DEV_VAULT, ME);
    const tokensBefore = await balance(DEV_TOKEN, ME);

    // The whole run, tried before anything is sent: the deposit only goes through after the allowance.
    const all = await buildSteps(depositToVault, env(inputs));
    expect(all[1].values.find((v) => v.id === 'floor')?.value).toBe((shares * 995n) / 1000n);
    const sim = await simulate(client, ME, all.map((s) => s.tx));
    expect(wouldFail(sim)).toBeNull();
    expect(sim).toMatchObject({ kind: 'full', steps: [{ status: 'success' }, { status: 'success' }] });
    const changes = sim.kind === 'full' ? sim.changes : [];
    expect(changes).toEqual(
      expect.arrayContaining([
        { token: DEV_TOKEN, symbol: 'JPYC', decimals: 18, diff: -amount },
        { token: DEV_VAULT, symbol: 'vJPYC', decimals: 18, diff: shares },
      ]),
    );
    // Alone, before the allowance, the deposit would fail, and the reason is readable.
    const alone = await simulate(client, ME, [all[1].tx]);
    expect(wouldFail(alone)).toEqual({ status: 'failure', reason: 'allowance', code: '0x08c379a0' });

    await send(await buildStep(depositToVault, 0, env(inputs)));
    // Built again once the allowance is in: reads are fresh for each step.
    await send(await buildStep(depositToVault, 1, env(inputs)));
    expect((await balance(DEV_VAULT, ME)) - sharesBefore).toBe(shares);
    expect(tokensBefore - (await balance(DEV_TOKEN, ME))).toBe(amount);
  });

  it('shows before sending that a floor set too high would fail', async () => {
    const greedy = JSON.parse(JSON.stringify(depositToVault)) as Recipe;
    // Ask for twice the shares the vault quotes.
    greedy.values[1] = { id: 'scaled', kind: 'calc', op: 'mul', a: { value: 'quote' }, b: { uint: '2000' } };
    const all = await buildSteps(greedy, env({ amount: { kind: 'amount', value: 10n ** 18n, token: DEV_TOKEN } }));
    const sim = await simulate(client, ME, all.map((s) => s.tx));
    expect(sim).toMatchObject({ kind: 'full', steps: [{ status: 'success' }, { status: 'failure', reason: 'too few shares' }] });
  });

  it('posts a message with a tip and votes: calls that are not about tokens', async () => {
    const tip = 10n ** 15n;
    const postsBefore = await client.readContract({ address: DEV_BOARD, abi: boardAbi, functionName: 'posts' });
    const boardBefore = await client.getBalance({ address: DEV_BOARD });
    const post = await buildStep(
      postToBoard,
      0,
      env({ topic: { kind: 'number', value: 7n }, message: { kind: 'text', value: 'こんにちは、掲示板' }, tip: { kind: 'amount', value: tip, token: null } }),
    );
    const sim = await simulate(client, ME, [post.tx]);
    expect(sim).toMatchObject({ kind: 'full', steps: [{ status: 'success' }], changes: [{ token: null, diff: -tip }] });
    await send(post);
    expect((await client.readContract({ address: DEV_BOARD, abi: boardAbi, functionName: 'posts' })) - postsBefore).toBe(1n);
    expect((await client.getBalance({ address: DEV_BOARD })) - boardBefore).toBe(tip);

    // A proposal number nobody has voted on yet (the chain may be reused between runs).
    const proposal = BigInt(Date.now());
    const vote = await buildStep(voteYes, 0, env({ proposal: { kind: 'number', value: proposal } }));
    await send(vote);
    expect(await client.readContract({ address: DEV_BOARD, abi: boardAbi, functionName: 'yes', args: [proposal] })).toBe(1n);
    // A second vote on the same proposal is refused by the contract, and the simulation says so first.
    expect(wouldFail(await simulate(client, ME, [vote.tx]))).toEqual({ status: 'failure', reason: 'already voted', code: '0x08c379a0' });
  });

  it('sends a token picked on a screen', async () => {
    const before = await balance(DEV_TOKEN, FRIEND);
    const step = await buildStep(
      sendPicked,
      0,
      env({ token: { kind: 'token', address: DEV_TOKEN }, to: { kind: 'address', address: FRIEND }, amount: { kind: 'amount', value: 3n, token: DEV_TOKEN } }),
    );
    await send(step);
    expect((await balance(DEV_TOKEN, FRIEND)) - before).toBe(3n);
  });
});
