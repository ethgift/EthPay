/**
 * The whole read-only pipeline against the real public services
 * (`npm run test:live`): published source from the public repository, a
 * draft resolved into a recipe with ABIs from that source, transactions
 * built from it, and a trial run on a public node. Nothing is signed or
 * sent, and only well-known public addresses are used.
 */
import { createChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';

import { resolveDraft } from '../draft';
import { signatureOf } from '../recipe';
import { buildSteps, type InputValue, type RunEnv } from '../run';
import { chainReader, simulate, wouldFail } from '../simulate';
import { createSourceBook, lookUpSource, type Fetcher } from '../source';

// Wrapped Ether and USD Coin on Ethereum: among the best known contracts there are.
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
// A well-known public address that held ether and some USDC when this was written (2026-12-04), and one
// the USDC contract had on its block list then. If either stops being so, this check needs new addresses.
const HOLDER = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const BLOCKED = '0x28C6c06298d514Db089934071355E5743bf21d60';
const SOMEONE = '0x000000000000000000000000000000000000dEaD';

/** The repository asks clients to name themselves; a check run from a developer's machine says just that. */
const fetcher: Fetcher = async (url, init) => {
  const res = await fetch(url, { headers: { ...init.headers, 'user-agent': 'wallet-dev-check/0.1 (read-only test)' } });
  return { status: res.status, json: () => res.json() as Promise<unknown> };
};

const client = createChainClient(NETWORKS.ethereum);
const env = (self: `0x${string}`, inputs: Record<string, InputValue>): RunEnv => ({ self, inputs, now: Math.floor(Date.now() / 1000), read: chainReader(client) });

jest.setTimeout(120_000);

describe('published source, as the public repository serves it', () => {
  it('gives a plain contract with usable functions', async () => {
    const r = await lookUpSource(fetcher, 1, WETH);
    expect(r.status).toBe('verified');
    if (r.status !== 'verified') return;
    expect(r.source.name).toBe('WETH9');
    expect(r.source.functions.map(signatureOf)).toEqual(expect.arrayContaining(['deposit()', 'withdraw(uint256)', 'balanceOf(address)']));
    expect(r.source.implementation).toBeUndefined();
  });

  it('tells a proxy, and its implementation is published too', async () => {
    const proxy = await lookUpSource(fetcher, 1, USDC);
    expect(proxy.status).toBe('verified');
    if (proxy.status !== 'verified') return;
    expect(proxy.source.implementation).toBeDefined();
    const impl = await lookUpSource(fetcher, 1, proxy.source.implementation!.address);
    expect(impl.status).toBe('verified');
    if (impl.status === 'verified') expect(impl.source.functions.map(signatureOf)).toContain('transfer(address,uint256)');
  });

  it('says so for an address with no published source, and for a chain it does not cover', async () => {
    expect(await lookUpSource(fetcher, 1, SOMEONE)).toEqual({ status: 'unverified' });
    // A chain id the repository has never heard of.
    expect(await lookUpSource(fetcher, 9429413, WETH)).toEqual({ status: 'unsupported-chain' });
  });
});

describe('a draft becomes a recipe, and its run can be tried on a public node', () => {
  it('wraps the network coin: one payable call, with the amount as its value', async () => {
    const book = createSourceBook({ fetcher, chainId: 1 });
    const draft = {
      name: 'Wrap',
      description: 'Calls deposit() with the amount as value.',
      inputs: [{ id: 'amount', kind: 'amount', label: 'Amount', token: { native: true } }],
      values: [],
      steps: [{ kind: 'call', to: { address: WETH }, function: 'deposit()', args: [], value: { input: 'amount' } }],
    };
    const r = await resolveDraft(draft, book, 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.recipe.contracts).toMatchObject([{ address: WETH, name: 'WETH9' }]);
    const amount = 10n ** 15n;
    const steps = await buildSteps(r.recipe, env(HOLDER, { amount: { kind: 'amount', value: amount, token: null } }));
    const sim = await simulate(client, HOLDER, steps.map((s) => s.tx));
    expect(sim.kind).toBe('full');
    expect(wouldFail(sim)).toBeNull();
    const changes = sim.kind === 'full' ? sim.changes : [];
    expect(changes).toEqual(expect.arrayContaining([{ token: null, symbol: null, decimals: 18, diff: -amount }, { token: WETH, symbol: 'WETH', decimals: 18, diff: amount }]));
  });

  it('sends a token that lives behind a proxy, with the function taken from the implementation', async () => {
    const book = createSourceBook({ fetcher, chainId: 1 });
    const draft = {
      name: 'Send USDC',
      description: '',
      inputs: [
        { id: 'to', kind: 'address', label: 'To' },
        { id: 'amount', kind: 'amount', label: 'Amount', token: { address: USDC } },
      ],
      values: [{ id: 'held', kind: 'read', label: 'Held', unit: { address: USDC }, to: { address: USDC }, function: 'balanceOf(address)', args: [{ self: true }] }],
      steps: [{ kind: 'call', to: { address: USDC }, function: 'transfer(address,uint256)', args: [{ input: 'to' }, { input: 'amount' }] }],
    };
    // The read is there to be refused: a value nobody uses is not allowed.
    const unused = await resolveDraft(draft, book, 1);
    expect(!unused.ok && unused.problems.join(' ')).toContain('"held" is never used');
    const r = await resolveDraft({ ...draft, values: [] }, book, 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.recipe.contracts[0].implementation).toBeDefined();
    const amount = 1_000_000n; // 1 USDC
    const run = async (from: `0x${string}`) => {
      const steps = await buildSteps(r.recipe, env(from, { to: { kind: 'address', address: SOMEONE }, amount: { kind: 'amount', value: amount, token: USDC } }));
      return simulate(client, from, steps.map((s) => s.tx));
    };
    const sim = await run(HOLDER);
    expect(wouldFail(sim)).toBeNull();
    expect(sim.kind === 'full' && sim.changes).toEqual([{ token: USDC, symbol: 'USDC', decimals: 6, diff: -amount }]);
    // This token refuses some accounts; the trial run says so, in the contract's own words, before anything is sent.
    expect(wouldFail(await run(BLOCKED))).toEqual({ status: 'failure', reason: 'Blacklistable: account is blacklisted' });
  });

  it('shows before anything is sent that a call would fail, with the contract\'s own reason when it gives one', async () => {
    const book = createSourceBook({ fetcher, chainId: 1 });
    const draft = {
      name: 'Unwrap',
      description: '',
      inputs: [{ id: 'amount', kind: 'amount', label: 'Amount', token: { address: WETH } }],
      values: [],
      steps: [{ kind: 'call', to: { address: WETH }, function: 'withdraw(uint256)', args: [{ input: 'amount' }] }],
    };
    const r = await resolveDraft(draft, book, 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // An address that holds no wrapped ether cannot unwrap any.
    const steps = await buildSteps(r.recipe, env(SOMEONE, { amount: { kind: 'amount', value: 10n ** 30n, token: WETH } }));
    const sim = await simulate(client, SOMEONE, steps.map((s) => s.tx));
    expect(wouldFail(sim)).toMatchObject({ status: 'failure' });
  });
});
