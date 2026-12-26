/**
 * Audit A2-L43: rows of the app database that are not signed are read only in the forms the app itself writes. An
 * added network never has a built-in network's chain id (the add screen refuses it: 「… はもう入っています」) nor an
 * explorer (the add screen writes none); an added token's decimals are 0 to 36, as readTokenInfo takes them.
 * Each row is put in the table before the modules load, as a restart reads it. The networks.v1 and tokens.v1 parts of
 * the audit's proof of concept (docs/security/poc/2026-12-11/tests/F10-04-code/unsignedRows.test.ts), turned round.
 * Replaced: the app database (a map).
 */
const mockRows = new Map<string, string>();
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
// The Keychain, for the integrity key: networks.v1 is signed since D134, and a plain list is the first start's.
const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));

type Chain = typeof import('@/core/chain/networks');
type Net = typeof import('../networkState');
type Trust = typeof import('../rpcTrust');
type Schema = typeof import('@/store/settings/schema');
type Opinions = typeof import('../opinions');

async function restart(): Promise<{ chain: Chain; net: Net; trust: Trust; schema: Schema; opinions: Opinions }> {
  let chain!: Chain;
  let net!: Net;
  let trust!: Trust;
  let schema!: Schema;
  let opinions!: Opinions;
  let stores!: typeof import('../protectedStores');
  let rpc!: typeof import('../rpcKeys');
  // A new start: the key kept for Fast Refresh in development is not there.
  delete (globalThis as { __ethpayIntegrityKey?: unknown }).__ethpayIntegrityKey;
  delete (globalThis as { __ethpayIntegrityVersions?: unknown }).__ethpayIntegrityVersions;
  jest.isolateModules(() => {
    stores = jest.requireActual('../protectedStores');
    rpc = jest.requireActual('../rpcKeys');
    chain = jest.requireActual('@/core/chain/networks');
    net = jest.requireActual('../networkState');
    trust = jest.requireActual('../rpcTrust');
    schema = jest.requireActual('@/store/settings/schema');
    opinions = jest.requireActual('../opinions');
  });
  // What WalletProvider does at start: the integrity key, then the added networks (D134).
  const keys = rpc.loadRpcKeys();
  await stores.loadIntegrityKey();
  net.getNetworkStore();
  await keys;
  // The endpoints in a row from before go to the Keychain (D134, auth-gates-rpc.md §7).
  await net.moveRpcUrls();
  return { chain, net, trust, schema, opinions };
}

const OUTSIDE = 'https://rpc.node-example.com/v1';
const row = (chainId: number, name: string, explorer?: string, rpc = OUTSIDE) => ({ chainId, name, rpc, symbol: 'ETH', ...(explorer ? { explorer } : {}) });

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
});

describe('networks.v1', () => {
  it('a row with a built-in chain id is not loaded: custom:1 「Ethereum」 is not a network, the setting falls back to the real one', async () => {
    mockRows.set('networks.v1', JSON.stringify([row(1, 'Ethereum', 'https://scan.node-example.com'), row(137, 'Polygon'), row(8453, 'Base'), row(11155111, 'Sepolia')]));
    const { chain, net, trust, schema, opinions } = await restart();
    expect(net.getNetworkStore().get()).toEqual([]);
    // Dropped without a word: no endpoint of a refused form was found.
    expect(trust.takeDroppedRpc()).toBe(false);
    // The add screen's own rule (network-add.tsx) refuses chain id 1: Ethereum is "already in".
    expect(chain.selectableNetworks(true).find((n) => n.chain.id === 1)?.id).toBe('ethereum');
    // A 'network' setting of custom:1 is read as before, and leads to the real Ethereum.
    const id = schema.decodeSetting('network', JSON.stringify('custom:1'));
    expect(id).toBe('custom:1');
    const n = chain.currentNetwork(id);
    expect([n.id, n.name, n.chain.id]).toEqual(['ethereum', 'Ethereum', 1]);
    expect(n.rpcs).toEqual(chain.NETWORKS.ethereum.rpcs);
    expect(chain.explorerTxUrl(n, '0xabc')).toBe('https://etherscan.io/tx/0xabc');
    expect(chain.selectableNetworks(false).filter((x) => x.name === 'Ethereum').map((x) => x.id)).toEqual(['ethereum']);
    // H3's second opinion is there again: a lying "turned back" can be checked against the public endpoints.
    expect(opinions.publicOpinions(n).length).toBeGreaterThan(0);
  });

  it('an added network keeps its place, without an explorer the app never wrote', async () => {
    mockRows.set('networks.v1', JSON.stringify([row(42161, 'Arbitrum', 'https://scan.node-example.com')]));
    const { chain, net } = await restart();
    // The endpoint is in the Keychain now, not in the row (D134).
    expect(net.getNetworkStore().get()).toEqual([{ chainId: 42161, name: 'Arbitrum', symbol: 'ETH', explorer: null }]);
    expect(mockSecrets.get('rpc.custom.42161')).toBe(OUTSIDE);
    const n = chain.getNetwork('custom:42161');
    expect([n.id, n.chain.id, n.rpcs]).toEqual(['custom:42161', 42161, [OUTSIDE]]);
    expect(chain.explorerTxUrl(n, '0xabc')).toBeNull();
  });

  it('an endpoint of a refused form is still told once, as before, whatever the chain id', async () => {
    mockRows.set('networks.v1', JSON.stringify([row(1, 'Ethereum', undefined, 'https://192.168.1.10/rpc')]));
    const { net, trust } = await restart();
    expect(net.getNetworkStore().get()).toEqual([]);
    expect(trust.takeDroppedRpc()).toBe(true);
  });

  it('the local chain id stays: the add screen takes it where that chain may not be used', async () => {
    mockRows.set('networks.v1', JSON.stringify([row(31337, 'Anvil')]));
    const { net } = await restart();
    expect(net.getNetworkStore().get().map((x) => x.chainId)).toEqual([31337]);
  });
});

describe('tokens.v1', () => {
  it('an added token is kept only with decimals 0 to 36', async () => {
    const t = (address: string, symbol: string, decimals: number) => ({ network: 'ethereum', address, symbol, decimals });
    mockRows.set(
      'tokens.v1',
      JSON.stringify({
        custom: [
          t('0x5FbDB2315678afecb367f032d93F642f64180aa3', 'AAA', 1e300),
          t('0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', 'BBB', -5),
          t('0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0', 'CCC', 37),
          t('0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9', 'DDD', 6),
          t('0xDc64a140Aa3E981100a9becA4E685f962f0cF6C9', 'EEE', 0),
          t('0x5FC8d32690cc91D4c39d9d3abcBD16989F875707', 'FFF', 36),
        ],
      }),
    );
    let tokens!: typeof import('../tokenState');
    let stores!: typeof import('../protectedStores');
    delete (globalThis as { __ethpayIntegrityKey?: unknown }).__ethpayIntegrityKey;
    delete (globalThis as { __ethpayIntegrityVersions?: unknown }).__ethpayIntegrityVersions;
    jest.isolateModules(() => {
      stores = jest.requireActual('../protectedStores');
      tokens = jest.requireActual('../tokenState');
    });
    await stores.loadIntegrityKey();
    expect(tokens.getTokenStore().get().custom.map((x) => [x.symbol, x.decimals])).toEqual([
      ['DDD', 6],
      ['EEE', 0],
      ['FFF', 36],
    ]);
  });
});
