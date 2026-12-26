/**
 * A3B-L10: 「委任を取り消す」 on a local copy of Ethereum mainnet, its gas from the app's own guardedQuote (the clients
 * pointed at the copy) and its signing from the app's own signWithNonce (removeDelegation: true). From the PoC in
 * docs/security/poc/2026-12-13-B/del/removal.anvil.test.ts, asserting the fixed behaviour.
 *
 * LOCAL ONLY. It starts its own anvil, forked from a public mainnet RPC (FORK_URL, default publicnode), on port 8593.
 * Every key is made here and thrown away; nothing is sent to a real chain. Run alone:
 *   npx jest -c jest.anvil.config.js src/wallet/__tests__/removalGas.anvil.test.ts --forceExit
 */
import { createTestClient, createWalletClient, http, parseEther, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { REMOVAL_GAS, type FeeQuote, type TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { CALIBUR, CALIBUR_DESIGNATION } from '@/core/sponsored/calibur';
import { signWithNonce } from '@/core/tokens/transfer';

type ChildProcess = { exitCode: number | null; kill(): boolean; once(event: 'exit', listener: () => void): void };
const { spawn } = jest.requireActual('child_process') as { spawn(command: string, args: string[], options: { stdio: 'ignore' }): ChildProcess };

const PORT = 8593;
const URL = `http://127.0.0.1:${PORT}`;
const FORK_URL = process.env.FORK_URL ?? 'https://ethereum-rpc.publicnode.com';
const ANVIL = `${process.env.HOME}/.foundry/bin/anvil`;

let anvil: ChildProcess;
let client: ChainClient;
const transport = http(URL, { timeout: 60_000 });
const testClient = createTestClient({ chain: mainnet, transport, mode: 'anvil' });

// The app's fee quote, with its clients on the copy.
jest.mock('@/wallet/chainState', () => ({ getClient: () => (globalThis as { __client?: unknown }).__client }));
jest.mock('@/wallet/opinions', () => ({ opinions: () => [(globalThis as { __client?: unknown }).__client] }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { guardedQuote } = require('@/wallet/feeQuote') as typeof import('@/wallet/feeQuote');

jest.setTimeout(240_000);

beforeAll(async () => {
  anvil = spawn(ANVIL, ['--fork-url', FORK_URL, '--port', String(PORT), '--silent'], { stdio: 'ignore' });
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

const wait = (hash: Hex) => client.waitForTransactionReceipt({ hash });

async function delegateTo(who: PrivateKeyAccount, to: Address) {
  const helper = privateKeyToAccount(generatePrivateKey());
  await testClient.setBalance({ address: helper.address, value: parseEther('1') });
  const authorization = await who.signAuthorization({ chainId: 1, address: to, nonce: await client.getTransactionCount({ address: who.address }) });
  const r = await wait(await createWalletClient({ account: helper, chain: mainnet, transport }).sendTransaction({ to: helper.address, authorizationList: [authorization] }));
  expect(r.status).toBe('success');
}

const removalTx = (a: Address): TxRequest => ({ from: a, to: a, value: 0n, removeDelegation: true });

async function sendRemoval(key: Hex, a: Address, fee: FeeQuote) {
  const nonce = await client.getTransactionCount({ address: a, blockTag: 'pending' });
  const { raw, hash } = await signWithNonce(client, key, removalTx(a), fee, nonce, 1);
  await client.sendRawTransaction({ serializedTransaction: raw });
  return hash;
}

describe('A3B-L10 委任を取り消す with fixed gas on a mainnet fork', () => {
  it('from Calibur v1.0.0: quoted at 50,000, goes through, the code is gone, the number goes up by 2', async () => {
    const key = generatePrivateKey();
    const me = privateKeyToAccount(key);
    await testClient.setBalance({ address: me.address, value: parseEther('0.01') });
    await delegateTo(me, CALIBUR.address);
    expect(await client.getCode({ address: me.address })).toBe(CALIBUR_DESIGNATION);
    const fee = await guardedQuote(NETWORKS.ethereum, removalTx(me.address));
    expect(fee.gas).toBe(REMOVAL_GAS);
    const before = await client.getTransactionCount({ address: me.address });
    const r = await wait(await sendRemoval(key, me.address, fee));
    expect(r.status).toBe('success');
    expect(r.gasUsed).toBeLessThanOrEqual(46_000n);
    expect(await client.getCode({ address: me.address })).toBeUndefined();
    expect(await client.getTransactionCount({ address: me.address })).toBe(before + 2);
  });

  it('from a delegate whose empty self-call burns millions of gas: still quoted at 50,000, and with ten removals\' worth of ETH the removal goes through', async () => {
    // Loop N times then STOP: PUSH3 N; JUMPDEST; PUSH1 1; SWAP1; SUB; DUP1; PUSH1 4; JUMPI; STOP (26 gas a turn).
    const BURNER: Address = '0x00000000000000000000000000000000000b0b0b';
    await testClient.setCode({ address: BURNER, bytecode: '0x62030d405b600190038060045700' });
    const key = generatePrivateKey();
    const me = privateKeyToAccount(key);
    await delegateTo(me, BURNER);
    // What an estimate through the delegate says (the app's quote before the fix): millions.
    expect(await client.estimateGas({ account: me.address, to: me.address, value: 0n })).toBeGreaterThan(5_000_000n);
    const fee = await guardedQuote(NETWORKS.ethereum, removalTx(me.address));
    expect(fee.gas).toBe(REMOVAL_GAS);
    await testClient.setBalance({ address: me.address, value: 46_000n * fee.maxFeePerGas * 10n });
    const r = await wait(await sendRemoval(key, me.address, fee));
    expect(r.status).toBe('success');
    expect(await client.getCode({ address: me.address })).toBeUndefined();
  });
});
