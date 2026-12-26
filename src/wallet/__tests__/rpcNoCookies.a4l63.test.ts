import { NETWORKS } from '@/core/chain/networks';
import { probeChainId } from '@/core/chain/rpcUrl';

import { getClient, getPageClient } from '../chainState';
import { opinions, publicOpinions } from '../opinions';

/**
 * Audit A4-L63: no endpoint is asked with cookies, and none is followed to another address. The app's own fetch
 * (expo/fetch) runs; only the native part under it is a stand-in that writes down what it is given.
 */
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

type Init = { credentials: string; redirect: string };
const asked: { host: string; init: Init }[] = [];
const native = (globalThis as unknown as { expo: { modules: { ExpoFetchModule: { NativeRequest: { prototype: Record<string, unknown> } } } } }).expo.modules.ExpoFetchModule;
native.NativeRequest.prototype.start = async (url: string, init: Init) => {
  asked.push({ host: new URL(url).host, init });
  throw new Error('nothing leaves the test');
};

const before = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = jest.requireActual('expo/src/winter/fetch/fetch').fetch;
});
afterAll(() => {
  globalThis.fetch = before;
});
beforeEach(() => {
  asked.length = 0;
});

const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as const;
const quiet = (p: Promise<unknown>) => p.catch(() => {});

it.each<[string, () => Promise<unknown>]>([
  ['the usual client', () => quiet(getClient('base').getBalance({ address: ME }))],
  ["sites' reads", () => quiet(getPageClient('base').getBalance({ address: ME }))],
  ['the opinions', () => Promise.all(opinions(NETWORKS.base).map((c) => quiet(c.getTransactionCount({ address: ME }))))],
  ['the public opinions', () => Promise.all(publicOpinions(NETWORKS.base).map((c) => quiet(c.getTransactionCount({ address: ME }))))],
  ['the public opinions in batches', () => Promise.all(publicOpinions(NETWORKS.base, 20).map((c) => quiet(c.getTransactionCount({ address: ME }))))],
  ['the check of a typed address', () => probeChainId('https://rpc.example.org/')],
])('%s: no cookies, no redirect', async (_, ask) => {
  await ask();
  expect(asked.length).toBeGreaterThan(0);
  for (const { init } of asked) expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
});
