/**
 * D166 (audit A3-L4, docs/security/AUDIT_2026-12-13.md): when the list of added networks is found changed outside the
 * app (D134: edited, its row removed, made unreadable or put in from elsewhere), Home says so too, in red, once, besides
 * the settings' red notice. Only then: never for the owner's own adds and removals, nor at a later start.
 *
 * takeNetworksNotice on the real protectedStores, networkState and rpcKeys, starts made as WalletProvider makes them
 * (the app database and the Keychain replaced by maps), as networksRowRemovedA3L4.test.ts. Home itself:
 * src/test/homeNetworksChangedD166.test.tsx.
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
      rpc: jest.requireActual('../rpcKeys'),
    };
  });
  return app;
}

/** A start as WalletProvider makes it. */
async function start(): Promise<App> {
  const app = modules();
  const rpc = app.rpc.loadRpcKeys();
  await app.stores.loadIntegrityKey();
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

describe('takeNetworksNotice', () => {
  it.each([
    ['edited', () => {
      const row = JSON.parse(mockRows.get('networks.v1')!) as { v: unknown };
      mockRows.set('networks.v1', JSON.stringify({ ...row, v: [{ chainId: 42161, name: 'Ethereum', symbol: 'ETH', explorer: null }] }));
    }],
    ['removed', () => mockRows.delete('networks.v1')],
    ['replaced by garbage', () => mockRows.set('networks.v1', 'x')],
    ['replaced by another label’s signed row', () => mockRows.set('networks.v1', mockRows.get('lock.v1')!)],
  ])('the list %s outside the app: true once at that start, then false; false at the next start', async (_, change) => {
    const a = await start();
    await add(a);
    await a.stores.flushIntegrityVersions();
    change();
    const c = await start();
    expect(c.nets.takeNetworksNotice()).toBe(true);
    expect(c.nets.takeNetworksNotice()).toBe(false);
    await c.stores.flushIntegrityVersions();
    const d = await start();
    expect(d.nets.takeNetworksNotice()).toBe(false);
  });

  it('the row removed with no network ever added: still told (nothing is left to list in the settings)', async () => {
    const a = await start();
    await a.stores.flushIntegrityVersions();
    mockRows.delete('networks.v1');
    const c = await start();
    expect(c.nets.getNetworkStore().get()).toEqual([]);
    expect(c.nets.takeNetworksNotice()).toBe(true);
  });

  it('never for the owner’s own adds and removals, at that start or the next', async () => {
    const a = await start();
    expect(a.nets.takeNetworksNotice()).toBe(false);
    await add(a);
    await add(a, OPT);
    a.gate.grant('network.remove');
    a.nets.removeCustomNetwork(10);
    await new Promise((r) => setTimeout(r, 0));
    expect(a.nets.takeNetworksNotice()).toBe(false);
    await a.stores.flushIntegrityVersions();
    const b = await start();
    expect(b.nets.getNetworkStore().get().map((n) => n.chainId)).toEqual([42161]);
    expect(b.nets.takeNetworksNotice()).toBe(false);
  });

  it('a first start (nothing saved yet) says nothing', async () => {
    const a = await start();
    expect(a.nets.takeNetworksNotice()).toBe(false);
  });
});
