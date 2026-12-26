/**
 * 「残った鍵を消す」 (audit A3B-M2, the owner's decision D153 of 2026-12-14), on a local copy of Ethereum mainnet against
 * the real Calibur v1.0.0: an account with keys, an ETH allowance and an entry point left by an earlier use of Calibur
 * sends itself one transaction that puts v1.0.0 on and removes them, and the delegation in it can be used by no one
 * else, before or after.
 *
 * LOCAL ONLY. Its own anvil, forked from a public mainnet RPC (FORK_URL, default publicnode), on port 8609. Every key
 * is made here and thrown away; nothing is sent to a real chain. Run alone:
 *   npx jest -c jest.anvil.config.js src/core/sponsored/__tests__/leftoverCleanup.anvil.test.ts --forceExit
 */
import { createTestClient, createWalletClient, encodeAbiParameters, encodeFunctionData, erc20Abi, http, keccak256, pad, parseAbi, parseEther, parseTransaction, toHex, zeroAddress, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { quoteFee, type TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { signWithNonce } from '@/core/tokens/transfer';
import { signAndSend } from '@/test/chainSend';
import { CLEANUP_HEADROOM_PERCENT, guardedQuote } from '@/wallet/feeQuote';

import { cleanupWouldPass, confirmAccount, leftovers, readAccount } from '../account';
import { CALIBUR, CALIBUR_DESIGNATION, caliburAbi, ENTRY_POINT_V08, ENTRY_POINTS } from '../calibur';
import { cleanupData } from '../cleanup';
import { DEADLINE_S, NO_CLEANUP, paymentBatch, type Order } from '../payment';
import { encodeSponsoredAnswer, parseSponsoredAnswer } from '../qr';
import { signPayment } from '../sign';
import { prepareSponsored } from '../submit';

const clients: { primary: ChainClient | null; second: ChainClient | null } = { primary: null, second: null };
jest.mock('@/wallet/chainState', () => ({ getClient: () => clients.primary }));
jest.mock('@/wallet/opinions', () => ({ opinions: () => [clients.primary, clients.second] }));

// Node's own, typed by hand: the app's types have no Node in them.
type ChildProcess = { exitCode: number | null; kill(): boolean; once(event: 'exit', listener: () => void): void };
const { spawn } = jest.requireActual('child_process') as { spawn(command: string, args: string[], options: { stdio: 'ignore' }): ChildProcess };

const PORT = 8609;
const URL = `http://127.0.0.1:${PORT}`;
const FORK_URL = process.env.FORK_URL ?? 'https://ethereum-rpc.publicnode.com';
const ANVIL = `${process.env.HOME}/.foundry/bin/anvil`;
const JPYC: Address = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const CALIBUR_V110: Address = '0x000000005c84F8Fd50b21CAC312528A64437030e';
const ERC20ETH: Address = '0x00000000e20E49e6dCeE6e8283A0C090578F0fb9';
const ENTRY_POINT_V07 = ENTRY_POINTS[1];
const YEN = 10n ** 18n;

const extra = parseAbi([
  'function register((uint8 keyType, bytes publicKey) key)',
  'function transferFromNative(address from, address recipient, uint256 amount) returns (bool)',
  'function execute(((address to, uint256 value, bytes data)[] calls, bool revertOnFailure) batchedCall)',
]);

let anvil: ChildProcess;
let client: ChainClient;
let forkBlock: bigint;
const testClient = createTestClient({ chain: mainnet, transport: http(URL, { timeout: 60_000 }), mode: 'anvil' });
const transport = http(URL, { timeout: 60_000 });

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
  forkBlock = await client.getBlockNumber();
  expect(keccak256((await client.getCode({ address: CALIBUR.address }))!)).toBe(CALIBUR.codeHash);
  clients.primary = client;
  clients.second = client;
});

afterAll(async () => {
  if (!anvil || anvil.exitCode !== null) return;
  const gone = new Promise<void>((r) => anvil.once('exit', () => r()));
  anvil.kill();
  await gone;
});

afterEach(async () => {
  await testClient.setAutomine(true);
});

const wholeRecord = (): ChainClient => ({ ...client, getLogs: ((args: Parameters<ChainClient['getLogs']>[0]) => client.getLogs({ ...args, fromBlock: forkBlock + 1n } as never)) as ChainClient['getLogs'] }) as ChainClient;
const wait = (hash: Hex) => client.waitForTransactionReceipt({ hash });
const jpyc = (a: Address) => client.readContract({ address: JPYC, abi: erc20Abi, functionName: 'balanceOf', args: [a] });
const read = <T,>(account: Address, functionName: 'keyCount' | 'ENTRY_POINT' | 'nativeAllowance', args: readonly unknown[] = []) =>
  client.readContract({ address: account, abi: [...caliburAbi, ...extra], functionName, args } as never) as Promise<T>;

async function giveJpyc(to: Address, amount: bigint) {
  const { accessList } = await client.createAccessList({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [to] }) });
  const keys = accessList.filter((x) => x.address.toLowerCase() === JPYC.toLowerCase()).flatMap((x) => x.storageKeys);
  for (const index of keys) {
    const was = await client.getStorageAt({ address: JPYC, slot: index });
    await testClient.setStorageAt({ address: JPYC, index, value: pad(toHex(amount), { size: 32 }) });
    if ((await jpyc(to).catch(() => null)) === amount) return;
    await testClient.setStorageAt({ address: JPYC, index, value: was ?? pad('0x0', { size: 32 }) });
  }
  throw new Error('No balance slot found.');
}

/** Sends a type-4 transaction from a helper, with the account's authorization to `to` (the zero address takes it off). */
async function delegate(customer: PrivateKeyAccount, to: Address) {
  const helper = privateKeyToAccount(generatePrivateKey());
  await testClient.setBalance({ address: helper.address, value: parseEther('1') });
  const authorization = await customer.signAuthorization({ chainId: 1, address: to, nonce: await client.getTransactionCount({ address: customer.address }) });
  await wait(await createWalletClient({ account: helper, chain: mainnet, transport }).sendTransaction({ to: helper.address, authorizationList: [authorization] }));
}

async function selfCall(customer: PrivateKeyAccount, data: Hex) {
  const receipt = await wait(await createWalletClient({ account: customer, chain: mainnet, transport }).sendTransaction({ to: customer.address, data, gas: 400_000n }));
  expect(receipt.status).toBe('success');
}

/**
 * An account that used Calibur before (under `under`): a key added (whose holder is `thief`), an ETH allowance, the
 * entry point moved to v0.7; then delegated to `now` (the zero address: nothing).
 */
async function usedBefore(under: Address, now: Address = zeroAddress) {
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  await testClient.setBalance({ address: account.address, value: parseEther('1') });
  await giveJpyc(account.address, 1000n * YEN);
  await delegate(account, under);
  const thief = privateKeyToAccount(generatePrivateKey());
  await testClient.setBalance({ address: thief.address, value: parseEther('1') });
  await selfCall(account, encodeFunctionData({ abi: extra, functionName: 'register', args: [{ keyType: 2, publicKey: encodeAbiParameters([{ type: 'address' }], [thief.address]) }] }));
  await selfCall(account, encodeFunctionData({ abi: caliburAbi, functionName: 'approveNative', args: [ERC20ETH, parseEther('0.5')] }));
  await selfCall(account, encodeFunctionData({ abi: caliburAbi, functionName: 'updateEntryPoint', args: [ENTRY_POINT_V07] }));
  await delegate(account, now);
  return { key, account, address: account.address, thief };
}

async function cleanupTx(address: Address) {
  const r = await readAccount(client, address, { logClients: [wholeRecord()] });
  expect(leftovers(r)).toBe(true);
  expect(r.keys).toHaveLength(1);
  expect(r.spenders).toEqual([ERC20ETH]);
  expect(r.entryPointChanged).toBe(true);
  const data = cleanupData(address, { keys: r.keys, spenders: r.spenders ?? [], resetEntryPoint: r.entryPointChanged });
  const tx: TxRequest = { from: address, to: address, value: 0n, data, cleanLeftovers: true };
  return { r, data, tx };
}

describe('D153: 「残った鍵を消す」 by a transaction of the account’s own', () => {
  it.each([
    ['left by v1.0.0, no code now', CALIBUR.address, zeroAddress],
    ['left by v1.1.0, still delegated to it', CALIBUR_V110, CALIBUR_V110],
  ])('%s: v1.0.0 goes on and everything read is removed, in one transaction; the next 「手数料はお店」 payment goes through', async (_, under, now) => {
    const c = await usedBefore(under, now);
    const { r, data, tx } = await cleanupTx(c.address);
    // Other endpoints say the same, and the call goes through on them.
    expect(await confirmAccount([client, client], c.address, r)).toBe(true);
    expect(await cleanupWouldPass([client, client], c.address, 1, data)).toBe(true);
    const fee = await guardedQuote(NETWORKS.ethereum, tx);
    const receipt = await wait(await signAndSend(client, c.key, tx, fee));
    expect(receipt.status).toBe('success');
    // Sent with room to spare (half again over the estimate), and nowhere near the most it may be sent with.
    expect(receipt.gasUsed).toBeLessThan((fee.gas * 100n) / CLEANUP_HEADROOM_PERCENT + 25_000n);
    expect(fee.gas).toBeLessThan(600_000n);

    expect(await client.getCode({ address: c.address })).toBe(CALIBUR_DESIGNATION);
    expect(await read<bigint>(c.address, 'keyCount')).toBe(0n);
    expect(await read<bigint>(c.address, 'nativeAllowance', [ERC20ETH])).toBe(0n);
    expect(await read<Address>(c.address, 'ENTRY_POINT')).toBe(ENTRY_POINT_V08);
    const after = await readAccount(client, c.address, { logClients: [wholeRecord()] });
    expect(after).toMatchObject({ delegation: { kind: 'calibur' }, keys: [], spenders: [], entryPointChanged: false });
    expect(leftovers(after)).toBe(false);

    // The thief's key does nothing now: its own call to execute through the account is refused.
    const steal = encodeFunctionData({ abi: extra, functionName: 'execute', args: [{ calls: [{ to: JPYC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [c.thief.address, 1n] }) }], revertOnFailure: true }] });
    await expect(client.call({ account: c.thief.address, to: c.address, data: steal })).rejects.toThrow();

    // The next 「手数料はお店」 payment: no delegation in it, sent by the register.
    const shopKey = generatePrivateKey();
    const shop = privateKeyToAccount(shopKey).address;
    await testClient.setBalance({ address: shop, value: parseEther('1') });
    const order: Order = { chainId: 1, token: JPYC, amount: 100n * YEN, shop };
    const block = await client.getBlock();
    const deadline = block.timestamp + BigInt(DEADLINE_S);
    const batch = paymentBatch({ account: c.address, order, seq: after.seq, deadline, cleanup: NO_CLEANUP });
    const s = await signPayment(c.key, { account: c.address, order, domain: after.domain, batch, read: NO_CLEANUP, delegateNonce: null });
    expect(s.authorization).toBeUndefined();
    const text = encodeSponsoredAnswer({ chainId: 1, from: c.address, nonce: batch.nonce, deadline, signature: s.signature, cleanup: NO_CLEANUP });
    const p = await prepareSponsored(client, shop, order, parseSponsoredAnswer(text)!);
    if (!p.ok) throw new Error(p.reason);
    expect((await wait(await signAndSend(client, shopKey, p.prepared.tx, await quoteFee(client, p.prepared.tx)))).status).toBe('success');
    expect(await jpyc(shop)).toBe(100n * YEN);
  });

  it('the delegation it carries is good for no one else: not before it is in a block (the number is the one after its own), nor after', async () => {
    const c = await usedBefore(CALIBUR.address);
    const { tx } = await cleanupTx(c.address);
    const fee = await guardedQuote(NETWORKS.ethereum, tx);
    const nonce = await client.getTransactionCount({ address: c.address, blockTag: 'pending' });
    const { raw } = await signWithNonce(client, c.key, tx, fee, nonce, 1);
    const parsed = parseTransaction(raw);
    expect(parsed.type).toBe('eip7702');
    expect(parsed.authorizationList).toHaveLength(1);
    const auth = parsed.authorizationList![0];
    expect(auth.address.toLowerCase()).toBe(CALIBUR.address.toLowerCase());
    expect(auth.nonce).toBe(nonce + 1);

    // Seen in the pool, taken by the thief into a transaction of their own, which runs first: the authorization is
    // skipped (its number is not the account's), so no code goes on and the thief's key does nothing.
    const thief = createWalletClient({ account: c.thief, chain: mainnet, transport });
    const r1 = await wait(await thief.sendTransaction({ to: c.thief.address, authorizationList: [auth], gas: 100_000n }));
    expect(r1.status).toBe('success');
    expect(await client.getCode({ address: c.address })).toBeUndefined();

    // The account's own transaction: v1.0.0 on and everything removed.
    expect((await wait(await client.sendRawTransaction({ serializedTransaction: raw }))).status).toBe('success');
    expect(await read<bigint>(c.address, 'keyCount')).toBe(0n);

    // Taken again afterwards: its number is used up.
    await delegate(c.account, zeroAddress);
    await wait(await thief.sendTransaction({ to: c.thief.address, authorizationList: [auth], gas: 100_000n }));
    expect(await client.getCode({ address: c.address })).toBeUndefined();
  });

  it('an endpoint that names a key the account does not have: the call would fail, so it is never sent', async () => {
    const c = await usedBefore(CALIBUR.address);
    const { r } = await cleanupTx(c.address);
    const made = keccak256(toHex('no such key'));
    const bad = cleanupData(c.address, { keys: [made, ...r.keys], spenders: [], resetEntryPoint: false });
    expect(await cleanupWouldPass([client, client], c.address, 1, bad)).toBe(false);
    // One endpoint only (the other gives no answer): not enough either.
    const silent = { ...client, call: (async () => { throw new Error('fetch failed'); }) as ChainClient['call'] } as ChainClient;
    const { data } = await cleanupTx(c.address);
    expect(await cleanupWouldPass([client, silent], c.address, 1, data)).toBe(false);
    expect(await cleanupWouldPass([client, client], c.address, 1, data)).toBe(true);
  });

  it('signWithNonce refuses anything but removals, to itself, with nothing sent', async () => {
    const c = await usedBefore(CALIBUR.address);
    const { tx } = await cleanupTx(c.address);
    const fee = await guardedQuote(NETWORKS.ethereum, tx);
    const nonce = await client.getTransactionCount({ address: c.address });
    const sign = (t: TxRequest) => signWithNonce(client, c.key, t, fee, nonce, 1);
    await expect(sign({ ...tx, to: c.thief.address })).rejects.toThrow();
    await expect(sign({ ...tx, value: 1n })).rejects.toThrow();
    await expect(sign({ ...tx, removeDelegation: true })).rejects.toThrow();
    const transfer = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [c.thief.address, 1n] });
    const sneaky = encodeFunctionData({ abi: extra, functionName: 'execute', args: [{ calls: [{ to: JPYC, value: 0n, data: transfer }], revertOnFailure: true }] });
    await expect(sign({ ...tx, data: sneaky })).rejects.toThrow();
    const addKey = encodeFunctionData({ abi: extra, functionName: 'execute', args: [{ calls: [{ to: c.address, value: 0n, data: encodeFunctionData({ abi: extra, functionName: 'register', args: [{ keyType: 2, publicKey: encodeAbiParameters([{ type: 'address' }], [c.thief.address]) }] }) }], revertOnFailure: true }] });
    await expect(sign({ ...tx, data: addKey })).rejects.toThrow();
    const allow = encodeFunctionData({ abi: extra, functionName: 'execute', args: [{ calls: [{ to: c.address, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'approveNative', args: [c.thief.address, 1n] }) }], revertOnFailure: true }] });
    await expect(sign({ ...tx, data: allow })).rejects.toThrow();
    await expect(sign(tx)).resolves.toBeDefined();
  });
});
