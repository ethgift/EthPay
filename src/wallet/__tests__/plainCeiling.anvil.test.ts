/**
 * D168 (audit A3-L6): a plain ETH send to a recipient whose code burns gas on receive past the ceiling (a send to a
 * fresh address without code + PLAIN_SEND_CODE_GAS) is refused by the app's own guardedQuote, and nothing is signed;
 * a recipient whose code uses a little gas (as a Safe or an EIP-7702 account does) is quoted, signed with the app's
 * own signWithNonce, and goes through. The estimates are anvil's own, not mocked.
 *
 * LOCAL ONLY. It starts its own anvil with no fork (chain id 1, so the app's Ethereum network signs for it), on port
 * 8597. Every key is made here and thrown away; nothing is sent to a real chain. Run alone:
 *   npx jest -c jest.anvil.config.js src/wallet/__tests__/plainCeiling.anvil.test.ts --forceExit
 */
import { createTestClient, http, parseEther, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { signWithNonce } from '@/core/tokens/transfer';

type ChildProcess = { exitCode: number | null; kill(): boolean; once(event: 'exit', listener: () => void): void };
const { spawn } = jest.requireActual('child_process') as { spawn(command: string, args: string[], options: { stdio: 'ignore' }): ChildProcess };

const PORT = 8597;
const URL = `http://127.0.0.1:${PORT}`;
const ANVIL = `${process.env.HOME}/.foundry/bin/anvil`;

let anvil: ChildProcess;
let client: ChainClient;
const testClient = createTestClient({ chain: mainnet, transport: http(URL, { timeout: 60_000 }), mode: 'anvil' });

// The app's fee quote, with both of its clients on the local chain.
jest.mock('@/wallet/chainState', () => ({ getClient: () => (globalThis as { __client?: unknown }).__client }));
jest.mock('@/wallet/opinions', () => ({ opinions: () => [(globalThis as { __client?: unknown }).__client, (globalThis as { __client?: unknown }).__client] }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { guardedQuote, plainSendGas, PLAIN_SEND_CODE_GAS, RecipientGasTooHigh } = require('@/wallet/feeQuote') as typeof import('@/wallet/feeQuote');

jest.setTimeout(120_000);

beforeAll(async () => {
  anvil = spawn(ANVIL, ['--port', String(PORT), '--chain-id', '1', '--silent'], { stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try {
      client = createChainClient(NETWORKS.ethereum, [], http(URL, { timeout: 60_000 }));
      if ((await client.getChainId()) === 1) break;
    } catch {
      if (i > 150) throw new Error('anvil did not start');
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  (globalThis as { __client?: unknown }).__client = client;
});

afterAll(async () => {
  if (!anvil || anvil.exitCode !== null) return;
  const gone = new Promise<void>((r) => anvil.once('exit', () => r()));
  anvil.kill();
  await gone;
});

// Loop N times on any call, then STOP (26 gas a turn): PUSHn N; JUMPDEST; PUSH1 1; SWAP1; SUB; DUP1; PUSH1 dest; JUMPI; STOP.
/** 200,000 turns: about 5,200,000 gas to take a plain send. */
const BURNER: Address = '0x00000000000000000000000000000000000b0b0b';
const BURNS = '0x62030d405b600190038060045700';
/** 1,000 turns: about 26,000 gas above a plain send, as a contract wallet might use. */
const WALLET: Address = '0x00000000000000000000000000000000000a11e7';
const WALKS = '0x6103e85b600190038060035700';

describe('D168 on a local chain: the plain send gas ceiling refuses, never sends over it', () => {
  it('a recipient that burns millions on receive is refused: no fee, nothing signed, the balance untouched', async () => {
    await testClient.setCode({ address: BURNER, bytecode: BURNS });
    const me = privateKeyToAccount(generatePrivateKey());
    await testClient.setBalance({ address: me.address, value: parseEther('1') });
    const tx = { from: me.address, to: BURNER, value: 10n ** 15n };
    // What the chain itself says (the quote before A3-L6): millions.
    const raw = await client.estimateGas({ account: me.address, to: BURNER, value: 10n ** 15n });
    expect(raw).toBeGreaterThan(5_000_000n);
    const refused = guardedQuote(NETWORKS.ethereum, tx);
    await expect(refused).rejects.toBeInstanceOf(RecipientGasTooHigh);
    await expect(refused).rejects.toMatchObject({ ceiling: 21_000n + PLAIN_SEND_CODE_GAS });
    // The amount screen keeps back no more than the ceiling.
    expect(await plainSendGas('ethereum', me.address, BURNER)).toBe(((21_000n + PLAIN_SEND_CODE_GAS) * 120n) / 100n);
    expect(await client.getBalance({ address: me.address })).toBe(parseEther('1'));
    expect(await client.getTransactionCount({ address: me.address })).toBe(0);
  });

  it('a recipient whose code uses a little gas is quoted under the ceiling, and the send goes through', async () => {
    await testClient.setCode({ address: WALLET, bytecode: WALKS });
    const key = generatePrivateKey();
    const me = privateKeyToAccount(key);
    await testClient.setBalance({ address: me.address, value: parseEther('1') });
    const tx = { from: me.address, to: WALLET, value: 10n ** 15n };
    const fee = await guardedQuote(NETWORKS.ethereum, tx);
    expect(fee.gas).toBeGreaterThan(21_000n);
    expect(fee.gas).toBeLessThan(((21_000n + PLAIN_SEND_CODE_GAS) * 120n) / 100n);
    const { raw } = await signWithNonce(client, key, tx, fee, 0, 1);
    const hash = await client.sendRawTransaction({ serializedTransaction: raw });
    const r = await client.waitForTransactionReceipt({ hash });
    expect(r.status).toBe('success');
    expect(await client.getBalance({ address: WALLET })).toBe(10n ** 15n);
  });

  it('a plain send to an address without code stays at 21,000', async () => {
    const me = privateKeyToAccount(generatePrivateKey());
    await testClient.setBalance({ address: me.address, value: parseEther('1') });
    const fee = await guardedQuote(NETWORKS.ethereum, { from: me.address, to: '0x00000000000000000000000000000000000000c1', value: 1n });
    expect(fee.gas).toBe(21_000n);
  });
});
