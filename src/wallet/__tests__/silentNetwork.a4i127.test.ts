import { numberToHex, type Address, type Hex } from 'viem';

import type { FeeQuote } from '@/core/chain/fees';
import { customNetwork, NETWORKS, setCustomNetworks } from '@/core/chain/networks';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getHistoryStore } from '../chainState';
import { loadIntegrityKey } from '../protectedStores';
import { checkAll, getActivityStore, resetTxActivity, sendNow, setTxSigner, startWatching, stopWatching, submitTx } from '../txActivity';

/**
 * Audit A4-I127: an added network whose endpoint says nothing holds up no other network's queue, and a receipt that
 * could not be asked for is never "there is none". The real watcher, on the real clock; fetch is a fake chain
 * (nothing leaves the test). A public test key only.
 */
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const GWEI = 10n ** 9n;
const X_RPC = 'https://rpc.slowchain.example';
const X = customNetwork({ chainId: 777, name: 'SlowChain', rpc: X_RPC, symbol: 'SLOW' });
const FEE: FeeQuote = { gas: 21_000n, maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI, maxFee: 21_000n * 30n * GWEI, likelyFee: 21_000n * 12n * GWEI };
const signer = { withSigningKey: <T,>(_id: string, fn: (k: Hex) => Promise<T>) => fn(KEY), accountIdOf: () => 'acc' };

let x: FakeChain;
let eth: FakeChain;
/** Whether SlowChain's endpoint hangs on this body. */
let hangs: (body: string) => boolean = () => false;
/** The looks at SlowChain's receipts begun and not answered. */
let hanging = 0;
let net: { restore(): void };
beforeAll(async () => {
  await loadIntegrityKey();
  setCustomNetworks([X]);
  net = fakeFetch((url) => (url.startsWith(X_RPC) ? x.rpcs.get(X_RPC) : [...eth.rpcs].find(([u]) => url.startsWith(u))?.[1]));
  const through = globalThis.fetch;
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    if (!String(input).startsWith(X_RPC) || !hangs(String(init?.body))) return through(input, init);
    hanging += 1;
    return new Promise((_ok, no) => init?.signal?.addEventListener('abort', () => no(new Error('aborted'))));
  }) as typeof fetch;
});
afterAll(() => {
  net.restore();
  setCustomNetworks([]);
});
beforeEach(() => {
  hangs = () => false;
  hanging = 0;
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  x = fakeChain({ chainId: 777, from: ME, nonce: 0 });
  x.rpc(X_RPC);
  eth = fakeChain({ chainId: 1, from: ME, nonce: 12 });
  for (const u of NETWORKS.ethereum.rpcs) {
    eth.rpc(u).handlers.eth_feeHistory = (p) => {
      const n = Number(p[0]);
      return { result: { oldestBlock: '0x1', baseFeePerGas: Array.from({ length: n + 1 }, () => numberToHex(10n * GWEI)), gasUsedRatio: Array.from({ length: n }, () => 0.5), reward: Array.from({ length: n }, () => [numberToHex(GWEI)]) } };
    };
  }
  setTxSigner(signer);
});
afterEach(() => stopWatching());

const onX = () => sendNow({ signer, accountId: 'acc', from: ME, networkId: X.id, tx: { from: ME, to: SITE, value: 1n }, fee: FEE, fn: '送金', site: null, kind: 'send' });
const site = (value: bigint) => submitTx({ from: ME, networkId: 'ethereum', tx: { from: ME, to: SITE, value }, fee: FEE, decoded: undefined, site: 'https://dex.example', reconfirm: async () => true });

it("a silent added network does not hold up what waits on Ethereum, nor are its looks piled up", async () => {
  await onX();
  hangs = () => true;
  await site(1n).sent;
  const second = site(2n);
  expect(second.waits).toBe(true);
  // A first look at both, Ethereum's first one still not in a block.
  startWatching();
  await new Promise((r) => setTimeout(r, 4_000));
  eth.mine();
  const at = Date.now();
  await second.sent;
  expect(Date.now() - at).toBeLessThan(6_000);
  // One look at the silent network, not another every three seconds.
  expect(hanging).toBe(1);
}, 60_000);

it('a receipt that cannot be read, with the number used: looked at again, never 送れず', async () => {
  const sent = await onX();
  x.mine();
  const rpc = x.rpcs.get(X_RPC)!;
  const answer = rpc.handlers.eth_getTransactionReceipt;
  rpc.handlers.eth_getTransactionReceipt = () => ({ httpStatus: 503 });
  const state = () => getActivityStore().get().find((r) => r.id === sent.id)?.state;
  for (let i = 0; i < 4; i++) await checkAll();
  expect(state()).toBe('sent');
  rpc.handlers.eth_getTransactionReceipt = answer;
  await checkAll();
  expect(state()).toBe('done');
}, 60_000);
