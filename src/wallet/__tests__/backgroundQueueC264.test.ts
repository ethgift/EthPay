/**
 * Audit C264: the phone's background task looks at receipts (checkAll), and its end let the next site transaction have
 * its turn: signed and sent with the screen off, long after the auto-lock's time, because the lock is only decided when
 * the app comes back. In the background what waits now only waits (it is not ended either); it goes on once the app is
 * back and has not locked. The real txActivity / feeQuote / nonces / broadcast; the Keychain is memory and fetch a fake
 * chain (nothing leaves the test). A public test key.
 */
import type { Address, Hex } from 'viem';

import { quoteFee, type TxRequest } from '@/core/chain/fees';
import { clockNow } from '@/core/guard/clock';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getClient, getHistoryStore } from '../chainState';
import { tellAway, tellBack, tellLocked, tellOpened } from '../lockSignal';
import { checkAll, getActivityStore, resetTxActivity, setTxSigner, submitTx, type FeeReconfirm } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
let signed = 0;
const signer = {
  withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => {
    signed += 1;
    return fn(KEY);
  },
  accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined),
};

let chain: FakeChain;
let net: { restore(): void };
beforeAll(() => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => {
  setTxSigner(null);
  net.restore();
});
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of PUBLIC) chain.rpc(url);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  tellOpened();
  tellBack();
  setTxSigner(signer);
  signed = 0;
});
afterEach(() => jest.restoreAllMocks());

async function siteSends(value: bigint, reconfirm?: FeeReconfirm, shown: bigint | null = null) {
  const tx: TxRequest = { from: ME, to: SITE, value };
  const quoted = await quoteFee(getClient('ethereum'), tx);
  const fee = shown === null ? quoted : { ...quoted, maxFee: shown, maxFeePerGas: shown };
  return submitTx({ from: ME, networkId: 'ethereum', tx, fee, decoded: undefined, site: 'shop.example', reconfirm });
}
const settle = () => new Promise<void>((r) => setTimeout(r, 200));
const stateOf = (id: string) => getActivityStore().get().find((x) => x.id === id)?.state;
const values = async () => (await Promise.all(chain.taken.map(whatIs))).map((x) => x.value);

/** One is out, the other waits behind it; the app leaves, and the first gets into a block. */
async function leftWithOneWaiting() {
  const first = await siteSends(1n);
  await first.sent;
  const second = await siteSends(2n);
  expect(second.waits).toBe(true);
  tellAway();
  chain.mine();
  return { first, second };
}

it('the background task sees the first in its block, and signs and sends nothing', async () => {
  const { first, second } = await leftWithOneWaiting();
  await checkAll();
  await settle();
  expect(stateOf(first.id)).toBe('done');
  expect(stateOf(second.id)).toBe('waiting');
  expect(signed).toBe(1);
  // Back, not locked: it has its turn, with nothing else out to be looked for.
  tellBack();
  await second.sent;
  expect(await values()).toEqual([1n, 2n]);
});

it('back after too long: the lock is decided first, and it ends unsent', async () => {
  const { second } = await leftWithOneWaiting();
  await checkAll();
  await settle();
  const answer = second.sent.catch((e: unknown) => e);
  tellLocked();
  tellBack();
  expect(await answer).toMatchObject({ reason: 'locked' });
  await settle();
  expect(await values()).toEqual([1n]);
  expect(signed).toBe(1);
});

it('leaving while it is priced: it is not signed then, nor ended; it goes when the app is back', async () => {
  const first = await siteSends(1n);
  await first.sent;
  const second = await siteSends(2n);
  const real = globalThis.fetch;
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(init?.body ?? '').includes('"eth_getBlockByNumber"')) tellAway();
    return real(input, init);
  });
  chain.mine();
  await checkAll();
  await settle();
  expect(stateOf(second.id)).toBe('waiting');
  expect(signed).toBe(1);
  jest.restoreAllMocks();
  tellBack();
  await second.sent;
  expect(await values()).toEqual([1n, 2n]);
});

it('the phone cuts the connection in the background: the failed price does not end it', async () => {
  const first = await siteSends(1n);
  await first.sent;
  const second = await siteSends(2n);
  const real = globalThis.fetch;
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (!String(init?.body ?? '').includes('"eth_getBlockByNumber"')) return real(input, init);
    tellAway();
    throw new TypeError('Network request failed');
  });
  chain.mine();
  await checkAll();
  await settle();
  expect(stateOf(second.id)).toBe('waiting');
  jest.restoreAllMocks();
  tellBack();
  await second.sent;
  expect(await values()).toEqual([1n, 2n]);
});

it('a yes to the higher fee heard while the phone’s own screen still covers the app is not asked for again', async () => {
  const first = await siteSends(1n);
  await first.sent;
  const asked = jest.fn(async () => {
    tellAway();
    return true;
  });
  const second = await siteSends(2n, asked, 1n);
  chain.mine();
  await checkAll();
  await settle();
  expect(stateOf(second.id)).toBe('waiting');
  tellBack();
  await second.sent;
  expect(asked).toHaveBeenCalledTimes(1);
  expect(await values()).toEqual([1n, 2n]);
});

it('one approved as the app leaves waits for its return too', async () => {
  tellAway();
  const only = await siteSends(1n);
  await settle();
  expect(stateOf(only.id)).toBe('waiting');
  expect(signed).toBe(0);
  tellBack();
  await only.sent;
  expect(await values()).toEqual([1n]);
});

it('nothing is sent again in the background either: bytes no endpoint took go out once the app is back', async () => {
  for (const rpc of chain.rpcs.values()) rpc.send = 'HTTP request failed. Status: 429';
  const { sent, id } = await siteSends(1n);
  await sent;
  for (const rpc of chain.rpcs.values()) rpc.send = 'ok';
  // Its next sending is due (30 s later).
  const now = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => now + 60_000);
  tellAway();
  await checkAll();
  expect(chain.taken).toHaveLength(0);
  tellBack();
  await checkAll();
  expect(chain.taken).toHaveLength(1);
  expect(stateOf(id)).toBe('sent');
});
