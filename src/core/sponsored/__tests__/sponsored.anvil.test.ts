/**
 * 「手数料はお店」 on a local copy of Ethereum mainnet (docs/EIP7702.md §8, release conditions 7 and 11): the customer's
 * wallet and the register, through the app's own code (account.ts, payment.ts, sign.ts, qr.ts, submit.ts and
 * signWithNonce), against the real Calibur v1.0.0 and the real JPYC.
 *
 * LOCAL ONLY. It starts its own anvil, forked from a public mainnet RPC (FORK_URL, default publicnode), on port 8579
 * (not the project's 8545). Every key is made here and thrown away; nothing is sent to a real chain. Run alone:
 *   npx jest -c jest.anvil.config.js src/core/sponsored
 */
import {
  createTestClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  http,
  keccak256,
  pad,
  parseAbi,
  parseEther,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { recoverAuthorizationAddress } from 'viem/utils';
import { mainnet } from 'viem/chains';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { quoteFee } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { signAndSend } from '@/test/chainSend';

import { CALIBUR, CALIBUR_DESIGNATION, caliburAbi, ENTRY_POINT_V08, ENTRY_POINTS, keyHashOf } from '../calibur';
import { leftovers, readAccount, type AccountRead } from '../account';
import { DEADLINE_S, NO_CLEANUP, paymentBatch, type Cleanup, type Order } from '../payment';
import { encodeSponsoredAnswer, parseSponsoredAnswer } from '../qr';
import { signPayment } from '../sign';
import { prepareSponsored } from '../submit';

// Node's own, typed by hand: the app's types have no Node in them.
type ChildProcess = { exitCode: number | null; kill(): boolean; once(event: 'exit', listener: () => void): void };
const { spawn } = jest.requireActual('child_process') as { spawn(command: string, args: string[], options: { stdio: 'ignore' }): ChildProcess };

const PORT = 8579;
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
  // The code at Calibur's address is the pinned code (release condition 3), here too.
  expect(keccak256((await client.getCode({ address: CALIBUR.address }))!)).toBe(CALIBUR.codeHash);
});

afterAll(async () => {
  if (!anvil || anvil.exitCode !== null) return;
  const gone = new Promise<void>((r) => anvil.once('exit', () => r()));
  anvil.kill();
  await gone;
});

/** An RPC that searches the account's whole record: on the copy, the blocks since it was made are the whole record of a new key. */
const wholeRecord = (): ChainClient => ({ ...client, getLogs: ((args: Parameters<ChainClient['getLogs']>[0]) => client.getLogs({ ...args, fromBlock: forkBlock + 1n } as never)) as ChainClient['getLogs'] }) as ChainClient;
/** An RPC that will not search old records (as publicnode and drpc's free plan answer). */
const noRecord = (): ChainClient => ({ ...client, getLogs: (async () => { throw new Error('Archive requests require a personal token'); }) as ChainClient['getLogs'] }) as ChainClient;

const jpyc = (a: Address) => client.readContract({ address: JPYC, abi: erc20Abi, functionName: 'balanceOf', args: [a] });
const wait = (hash: Hex) => client.waitForTransactionReceipt({ hash });

/**
 * Gives `to` JPYC by writing its balance: the storage keys JPYC reads for balanceOf(to) are taken from an access list
 * (it is a proxy with namespaced storage, whose layout is not assumed), and the one that sets the balance is kept.
 */
async function giveJpyc(to: Address, amount: bigint) {
  const { accessList } = await client.createAccessList({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [to] }) });
  const keys = accessList.filter((x) => x.address.toLowerCase() === JPYC.toLowerCase()).flatMap((x) => x.storageKeys);
  for (const index of keys) {
    const was = await client.getStorageAt({ address: JPYC, slot: index });
    await testClient.setStorageAt({ address: JPYC, index, value: pad(toHex(amount), { size: 32 }) });
    // (The proxy's own slot, written over, leaves no token to ask: then it is not that one.)
    if ((await jpyc(to).catch(() => null)) === amount) return;
    await testClient.setStorageAt({ address: JPYC, index, value: was ?? pad('0x0', { size: 32 }) });
  }
  throw new Error('No balance slot found.');
}

function newShop() {
  const key = generatePrivateKey();
  return { key, address: privateKeyToAccount(key).address };
}

/** A customer with JPYC and no ETH at all: the shop pays every fee. */
async function newCustomer(yen = 10_000n) {
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  await giveJpyc(account.address, yen * YEN);
  return { key, account, address: account.address };
}

/** The customer's wallet: reads, (optionally) removes what was left, signs, and answers with the QR's text. */
async function customerSigns(customer: { key: Hex; address: Address }, order: Order, opts: { clean?: boolean; logs?: ChainClient } = {}) {
  const read = await readAccount(client, customer.address, { logClients: [opts.logs ?? wholeRecord()] });
  const block = await client.getBlock();
  const deadline = block.timestamp + BigInt(DEADLINE_S);
  const cleanup: Cleanup = opts.clean && leftovers(read) ? { keys: read.keys, spenders: read.spenders ?? [], resetEntryPoint: read.entryPointChanged } : NO_CLEANUP;
  const batch = paymentBatch({ account: customer.address, order, seq: read.seq, deadline, cleanup });
  const delegateNonce = read.delegation.kind === 'calibur' ? null : await client.getTransactionCount({ address: customer.address, blockTag: 'pending' });
  const s = await signPayment(customer.key, { account: customer.address, order, domain: read.domain, batch, read: cleanup, delegateNonce });
  const text = encodeSponsoredAnswer({ chainId: 1, from: customer.address, nonce: batch.nonce, deadline, signature: s.signature, cleanup, ...(s.authorization ? { authorization: s.authorization } : null) });
  return { read, text };
}

/** The register: reads the QR, makes sure of it, and sends it as its own transaction. */
async function registerSends(shop: { key: Hex; address: Address }, order: Order, text: string) {
  const answer = parseSponsoredAnswer(text);
  if (!answer) throw new Error('Unreadable answer.');
  const r = await prepareSponsored(client, shop.address, order, answer);
  if (!r.ok) return { refused: r.reason };
  const fee = await quoteFee(client, r.prepared.tx);
  const receipt = await wait(await signAndSend(client, shop.key, r.prepared.tx, fee));
  return { receipt, gas: receipt.gasUsed };
}

/** Sends a type-4 transaction from a helper, with the customer's authorization to `delegate` (the zero address takes it off). */
async function delegate(customer: PrivateKeyAccount, to: Address) {
  const helper = privateKeyToAccount(generatePrivateKey());
  await testClient.setBalance({ address: helper.address, value: parseEther('1') });
  const authorization = await customer.signAuthorization({ chainId: 1, address: to, nonce: await client.getTransactionCount({ address: customer.address }) });
  await wait(await createWalletClient({ account: helper, chain: mainnet, transport }).sendTransaction({ to: helper.address, authorizationList: [authorization] }));
}

/** A call the customer makes to itself (as the account's own key may, under Calibur). */
async function selfCall(customer: PrivateKeyAccount, data: Hex) {
  const receipt = await wait(await createWalletClient({ account: customer, chain: mainnet, transport }).sendTransaction({ to: customer.address, data, gas: 400_000n }));
  expect(receipt.status).toBe('success');
}

const read = <T>(account: Address, functionName: 'keyCount' | 'ENTRY_POINT' | 'nativeAllowance' | 'getSeq', args: readonly unknown[] = []) =>
  client.readContract({ address: account, abi: [...caliburAbi, ...extra], functionName, args } as never) as Promise<T>;

describe('release condition 7: a payment whose fee the shop pays, on a copy of mainnet', () => {
  it('first payment: the delegation and the payment in one transaction from the register; the customer pays no fee', async () => {
    const shop = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    const customer = await newCustomer();
    const order: Order = { chainId: 1, token: JPYC, amount: 1000n * YEN, shop: shop.address };

    const { read: r, text } = await customerSigns(customer, order);
    expect(r.delegation).toEqual({ kind: 'none' });
    expect(leftovers(r)).toBe(false);
    expect(text).toContain('&ai=');
    const sent = await registerSends(shop, order, text);
    expect(sent.receipt?.status).toBe('success');
    expect(await client.getCode({ address: customer.address })).toBe(CALIBUR_DESIGNATION);
    expect(await jpyc(shop.address)).toBe(1000n * YEN);
    expect(await jpyc(customer.address)).toBe(9000n * YEN);
    expect(await client.getBalance({ address: customer.address })).toBe(0n);
    // EIP7702.md §3: 110,000 to 121,000 gas on a copy of mainnet.
    expect(sent.gas).toBeLessThan(150_000n);

    // The same answer again: its number is used.
    expect(await registerSends(shop, order, text)).toEqual({ refused: 'used' });

    // Second payment: no delegation in it.
    const order2 = { ...order, amount: 500n * YEN };
    const second = await customerSigns(customer, order2);
    expect(second.read.delegation).toEqual({ kind: 'calibur' });
    expect(second.text).not.toContain('&ai=');
    expect((await registerSends(shop, order2, second.text)).receipt?.status).toBe('success');
    expect(await jpyc(shop.address)).toBe(1500n * YEN);
    expect(await read<bigint>(customer.address, 'getSeq', [0n])).toBe(2n);
  });

  it('refuses another register, another amount, a signature past its deadline, and a direct call by anyone else', async () => {
    const shop = newShop();
    const other = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    await testClient.setBalance({ address: other.address, value: parseEther('1') });
    const customer = await newCustomer();
    const order: Order = { chainId: 1, token: JPYC, amount: 1000n * YEN, shop: shop.address };
    const { text } = await customerSigns(customer, order);

    // Another register reading the same QR, for its own order of the same amount.
    expect(await registerSends(other, { ...order, shop: other.address }, text)).toEqual({ refused: 'mismatch' });
    // This register's order changed after the customer signed.
    expect(await registerSends(shop, { ...order, amount: order.amount + 1n }, text)).toEqual({ refused: 'mismatch' });

    // Someone else sends the very signature straight to the chain: Calibur refuses it (executor is the shop).
    const answer = parseSponsoredAnswer(text)!;
    const prepared = await prepareSponsored(client, shop.address, order, answer);
    if (!prepared.ok) throw new Error(prepared.reason);
    await expect(client.call({ account: other.address, to: customer.address, data: prepared.prepared.tx.data, authorizationList: prepared.prepared.tx.authorizationList })).rejects.toThrow();

    // The delegation's high-s twin: the same signer, but the chain would skip it and the shop pay for nothing.
    const auth = answer.authorization!;
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const twin = { ...auth, s: pad(toHex(N - BigInt(auth.s)), { size: 32 }), yParity: (auth.yParity === 1 ? 0 : 1) as 0 | 1 };
    expect(await recoverAuthorizationAddress({ authorization: { address: CALIBUR.address, chainId: 1, ...twin } })).toBe(customer.address);
    expect(await prepareSponsored(client, shop.address, order, { ...answer, authorization: twin })).toEqual({ ok: false, reason: 'mismatch' });

    // Ten minutes and more on the chain's clock: refused before anything is sent.
    await testClient.increaseTime({ seconds: DEADLINE_S + 60 });
    await testClient.mine({ blocks: 1 });
    expect(await registerSends(shop, order, text)).toEqual({ refused: 'expired' });
    expect(await jpyc(shop.address)).toBe(0n);
  });

  it('replaces another delegate (Calibur v1.1.0) with v1.0.0 in the payment', async () => {
    const shop = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    const customer = await newCustomer();
    await delegate(customer.account, CALIBUR_V110);
    expect(await client.getCode({ address: customer.address })).toBe(`0xef0100${CALIBUR_V110.slice(2).toLowerCase()}`);
    const order: Order = { chainId: 1, token: JPYC, amount: 700n * YEN, shop: shop.address };
    const { read: r, text } = await customerSigns(customer, order);
    expect(r.delegation).toMatchObject({ kind: 'other' });
    expect((await registerSends(shop, order, text)).receipt?.status).toBe('success');
    expect(await client.getCode({ address: customer.address })).toBe(CALIBUR_DESIGNATION);
    expect(await jpyc(shop.address)).toBe(700n * YEN);
  });
});

describe('release condition 11: keys and allowances left by an earlier use of Calibur', () => {
  /**
   * A customer who used Calibur before (under v1.0.0 here; v1.1.0 keeps them in the same storage): a key added, ETH
   * allowances to two spenders (one later put back to 0), the entry point moved to v0.7; then the delegation taken off.
   */
  async function usedBefore(under: Address) {
    const customer = await newCustomer();
    await testClient.setBalance({ address: customer.address, value: parseEther('1') });
    await delegate(customer.account, under);
    const added = privateKeyToAccount(generatePrivateKey());
    const spenderGone = privateKeyToAccount(generatePrivateKey()).address;
    const encode = (functionName: 'approveNative' | 'updateEntryPoint', args: readonly unknown[]) => encodeFunctionData({ abi: caliburAbi, functionName, args } as never);
    await selfCall(customer.account, encodeFunctionData({ abi: extra, functionName: 'register', args: [{ keyType: 2, publicKey: encodeAbiParameters([{ type: 'address' }], [added.address]) }] }));
    await selfCall(customer.account, encode('approveNative', [ERC20ETH, parseEther('0.5')]));
    await selfCall(customer.account, encode('approveNative', [spenderGone, parseEther('0.1')]));
    await selfCall(customer.account, encode('approveNative', [spenderGone, 0n]));
    await selfCall(customer.account, encode('updateEntryPoint', [ENTRY_POINT_V07]));
    // The spender may draw now (the check below is not empty).
    const draw = { account: ERC20ETH, to: customer.address, data: encodeFunctionData({ abi: extra, functionName: 'transferFromNative', args: [customer.address, ERC20ETH, 1n] }) } as const;
    await testClient.setBalance({ address: ERC20ETH, value: parseEther('1') });
    await expect(client.call(draw)).resolves.toBeDefined();
    await delegate(customer.account, zeroAddress);
    expect(await client.getCode({ address: customer.address })).toBeUndefined();
    return { customer, added, spenderGone, draw };
  }

  const expectRead = (r: AccountRead, added: Address, spenderGone: Address) => {
    expect(r.delegation).toEqual({ kind: 'none' });
    expect(r.keys).toEqual([keyHashOf({ keyType: 2, publicKey: encodeAbiParameters([{ type: 'address' }], [added]) })]);
    expect(r.entryPointChanged).toBe(true);
    // Only the allowance that is not 0 now: no call for the one already put back.
    expect(r.spenders).toEqual([ERC20ETH]);
    expect(r.spenders).not.toContain(spenderGone);
    expect(leftovers(r)).toBe(true);
  };

  it('「消して払う」: every key read is removed, the allowance put back to 0 and the entry point reset, in the payment', async () => {
    const shop = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    const { customer, added, spenderGone, draw } = await usedBefore(CALIBUR.address);
    const order: Order = { chainId: 1, token: JPYC, amount: 300n * YEN, shop: shop.address };
    const { read: r, text } = await customerSigns(customer, order, { clean: true });
    expectRead(r, added.address, spenderGone);
    expect(text).toContain('&k=');
    expect(text).toContain('&z=');
    expect(text).toContain('&e=1');
    const sent = await registerSends(shop, order, text);
    expect(sent.receipt?.status).toBe('success');
    expect(await jpyc(shop.address)).toBe(300n * YEN);
    expect(await read<bigint>(customer.address, 'keyCount')).toBe(0n);
    expect(await read<bigint>(customer.address, 'nativeAllowance', [ERC20ETH])).toBe(0n);
    expect(await read<Address>(customer.address, 'ENTRY_POINT')).toBe(ENTRY_POINT_V08);
    await expect(client.call(draw)).rejects.toThrow();
    // Read again after it went through: nothing left.
    const after = await readAccount(client, customer.address, { logClients: [wholeRecord()] });
    expect(after).toMatchObject({ keys: [], spenders: [], entryPointChanged: false });
  });

  it('「消さずに払う」: v1.0.0 goes on and the key, the allowance and the entry point stay as they were', async () => {
    const shop = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    const { customer, added, spenderGone, draw } = await usedBefore(CALIBUR.address);
    const order: Order = { chainId: 1, token: JPYC, amount: 200n * YEN, shop: shop.address };
    const { read: r, text } = await customerSigns(customer, order, { clean: false });
    expectRead(r, added.address, spenderGone);
    expect(text).not.toContain('&k=');
    expect((await registerSends(shop, order, text)).receipt?.status).toBe('success');
    expect(await jpyc(shop.address)).toBe(200n * YEN);
    expect(await read<bigint>(customer.address, 'keyCount')).toBe(1n);
    expect(await read<Address>(customer.address, 'ENTRY_POINT')).toBe(ENTRY_POINT_V07);
    await expect(client.call(draw)).resolves.toBeDefined();
  });

  it('left by v1.1.0: found through v1.0.0 and removed the same way', async () => {
    const shop = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    const { customer, added, spenderGone, draw } = await usedBefore(CALIBUR_V110);
    const order: Order = { chainId: 1, token: JPYC, amount: 100n * YEN, shop: shop.address };
    const { read: r, text } = await customerSigns(customer, order, { clean: true });
    expectRead(r, added.address, spenderGone);
    expect((await registerSends(shop, order, text)).receipt?.status).toBe('success');
    expect(await read<bigint>(customer.address, 'keyCount')).toBe(0n);
    expect(await read<bigint>(customer.address, 'nativeAllowance', [ERC20ETH])).toBe(0n);
    await expect(client.call(draw)).rejects.toThrow();
  });

  it('when no RPC will search the record: the keys and the entry point only, and the payment goes on', async () => {
    const shop = newShop();
    await testClient.setBalance({ address: shop.address, value: parseEther('1') });
    const { customer, draw } = await usedBefore(CALIBUR.address);
    const order: Order = { chainId: 1, token: JPYC, amount: 100n * YEN, shop: shop.address };
    const { read: r, text } = await customerSigns(customer, order, { clean: true, logs: noRecord() });
    expect(r.spenders).toBeNull();
    expect(r.keys).toHaveLength(1);
    expect(text).not.toContain('&z=');
    expect((await registerSends(shop, order, text)).receipt?.status).toBe('success');
    expect(await read<bigint>(customer.address, 'keyCount')).toBe(0n);
    expect(await read<Address>(customer.address, 'ENTRY_POINT')).toBe(ENTRY_POINT_V08);
    // The allowance it could not find stays.
    await expect(client.call(draw)).resolves.toBeDefined();
  });
});
