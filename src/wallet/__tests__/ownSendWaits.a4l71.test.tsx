/**
 * Audit A4-L71: an own send was written down only once its number had come. While that was asked for (an answer lost:
 * ten seconds and more), Home showed nothing, and sending again to the same recipient was neither called out nor
 * counted: both went out. Now it is seen from the yes on, in memory only, until its own row is written or it stops.
 * The real txActivity / nonces / reserved / history modules; fetch is a fake chain. A public test key, no real funds.
 */
import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { inProgress } from '@/core/activity/activity';
import { clockNowOrWall } from '@/core/guard/clock';
import { addSend, type SendRecord } from '@/core/history/history';
import { recentTwin } from '@/core/history/twin';
import { nativeToken } from '@/core/tokens/registry';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getClient, getHistoryStore } from '../chainState';
import { NUMBER_WAIT_MS } from '../nonces';
import { ownSendLine, reservedSpends, useOwnSends } from '../reserved';
import { sentAt } from '../spending';
import { getActivityStore, resetTxActivity, sendNow } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SHOP = '0x00000000000000000000000000000000000000aa' as Address;
const ETH = nativeToken('ethereum');
const HALF = 5n * 10n ** 17n;
const URLS = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const fee = { gas: 21_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * 30n * 10n ** 9n, likelyFee: 1n };

let chain: FakeChain;
let net: { restore(): void };
/** What the usual client's count waits for. */
let answer: { give(n: number): void; fail(): void };
beforeAll(() => (net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1])));
afterAll(() => net.restore());
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of URLS) chain.rpc(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  const held = new Promise<number>((resolve, reject) => (answer = { give: resolve, fail: () => reject(new Error('fetch failed')) }));
  held.catch(() => undefined);
  jest.spyOn(getClient('ethereum'), 'getTransactionCount').mockReturnValue(held);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const row = (hash: Hex): SendRecord => ({ hash, network: 'ethereum', tokenId: ETH.id, from: ME, to: SHOP, amount: HALF.toString(), ...sentAt(), status: 'pending' });
const send = (signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY) }) =>
  sendNow({
    signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: SHOP, value: HALF }, fee, fn: '送金', site: null, kind: 'send',
    record: (hash) => getHistoryStore().update((l) => addSend(l, row(hash))),
    awaiting: row('0x'),
  });
const open = async () => (await renderHook(() => useOwnSends())).result;
const twin = (own: SendRecord[]) => recentTwin([...own, ...getHistoryStore().get()], { to: SHOP, network: 'ethereum', now: clockNowOrWall() });

it('while its number is asked for: called out before a second one, counted, and in 「進行中」; then its own row takes over', async () => {
  const own = await open();
  let out!: ReturnType<typeof send>;
  await act(async () => void (out = send()));
  expect(getHistoryStore().get()).toEqual([]);
  expect(own.current).toHaveLength(1);
  expect(twin(own.current.map((o) => o.row))).toMatchObject({ minutes: 1 });
  expect(reservedSpends()).toMatchObject([{ to: SHOP, amount: HALF.toString() }]);
  expect(inProgress(own.current.map(ownSendLine), ME, 'ethereum')).toMatchObject([{ state: 'waiting', fn: '送金' }]);
  await act(async () => {
    answer.give(7);
    await out;
  });
  expect(own.current).toEqual([]);
  expect(reservedSpends()).toEqual([]);
  expect(getHistoryStore().get()).toHaveLength(1);
  expect(inProgress(getActivityStore().get(), ME, 'ethereum')).toHaveLength(1);
});

it('no number, or no signature: nothing stays counted', async () => {
  const own = await open();
  await act(async () => {
    const out = send().catch((e: Error) => e);
    answer.fail();
    expect(await out).toBeInstanceOf(Error);
  });
  expect(own.current).toEqual([]);
  jest.spyOn(getClient('ethereum'), 'getTransactionCount').mockResolvedValue(7);
  await act(async () => {
    await expect(send({ withSigningKey: async () => Promise.reject(new Error('Locked.')) })).rejects.toThrow('Locked.');
  });
  expect(own.current).toEqual([]);
  expect(reservedSpends()).toEqual([]);
  expect(chain.taken).toEqual([]);
});

it('a number that does not come: the wait has an end, and nothing goes out, also when it comes after all', async () => {
  jest.useFakeTimers();
  const said = send().catch((e: Error) => e.message);
  await jest.advanceTimersByTimeAsync(NUMBER_WAIT_MS + 10);
  expect(await said).toMatch(/timed out/);
  answer.give(7);
  await jest.advanceTimersByTimeAsync(1_000);
  expect(chain.taken).toEqual([]);
  expect(getHistoryStore().get()).toEqual([]);
  expect(reservedSpends()).toEqual([]);
});
