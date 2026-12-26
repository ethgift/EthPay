/**
 * A transaction written down and then not sent (the app closed between the two, or nothing reached any RPC): after the
 * app is opened again, the watcher sends the very same bytes, and the pool gets that one transaction only
 * (docs/security/fixes/clock-send.md §4). Bytes in the saved list that the account did not sign for that record are
 * never sent. The real txActivity / activityStore / chainState / opinions; fetch is a fake chain (nothing leaves the
 * test). Public test keys only.
 */
import { keccak256, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { addTx, type TxRecord } from '@/core/activity/activity';
import type { FeeQuote } from '@/core/chain/fees';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getHistoryStore } from '../chainState';
import { checkAll, getActivityStore, resetTxActivity, sendNow, sendSameAgain } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});

// Public test keys (the private keys 1 and 2), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const OTHER_KEY = `0x${'0'.repeat(63)}2` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SHOP = '0x00000000000000000000000000000000000000aa' as Address;
const URLS = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY) };
const fee: FeeQuote = { gas: 21_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * 30n * 10n ** 9n, likelyFee: 1n };
const list = () => getActivityStore().get();
const everyRpc = (mode: string) => chain.rpcs.forEach((r) => (r.send = mode));
/** The app closed and opened again: nothing in memory, the list read from storage anew. */
const reopen = () => resetTxActivity();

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

it('written down but not sent: after a restart the watcher sends the same bytes, and the pool gets that one only', async () => {
  everyRpc('down');
  const sent = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: SHOP, value: 5n }, fee, fn: '送金', site: null, kind: 'send' });
  expect(sent.outcome).toBe('unknown');
  expect(chain.taken).toEqual([]);

  reopen();
  everyRpc('ok');
  expect(list()[0]).toMatchObject({ id: sent.id, state: 'sent', nonce: 7, delivery: 'unknown', raws: { [sent.hash]: sent.raw } });
  await checkAll();
  expect(chain.taken).toEqual([sent.raw]);
  expect(list()[0].delivery).toBe('accepted');
  // Looked at again soon after: not sent again (and if it were, the RPCs have it already).
  await checkAll();
  expect(chain.taken).toHaveLength(1);
  chain.mine();
  await checkAll();
  expect(list()[0]).toMatchObject({ state: 'done', mined: sent.hash });
  // Over: its bytes are no longer kept.
  expect(list()[0]).not.toHaveProperty('raws');
});

it('bytes put into the saved list that the account did not sign are never sent', async () => {
  const forged = await privateKeyToAccount(OTHER_KEY).signTransaction({ type: 'eip1559', chainId: 1, nonce: 7, to: SHOP, value: 5n, gas: 21_000n, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas });
  const hash = keccak256(forged);
  const planted: TxRecord = { id: 'planted', network: 'ethereum', from: ME, fn: '送金', site: null, kind: 'send', at: Date.now(), state: 'sent', delivery: 'unknown', nonce: 7, hashes: [hash], raws: { [hash]: forged } };
  getActivityStore().update((l) => addTx(l, planted));
  reopen();
  // The bytes survive loading (they are the bytes of that hash), but are not the account's own.
  expect(list()[0].raws?.[hash]).toBe(forged);
  await checkAll();
  expect(await sendSameAgain('planted')).toBeNull();
  expect(chain.taken).toEqual([]);
  // Nor does it hold a number: the next send takes 7.
  const next = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: SHOP, value: 1n }, fee, fn: '送金', site: null, kind: 'send' });
  expect(next.nonce).toBe(7);
  expect(await whatIs(chain.taken[0])).toMatchObject({ from: ME, nonce: 7, value: 1n });
});

it('bytes of the account for another number, or swapped in under another hash, are not sent either', async () => {
  const own = await privateKeyToAccount(KEY).signTransaction({ type: 'eip1559', chainId: 1, nonce: 9, to: SHOP, value: 5n, gas: 21_000n, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas });
  const hash = keccak256(own);
  getActivityStore().update((l) =>
    addTx(addTx(l, { id: 'n', network: 'ethereum', from: ME, fn: '送金', site: null, at: Date.now(), state: 'sent', nonce: 7, hashes: [hash], raws: { [hash]: own } }), {
      id: 'h',
      network: 'ethereum',
      from: ME,
      fn: '送金',
      site: null,
      at: Date.now(),
      state: 'sent',
      nonce: 9,
      hashes: [`0x${'44'.repeat(32)}`],
      raws: { [`0x${'44'.repeat(32)}`]: own },
    }),
  );
  reopen();
  // Under a hash that is not theirs, the bytes do not even load.
  expect(list().find((r) => r.id === 'h')?.raws).toBeUndefined();
  await checkAll();
  expect(chain.taken).toEqual([]);
});

it('a record saved before bytes were kept (an older version of the app) still loads, and is only watched', async () => {
  const old = { id: 'old', network: 'ethereum', from: ME, fn: '送金', site: null, at: Date.now(), state: 'sent', nonce: 7, hashes: [`0x${'55'.repeat(32)}`] };
  getActivityStore().update(() => [old as TxRecord]);
  reopen();
  expect(list()).toMatchObject([{ id: 'old', state: 'sent', nonce: 7 }]);
  expect(list()[0]).not.toHaveProperty('raws');
  await checkAll();
  expect(chain.taken).toEqual([]);
  expect(list()[0].state).toBe('sent');
});
