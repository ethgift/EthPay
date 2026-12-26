/**
 * The proof of concept LOCK-1 (docs/security/poc/2026-12-13/lock/networksRowRemoved.poc.test.ts), turned round (audit
 * A3-L4): the added networks' row removed, made unreadable or replaced by another signed row outside the app is found
 * changed (D134) as before, and now each endpoint the Keychain keeps for a network no longer in the list comes back
 * as a blocked network, its name not known: the settings show the red notice (listedAsUnusable), and removing it takes
 * its endpoint out of the Keychain. Ordinary starts are as before. Replaced: the app database and the Keychain (maps).
 */
const mockRows = new Map<string, string>();
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));

type App = {
  stores: typeof import('../protectedStores');
  nets: typeof import('../networkState');
  gate: typeof import('../authGate');
  networks: typeof import('@/core/chain/networks');
  rpc: typeof import('../rpcKeys');
};

const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

function modules(): App {
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let app!: App;
  jest.isolateModules(() => {
    app = {
      stores: jest.requireActual('../protectedStores'),
      nets: jest.requireActual('../networkState'),
      gate: jest.requireActual('../authGate'),
      networks: jest.requireActual('@/core/chain/networks'),
      rpc: jest.requireActual('../rpcKeys'),
    };
  });
  return app;
}

/** A start as WalletProvider makes it. `keysFirst`: the endpoints are read before the list is opened. */
async function start(keysFirst = false): Promise<App> {
  const app = modules();
  const rpc = app.rpc.loadRpcKeys();
  await app.stores.loadIntegrityKey();
  if (keysFirst) await rpc;
  app.nets.getNetworkStore();
  app.stores.getLockStore();
  await rpc;
  await app.nets.moveRpcUrls();
  return app;
}

const ARB = { chainId: 42161, name: 'Arbitrum', rpc: 'https://arb1.node-example.com/v1', symbol: 'ETH' };
const OPT = { chainId: 10, name: 'OP', rpc: 'https://op.node-example.com/v1', symbol: 'ETH' };
const add = async (a: App, n = ARB) => {
  a.gate.grant('network.add');
  await a.nets.addCustomNetwork(n);
};

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
});

describe('A3-L4: the added networks row removed outside the app is told, as an edit of it is', () => {
  it.each([
    ['removed', () => mockRows.delete('networks.v1'), false],
    ['replaced by garbage', () => mockRows.set('networks.v1', 'x'), false],
    ['replaced by another label’s signed row', () => mockRows.set('networks.v1', mockRows.get('lock.v1')!), false],
    ['removed, the endpoints read before the list is opened', () => mockRows.delete('networks.v1'), true],
  ])('%s: a blocked network for its endpoint, in the red box, only to be removed', async (_, change, keysFirst) => {
    const a = await start();
    await add(a);
    await a.stores.flushIntegrityVersions();
    change();
    const c = await start(keysFirst);
    const list = c.nets.getNetworkStore().get();
    expect(list).toEqual([{ chainId: 42161, name: '', symbol: '', explorer: null, blocked: true }]);
    expect(list.filter(c.nets.listedAsUnusable)).toHaveLength(1);
    expect(c.nets.keptName(list[0])).toBe('チェーン 42161');
    // Not a network to use.
    expect(c.networks.findNetwork('custom:42161')).toBeNull();
    await c.stores.flushIntegrityVersions();

    // Kept so at the next start too.
    const d = await start();
    expect(d.nets.getNetworkStore().get().filter(d.nets.listedAsUnusable).map((n) => n.chainId)).toEqual([42161]);
    // Removed (with the PIN): its endpoint, API key and all, leaves the Keychain.
    d.gate.grant('network.remove');
    d.nets.removeCustomNetwork(42161);
    await new Promise((r) => setTimeout(r, 0));
    expect(d.nets.getNetworkStore().get()).toEqual([]);
    expect(mockSecrets.get('rpc.custom.42161')).toBeUndefined();
  });

  it('one network of two edited out of the row: the one left is blocked as before, the other comes back blocked', async () => {
    const a = await start();
    await add(a);
    await add(a, OPT);
    await a.stores.flushIntegrityVersions();
    const row = JSON.parse(mockRows.get('networks.v1')!) as { v: unknown };
    mockRows.set('networks.v1', JSON.stringify({ ...row, v: [{ chainId: 42161, name: 'Arbitrum', symbol: 'ETH', explorer: null }] }));
    const c = await start();
    const list = c.nets.getNetworkStore().get();
    expect(list.map((n) => [n.chainId, n.name, n.blocked])).toEqual([
      [42161, 'Arbitrum', true],
      [10, '', true],
    ]);
  });

  it('an ordinary start is as before: no network is put in for an endpoint the list does not have', async () => {
    const a = await start();
    await add(a);
    await a.stores.flushIntegrityVersions();
    // An endpoint left in the Keychain by a removal that did not finish there.
    mockSecrets.set('rpc.custom.10', OPT.rpc);
    mockSecrets.set('rpc.custom.ids', JSON.stringify([42161, 10]));
    const c = await start();
    expect(c.nets.getNetworkStore().get()).toEqual([{ chainId: 42161, name: 'Arbitrum', symbol: 'ETH', explorer: null }]);
    expect(c.networks.findNetwork('custom:42161')).not.toBeNull();
  });
});
