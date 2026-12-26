/**
 * The one number allocator (docs/security/fixes/clock-send.md §4; audit M10, R2-L19): every new transaction of an
 * account on a network takes its number here, one caller at a time, after the one before has written its own in the
 * activity list. The real txActivity / activityStore / chainState / opinions; fetch is a fake chain (nothing leaves
 * the test). A public test key only.
 */
import { numberToHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { addTx } from '@/core/activity/activity';
import type { FeeQuote } from '@/core/chain/fees';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { sealCall } from '../activityStore';
import { getHistoryStore } from '../chainState';
import { nonceUsed, withNonce } from '../nonces';
import { checkAll, getActivityStore, resetTxActivity, sendNow, type SendInput } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
// The integrity key, made up for the tests: the seal of a sent call (audit L30).
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SHOP = '0x00000000000000000000000000000000000000aa' as Address;
const URLS = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY) };
const fee: FeeQuote = { gas: 21_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * 30n * 10n ** 9n, likelyFee: 1n };
const send = (value: bigint, over: Partial<SendInput> = {}) =>
  sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: SHOP, value }, fee, fn: '送金', site: null, kind: 'send', ...over });
const list = () => getActivityStore().get();

let chain: FakeChain;
let net: { restore(): void };
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of URLS) chain.rpc(url);
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
});
afterEach(() => net.restore());

const everyRpc = (mode: string) => chain.rpcs.forEach((r) => (r.send = mode));

it('two sends at once, while no RPC has seen the first yet, get 7 and 8, never the same number', async () => {
  everyRpc('down');
  const [a, b] = await Promise.all([send(1n), send(2n)]);
  expect([a.nonce, b.nonce]).toEqual([7, 8]);
  expect(list().map((r) => r.nonce).sort()).toEqual([7, 8]);
  // Both are written down as perhaps out, each with its own bytes.
  expect(list().every((r) => r.state === 'sent' && r.delivery === 'unknown' && Object.keys(r.raws ?? {}).length === 1)).toBe(true);
});

it('the second caller does not get a number before the first has written its transaction down', async () => {
  const order: string[] = [];
  let write!: () => void;
  const first = withNonce('ethereum', ME, async (n) => {
    order.push(`first ${n}`);
    await new Promise<void>((r) => (write = r));
    getActivityStore().update((l) =>
      addTx(l, { id: 'x', network: 'ethereum', from: ME, fn: '送金', site: null, at: Date.now(), state: 'sent', nonce: n, hashes: [`0x${'11'.repeat(32)}`], ...sealCall({ id: 'x', network: 'ethereum', from: ME }, n, { to: SHOP, value: '1' }) }),
    );
    order.push('first wrote');
    return n;
  });
  const second = withNonce('ethereum', ME, async (n) => {
    order.push(`second ${n}`);
    return n;
  });
  for (let i = 0; i < 50; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 20));
  expect(order).toEqual(['first 7']);
  write();
  expect(await first).toBe(7);
  expect(await second).toBe(8);
  expect(order).toEqual(['first 7', 'first wrote', 'second 8']);
});

it('another account, or another network, does not wait in this line', async () => {
  let release!: () => void;
  const held = withNonce('ethereum', ME, () => new Promise<number>((r) => (release = () => r(0))));
  const other = await withNonce('ethereum', SHOP, async (n) => n);
  expect(other).toBe(7);
  release();
  await held;
});

it('one every RPC turned away frees its number: the next send takes it, and only that one is in the pool', async () => {
  everyRpc('insufficient funds for gas * price + value');
  const a = await send(1n);
  expect(a.outcome).toBe('refused');
  expect(list()[0]).toMatchObject({ state: 'lost', hashes: [] });
  everyRpc('ok');
  const b = await send(2n);
  expect([a.nonce, b.nonce]).toEqual([7, 7]);
  expect(chain.taken).toHaveLength(1);
  expect(await whatIs(chain.taken[0])).toMatchObject({ nonce: 7, value: 2n });
});

it('a record put in the list by hand (no seal of this app, no bytes signed by the account) holds no number', async () => {
  getActivityStore().update((l) => addTx(l, { id: 'planted', network: 'ethereum', from: ME, fn: '送金', site: null, at: Date.now(), state: 'sent', nonce: 7, hashes: [`0x${'22'.repeat(32)}`], call: { to: SHOP, value: '1' }, callMac: 'not-a-mac' }));
  const a = await send(1n);
  expect(a.nonce).toBe(7);
});

it('an RPC whose pending count runs far ahead of the blocks is checked with another, and the lower count used', async () => {
  // The first RPC makes up a count of 50 (everything after a number too high would wait for ever).
  chain.rpcs.get(URLS[0])!.handlers.eth_getTransactionCount = (params) => ({ result: numberToHex(params[1] === 'latest' ? 7 : 50) });
  const a = await send(1n);
  expect(a.nonce).toBe(7);
  expect(await whatIs(chain.taken[0])).toMatchObject({ nonce: 7 });
});

it('when the count cannot be had, nothing is signed, written or sent', async () => {
  chain.rpcs.forEach((r) => (r.handlers.eth_getTransactionCount = () => ({ error: { code: -32000, message: 'header not found' } })));
  await expect(send(1n)).rejects.toThrow();
  expect(list()).toEqual([]);
  expect(chain.taken).toEqual([]);
});

it('the local dev chain started again from nothing (anvil restarted while the app runs): the next number follows its count, not a number seen used before; on a real chain that number stands', async () => {
  const local = fakeChain({ from: ME, nonce: 0, chainId: 31337 });
  local.rpc('http://127.0.0.1:8545');
  net.restore();
  net = fakeFetch((url) => [...chain.rpcs, ...local.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  // A transaction with number 4 was seen in a block before the restart.
  nonceUsed('local', ME, 4);
  expect(await withNonce('local', ME, async (n) => n)).toBe(0);
  // A real chain never goes back: a count below the number seen used is behind, and the number stands.
  nonceUsed('ethereum', ME, 9);
  expect(await withNonce('ethereum', ME, async (n) => n)).toBe(10);
});

describe('C288 (audit A4): a transaction with the account’s own authorization uses two numbers, its own and the one inside', () => {
  const remove = () => send(0n, { tx: { from: ME, to: ME, value: 0n, removeDelegation: true }, fn: '委任の取り消し', kind: 'shop' });

  it('a send while the removal is out gets the number after both', async () => {
    const removal = await remove();
    expect(removal.nonce).toBe(7);
    expect(list()[0]).toMatchObject({ authorization: true, state: 'sent' });
    expect((await send(1n)).nonce).toBe(9);
  });

  it('once it is in a block, also while every RPC is a block behind', async () => {
    await remove();
    chain.mine();
    // The receipt is there; the counts are still those of the block before.
    chain.latest = 7;
    chain.nonce = 7;
    await checkAll();
    expect(list()[0].state).toBe('done');
    expect((await send(1n)).nonce).toBe(9);
  });

  it('a register’s payment that carries a customer’s authorization uses one, also when the customer’s number is the next (no gap)', async () => {
    const customer = privateKeyToAccount(`0x${'0'.repeat(63)}2`);
    const auth = await customer.signAuthorization({ contractAddress: '0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00', chainId: 1, nonce: 8 });
    const pay = await send(0n, { tx: { from: ME, to: customer.address, value: 0n, data: '0x12345678', authorizationList: [auth] }, fn: 'お会計', kind: 'shop' });
    expect(pay.nonce).toBe(7);
    expect((await send(1n)).nonce).toBe(8);
  });
});
