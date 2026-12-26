/**
 * Audit C295: a transaction sent from another phone or wallet with the same words waits, and what this app sends goes
 * after it: said, when more waits than this app has out. Real nonces / activity list / chainState / opinions; fetch is
 * a fake chain (nothing leaves the test).
 */
import { numberToHex, type Address, type Hex } from 'viem';

import type { TxRecord } from '@/core/activity/activity';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getActivityStore } from '../activityStore';
import { waitsElsewhere } from '../elsewhere';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const URLS = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];

let chain: FakeChain;
let net: { restore(): void };
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  URLS.forEach((u) => counts(u, 7, 7));
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  getActivityStore().update(() => []);
});
afterEach(() => net.restore());

const counts = (url: string, latest: number, pending: number) =>
  (chain.rpc(url).handlers.eth_getTransactionCount = (params) => ({ result: numberToHex(params[1] === 'pending' ? pending : latest) }));
const everyone = (latest: number, pending: number) => URLS.forEach((u) => counts(u, latest, pending));
const own = (nonce: number, state: TxRecord['state'] = 'sent') =>
  getActivityStore().update((l) => [{ id: `n${nonce}`, network: 'ethereum', from: ME, fn: '送金', site: null, at: 1, state, nonce, hashes: [`0x${String(nonce).repeat(64)}` as Hex] }, ...l]);

it('nothing waits, or only what this app sent: no', async () => {
  expect(await waitsElsewhere('ethereum', ME)).toBe(false);
  // The public endpoints are not asked when the usual one shows nothing.
  expect(chain.rpcs.get(URLS[1])!.calls).toHaveLength(0);
  own(7);
  own(8);
  everyone(7, 9);
  expect(await waitsElsewhere('ethereum', ME)).toBe(false);
  // This app's own, ended here, with the endpoints a block behind.
  getActivityStore().update((l) => l.map((x) => ({ ...x, state: 'done' })));
  expect(await waitsElsewhere('ethereum', ME)).toBe(false);
});

it('one of another phone waits: yes, for a new send and for one of this app after it; not for one before it', async () => {
  everyone(7, 8);
  expect(await waitsElsewhere('ethereum', ME)).toBe(true);
  own(8);
  everyone(7, 9);
  expect(await waitsElsewhere('ethereum', ME, 8)).toBe(true);
  expect(await waitsElsewhere('ethereum', ME, 7)).toBe(false);
});

it('on one endpoint’s word, the public ones saying otherwise, or with no answer: no', async () => {
  counts(URLS[0], 7, 9);
  expect(await waitsElsewhere('ethereum', ME)).toBe(false);
  chain.rpcs.forEach((r) => (r.handlers.eth_getTransactionCount = () => ({ error: { code: -32000, message: 'busy' } })));
  expect(await waitsElsewhere('ethereum', ME)).toBe(false);
});
