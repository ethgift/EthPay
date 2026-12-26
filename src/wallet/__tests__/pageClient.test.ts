/**
 * D81 (auth-gates-rpc.md §6): sites' reads go to the standard public endpoints, never the owner's own (its key's
 * quota is not for any page). The wallet's own reads keep the owner's first. Fetch is a fake per URL.
 */
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getPageClient } from '../chainState';
import { setRpcUrl } from '../rpcKeys';

// Sites' reads go through expo/fetch, read piece by piece (D117): here the fake per URL, its answer handed over whole.
jest.mock('expo/fetch', () => ({
  fetch: async (url: string, init: RequestInit) => {
    const res = await globalThis.fetch(url, init);
    const bytes = new TextEncoder().encode(await res.text());
    let done = false;
    const read = async () => (done ? { done: true } : ((done = true), { done: false, value: bytes }));
    return { ok: res.ok, status: res.status, statusText: res.statusText, headers: res.headers, body: { getReader: () => ({ read, cancel: async () => {} }) } };
  },
}));
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const OWN = 'https://eth-mainnet.g.alchemy.com/v2/owner-key-0123456789abcdef';
let own: FakeRpc;
let pub: FakeRpc;
let net: { restore(): void };

beforeAll(async () => {
  own = fakeRpc();
  pub = fakeRpc();
  for (const r of [own, pub]) r.handlers = { eth_chainId: () => ({ result: '0x1' }), eth_blockNumber: () => ({ result: '0x10' }) };
  net = fakeFetch((url) => (url === OWN ? own : pub));
  grant('rpc.set');
  await setRpcUrl('ethereum', OWN);
});
afterAll(() => net.restore());

it('a page\'s read never reaches the owner\'s endpoint; the wallet\'s own read does', async () => {
  await getPageClient('ethereum').getBlockNumber({ cacheTime: 0 });
  expect(own.calls).toEqual([]);
  expect(pub.calls).toContain('eth_blockNumber');
  await getClient('ethereum').getBlockNumber({ cacheTime: 0 });
  expect(own.calls).toContain('eth_blockNumber');
});
