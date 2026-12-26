/**
 * D134 (audit A2-L43): the auto-lock time, the send history (the 24-hour amount and 「さいきん送った相手」) and the added
 * networks are kept signed, with a version, like the address book (auth-gates-rpc.md §7, §10, §13). Ordinary use
 * looks the same; found changed outside the app:
 * - the auto-lock is 「すぐ」, said once under the settings row;
 * - for 24 hours every send asks, said once on Home; the records found are kept and counted, but their addresses are
 *   not ones the owner has sent to;
 * - every added network is blocked: not a network to use, listed with a red notice, only to be removed.
 * The history is written at the moment of a send, also in the background: a version the Keychain did not take (on
 * iOS it refuses writes while the phone is locked) or a stop between the two writes is no change.
 * Replaced: the app database and the Keychain (maps), the clock (by hand). Each start loads the modules afresh.
 */
import { setLimit } from '@/core/limits/limits';

const mockRows = new Map<string, string>();
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
/** The Keychain refuses writes (an iPhone locked while the app writes in the background). */
let mockKeychainLocked = false;
/** Items the Keychain answers with an error for: to read, to write, to remove. */
const mockFails = { get: new Set<string>(), set: new Set<string>(), delete: new Set<string>() };
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      if (mockFails.get.has(k)) throw new Error('unreadable');
      return mockSecrets.get(k) ?? null;
    },
    set: async (k: string, v: string) => {
      if (mockKeychainLocked || mockFails.set.has(k)) throw new Error('locked');
      mockSecrets.set(k, v);
    },
    delete: async (k: string) => {
      if (mockFails.delete.has(k)) throw new Error('refused');
      mockSecrets.delete(k);
    },
  },
}));

const HOUR = 60 * 60_000;
const time = { wall: 1_765_530_000_000, ms: 5_000_000 };
const pass = (ms: number) => {
  time.wall += ms;
  time.ms += ms;
};

type App = {
  stores: typeof import('../protectedStores');
  chain: typeof import('../chainState');
  nets: typeof import('../networkState');
  lock: typeof import('../lockSettings');
  spending: typeof import('../spending');
  gate: typeof import('../authGate');
  networks: typeof import('@/core/chain/networks');
  settings: typeof import('@/store/settings');
  rpc: typeof import('../rpcKeys');
  lookalike: typeof import('@/core/contacts/lookalike');
  clock: typeof import('@/core/guard/clock');
};

const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

/** The app's modules as a new start loads them, before the integrity key. */
function modules(): App & { unlock: typeof import('../unlockClock') } {
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let app!: ReturnType<typeof modules>;
  jest.isolateModules(() => {
    app = {
      stores: jest.requireActual('../protectedStores'),
      chain: jest.requireActual('../chainState'),
      nets: jest.requireActual('../networkState'),
      lock: jest.requireActual('../lockSettings'),
      spending: jest.requireActual('../spending'),
      gate: jest.requireActual('../authGate'),
      networks: jest.requireActual('@/core/chain/networks'),
      settings: jest.requireActual('@/store/settings'),
      rpc: jest.requireActual('../rpcKeys'),
      lookalike: jest.requireActual('@/core/contacts/lookalike'),
      clock: jest.requireActual('@/core/guard/clock'),
      unlock: jest.requireActual('../unlockClock'),
    };
  });
  app.clock.setClockSource({ wall: () => time.wall, mono: () => ({ boot: 'b1', ms: time.ms }) });
  return app;
}

/** A start as WalletProvider makes it: the endpoints and the key, the added networks and the history; then an unlock. */
async function start(before?: (a: App) => void): Promise<App> {
  const app = modules();
  before?.(app);
  const rpc = app.rpc.loadRpcKeys();
  await app.stores.loadIntegrityKey();
  app.nets.getNetworkStore();
  app.chain.getHistoryStore();
  await rpc;
  await app.nets.moveRpcUrls();
  app.unlock.markUnlocked(app.clock.safeClockNow());
  return app;
}

/** A start of a build from before D134: the other settings signed and numbered, the history and the networks not. */
async function earlierBuild(): Promise<void> {
  const app = modules();
  await app.stores.loadIntegrityKey();
  app.stores.getLimitsStore().update((l) => setLimit(l, TOKEN, 1000n));
  await app.stores.flushIntegrityVersions();
  // That build knew nothing of these: no rows, no versions.
  const v = JSON.parse(mockSecrets.get('integrity.versions.v1')!) as Record<string, number>;
  for (const label of ['history.v1', 'networks.v1', 'lock.v1', 'tokens.v1']) {
    mockRows.delete(label);
    delete v[label];
  }
  mockSecrets.set('integrity.versions.v1', JSON.stringify(v));
}

const TOKEN = 'ethereum:ETH';
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const SHOP = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const STRANGER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const send = (n: number, to = SHOP) => ({
  hash: `0x${n.toString(16).padStart(64, '0')}` as const,
  network: 'ethereum' as const,
  tokenId: TOKEN,
  from: ME as `0x${string}`,
  to: to as `0x${string}`,
  amount: '10',
  at: time.wall,
  status: 'confirmed' as const,
});

/** A send of enough ETH to make its recipient known (money lane's KNOWN_AFTER, D126: 0.003 ETH). */
const known = <T extends { amount: string }>(s: T): T => ({ ...s, amount: '3000000000000000' });

/** Sends 1 wei to the shop: asks, or not, with 1000 wei a day without asking. */
const asks = (a: App) => a.spending.needsAuthNow({ tokenId: TOKEN, to: SHOP, amount: 1n });

async function firstStart(): Promise<App> {
  const a = await start();
  a.stores.getLimitsStore().update((l) => setLimit(l, TOKEN, 1000n));
  a.chain.getHistoryStore().update((l) => [...l, send(1)]);
  await a.stores.flushIntegrityVersions();
  return a;
}

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  mockKeychainLocked = false;
  Object.values(mockFails).forEach((f) => f.clear());
  time.wall = 1_765_530_000_000;
  time.ms = 5_000_000;
});

describe('the send history', () => {
  it('ordinary use: signed in the database, and no notice or asking after a restart', async () => {
    await firstStart();
    expect(Array.isArray(JSON.parse(mockRows.get('history.v1')!))).toBe(false);
    const a = await start();
    expect(a.chain.getHistoryStore().get()).toHaveLength(1);
    expect(a.chain.getHistoryStore().takeNotice?.()).toBe(false);
    expect(asks(a)).toBe(false);
  });

  it('written in the background with the Keychain refusing (a locked iPhone), or stopped before the Keychain: no notice, nothing asks', async () => {
    const a = await firstStart();
    mockKeychainLocked = true;
    for (let n = 2; n < 6; n++) a.chain.getHistoryStore().update((l) => [...l, send(n)]);
    await a.stores.flushIntegrityVersions();
    mockKeychainLocked = false;
    const b = await start();
    expect(b.chain.getHistoryStore().get()).toHaveLength(5);
    expect(b.chain.getHistoryStore().takeNotice?.()).toBe(false);
    expect(asks(b)).toBe(false);
    // The Keychain caught up at that start; a write it never heard of (the app stopped between the two) is fine too.
    await b.stores.flushIntegrityVersions();
    mockKeychainLocked = true;
    b.chain.getHistoryStore().update((l) => [...l, send(6)]);
    mockKeychainLocked = false;
    const c = await start();
    expect(c.chain.getHistoryStore().takeNotice?.()).toBe(false);
    expect(asks(c)).toBe(false);
  });

  it.each([
    ['removed', () => mockRows.delete('history.v1')],
    ['an older copy put back', (old: string) => mockRows.set('history.v1', old)],
    ['edited (a send taken out)', () => mockRows.set('history.v1', mockRows.get('history.v1')!.replace('"amount":"10"', '"amount":"1"'))],
  ])('%s: every send asks for 24 hours, told once on Home; then as before', async (_, change) => {
    const a = await firstStart();
    const old = mockRows.get('history.v1')!;
    a.chain.getHistoryStore().update((l) => [...l, send(2)]);
    await a.stores.flushIntegrityVersions();
    change(old);
    pass(HOUR);
    const b = await start();
    expect(asks(b)).toBe(true);
    // A site's transfer of 1 wei is large, and any allowance is past the amount.
    expect(b.chain.getHistoryStore().changedWithin?.(b.clock.safeClockNow()!)).toBe(true);
    expect(b.chain.getHistoryStore().takeNotice?.()).toBe(true);
    expect(b.chain.getHistoryStore().takeNotice?.()).toBe(false);
    // Saved with the moment: the next start still asks, and does not tell again.
    pass(22 * HOUR);
    const c = await start();
    expect(asks(c)).toBe(true);
    expect(c.chain.getHistoryStore().takeNotice?.()).toBe(false);
    pass(2 * HOUR + 1);
    expect(c.chain.getHistoryStore().changedWithin?.(c.clock.safeClockNow()!)).toBe(false);
    expect(asks(c)).toBe(false);
  });

  it('the moment is saved when it is found, not when Home is seen: 24 hours from then, at any start', async () => {
    await firstStart();
    mockRows.delete('history.v1');
    const a = await start();
    expect(asks(a)).toBe(true);
    pass(23 * HOUR);
    const b = await start();
    expect(asks(b)).toBe(true);
    expect(b.chain.getHistoryStore().takeNotice?.()).toBe(true);
    pass(HOUR + 1);
    expect(asks(b)).toBe(false);
  });

  it('the versions gone from the Keychain (a restored backup, a lost Keystore): a change too, as for the address book', async () => {
    await firstStart();
    mockSecrets.delete('integrity.versions.v1');
    const a = await start();
    expect(asks(a)).toBe(true);
    expect(a.chain.getHistoryStore().takeNotice?.()).toBe(true);
    expect(a.lock.autoLockSeconds()).toBe(0);
  });

  it('a send put in from outside: kept and counted, but its address is not one sent to (「はじめて送る相手」 stays)', async () => {
    const a = await firstStart();
    a.chain.getHistoryStore().update((l) => [...l, known(send(2))]);
    const row = JSON.parse(mockRows.get('history.v1')!) as { v: { sends: unknown[] } };
    row.v.sends.push(known(send(3, STRANGER)));
    mockRows.set('history.v1', JSON.stringify(row));
    const b = await start();
    const list = b.chain.getHistoryStore().get();
    expect(list).toHaveLength(3);
    expect(list.every((s) => s.doubt === true)).toBe(true);
    const names = b.lookalike.knownAddresses({ contacts: [], history: list, own: [] }).map((k) => k.address.toLowerCase());
    expect(names).not.toContain(STRANGER.toLowerCase());
    expect(names).not.toContain(SHOP.toLowerCase());
    // A send made after it is believed as before.
    b.chain.getHistoryStore().update((l) => [...l, known(send(4))]);
    const again = b.lookalike.knownAddresses({ contacts: [], history: b.chain.getHistoryStore().get(), own: [] });
    expect(again.map((k) => k.address.toLowerCase())).toContain(SHOP.toLowerCase());
  });

  it('the plain list from before (the first start of this build): taken once, signed, no notice', async () => {
    await earlierBuild();
    mockRows.set('history.v1', JSON.stringify([send(7)]));
    const a = await start();
    expect(a.chain.getHistoryStore().get().map((s) => s.hash)).toEqual([send(7).hash]);
    expect(a.chain.getHistoryStore().takeNotice?.()).toBe(false);
    expect(asks(a)).toBe(false);
    expect(Array.isArray(JSON.parse(mockRows.get('history.v1')!))).toBe(false);
    // From then on the plain form is a change.
    mockRows.set('history.v1', JSON.stringify([]));
    expect(asks(await start())).toBe(true);
  });

  it('before the integrity key is loaded it is not opened, and nothing is written', () => {
    const a = modules();
    expect(() => a.chain.getHistoryStore()).toThrow('Integrity key not loaded.');
    expect(mockRows.has('history.v1')).toBe(false);
  });
});

describe('a plain list put in after this build has started (review of D134)', () => {
  const ARB = { chainId: 42161, name: 'Arbitrum', rpc: 'https://arb1.node-example.com/v1', symbol: 'ETH' };
  /** A history that names a stranger as sent to, and an added network with somebody's endpoint. */
  const plant = () => {
    mockRows.set('history.v1', JSON.stringify([known(send(9, STRANGER))]));
    mockRows.set('networks.v1', JSON.stringify([ARB]));
  };
  const believed = (a: App) => ({
    network: a.networks.findNetwork('custom:42161') !== null,
    sentTo: a.lookalike.knownAddresses({ contacts: [], history: a.chain.getHistoryStore().get(), own: [] }).some((k) => k.address === STRANGER),
  });

  it.each([
    ['a fresh install, nothing sent and no network added', async () => {}],
    [
      'an update from a build before signing (the other settings numbered, no history, no network)',
      earlierBuild,
    ],
  ])('%s: both lists are numbered at the first start; a plain one put in after is a change', async (_, earlier) => {
    await earlier();
    const a = await start();
    await a.stores.flushIntegrityVersions();
    expect(mockRows.has('history.v1')).toBe(true);
    expect(mockRows.has('networks.v1')).toBe(true);
    plant();
    const b = await start();
    expect(believed(b)).toEqual({ network: false, sentTo: false });
    expect(asks(b)).toBe(true);
    expect(b.chain.getHistoryStore().takeNotice?.()).toBe(true);
  });

  it('WalletProvider opens both right after the integrity key, at every start (a static check of the start)', () => {
    const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
    const src = readFileSync(`${expect.getState().testPath!.replace(/\/[^/]+$/, '')}/../WalletProvider.tsx`, 'utf8');
    const from = src.indexOf('await loadIntegrityKey(anew);');
    const started = src.slice(from, src.indexOf('return exists;', from));
    expect(started).toMatch(/getNetworkStore\(\);/);
    expect(started).toMatch(/getHistoryStore\(\);/);
  });

  it('control: the same plain lists at the first start of this build are the ones from before, taken once', async () => {
    await earlierBuild();
    plant();
    const a = await start();
    expect(believed(a)).toEqual({ network: true, sentTo: true });
  });

  describe('the Keychain refusing every write at the first start of this build (second review of D134)', () => {
    const later = () => JSON.parse(mockSecrets.get('integrity.versions.v1')!) as Record<string, number>;

    it('nothing of the three is signed: the lists stay plain, the auto-lock time stays in the settings', async () => {
      await earlierBuild();
      mockRows.set('history.v1', JSON.stringify([send(7)]));
      mockKeychainLocked = true;
      const a = await start((x) => x.settings.getSettingsStore().set('autoLockSeconds', 300));
      a.chain.getHistoryStore().update((l) => [...l, send(8)]);
      expect(a.chain.getHistoryStore().get().map((s) => s.hash)).toEqual([send(7).hash, send(8).hash]);
      expect(a.chain.getHistoryStore().takeNotice?.()).toBe(false);
      expect(asks(a)).toBe(false);
      expect(a.lock.autoLockSeconds()).toBe(300);
      expect(a.settings.getSettingsStore().get('autoLockSeconds')).toBe(300);
      a.lock.setAutoLockSeconds(60);
      expect(a.lock.autoLockSeconds()).toBe(60);
      await a.stores.flushIntegrityVersions();
      // Kept as before: the sends as a plain list, the auto-lock time in the settings, no lock.v1, no versions.
      expect(JSON.parse(mockRows.get('history.v1')!)).toEqual([send(7), send(8)]);
      expect(mockRows.has('networks.v1')).toBe(false);
      expect(mockRows.has('lock.v1')).toBe(false);
      expect(a.settings.getSettingsStore().get('autoLockSeconds')).toBe(60);
      for (const label of ['history.v1', 'networks.v1', 'lock.v1']) expect(later()).not.toHaveProperty([label]);
    });

    it('numbered at the next start that reaches the Keychain, before anything is signed: a known send put in then is a change', async () => {
      await earlierBuild();
      mockKeychainLocked = true;
      const a = await start();
      a.chain.getHistoryStore().update((l) => [...l, send(8)]);
      mockKeychainLocked = false;
      const b = await start();
      expect(later()).toMatchObject({ 'history.v1': 1, 'networks.v1': 1, 'lock.v1': 1 });
      expect(b.chain.getHistoryStore().get().map((s) => s.hash)).toEqual([send(8).hash]);
      expect(b.chain.getHistoryStore().takeNotice?.()).toBe(false);
      expect(asks(b)).toBe(false);
      await b.stores.flushIntegrityVersions();
      plant();
      const c = await start();
      expect(believed(c)).toEqual({ network: false, sentTo: false });
      expect(asks(c)).toBe(true);
    });

    it('the auto-lock time: signed from the settings at that start; then lock.v1 removed and the settings edited is 「すぐ」', async () => {
      await earlierBuild();
      mockKeychainLocked = true;
      await start((x) => x.settings.getSettingsStore().set('autoLockSeconds', 300));
      mockKeychainLocked = false;
      // The settings are kept in memory under Jest: the owner's 300 is carried to the next start by hand.
      const b = await start((x) => x.settings.getSettingsStore().set('autoLockSeconds', 300));
      expect(b.lock.autoLockSeconds()).toBe(300);
      expect(mockRows.has('lock.v1')).toBe(true);
      expect(b.settings.getSettingsStore().get('autoLockSeconds')).toBe(b.settings.defaultSettings.autoLockSeconds);
      await b.stores.flushIntegrityVersions();
      mockRows.delete('lock.v1');
      const c = await start((x) => x.settings.getSettingsStore().set('autoLockSeconds', 900));
      expect(c.lock.autoLockSeconds()).toBe(0);
      expect(c.lock.takeAutoLockNotice()).toBe('changed');
    });

    it('the versions written but read back without them: not numbered, nothing signed', async () => {
      await earlierBuild();
      const real = mockSecrets.set.bind(mockSecrets);
      // The Keychain takes the write and gives back what was there before.
      const spy = jest.spyOn(mockSecrets, 'set').mockImplementation((k, v) => (k === 'integrity.versions.v1' ? mockSecrets : real(k, v)));
      const a = await start();
      a.chain.getHistoryStore().update((l) => [...l, send(8)]);
      spy.mockRestore();
      expect(Array.isArray(JSON.parse(mockRows.get('history.v1')!))).toBe(true);
      expect(later()).not.toHaveProperty(['history.v1']);
    });
  });

  it('a field the app does not know (as the money lane’s fromSite) is kept and signed with the row', async () => {
    const a = await start();
    a.chain.getHistoryStore().update((l) => [...l, { ...send(1), fromSite: true } as never]);
    await a.stores.flushIntegrityVersions();
    const b = await start();
    expect((b.chain.getHistoryStore().get()[0] as { fromSite?: unknown }).fromSite).toBe(true);
    expect(b.chain.getHistoryStore().takeNotice?.()).toBe(false);
    mockRows.set('history.v1', mockRows.get('history.v1')!.replace('"fromSite":true', '"fromSite":false'));
    expect((await start()).chain.getHistoryStore().takeNotice?.()).toBe(true);
  });
});

describe('the auto-lock time', () => {
  it('taken from the settings at the first start; kept signed after', async () => {
    const a = await start((x) => x.settings.getSettingsStore().set('autoLockSeconds', 300));
    expect(a.lock.autoLockSeconds()).toBe(300);
    expect(mockRows.has('lock.v1')).toBe(true);
    // The settings' copy is gone once lock.v1 is saved signed: back to the default there.
    expect(a.settings.getSettingsStore().get('autoLockSeconds')).toBe(a.settings.defaultSettings.autoLockSeconds);
    await a.stores.flushIntegrityVersions();
    const b = await start();
    expect(b.lock.autoLockSeconds()).toBe(300);
    expect(b.lock.takeAutoLockNotice()).toBe(null);
  });

  it('set to 15 minutes outside the app: 「すぐ」, told once', async () => {
    const a = await start();
    a.lock.setAutoLockSeconds(30);
    await a.stores.flushIntegrityVersions();
    mockRows.set('lock.v1', mockRows.get('lock.v1')!.replace('"autoLockSeconds":30', '"autoLockSeconds":900'));
    const b = await start();
    expect(b.lock.autoLockSeconds()).toBe(0);
    expect(b.lock.takeAutoLockNotice()).toBe('changed');
    expect(b.lock.takeAutoLockNotice()).toBe(null);
    await b.stores.flushIntegrityVersions();
    const c = await start();
    expect(c.lock.autoLockSeconds()).toBe(0);
    expect(c.lock.takeAutoLockNotice()).toBe(null);
  });

  it('removed: 「すぐ」 too', async () => {
    const a = await start();
    a.lock.setAutoLockSeconds(30);
    await a.stores.flushIntegrityVersions();
    mockRows.delete('lock.v1');
    expect((await start()).lock.autoLockSeconds()).toBe(0);
  });

  it('longer needs the grant, shorter does not; before the key it is 0', async () => {
    const a = await start();
    expect(() => a.lock.setAutoLockSeconds(300)).toThrow(a.gate.NotAuthorized);
    a.lock.setAutoLockSeconds(0);
    expect(a.lock.autoLockSeconds()).toBe(0);
    a.gate.grant('autolock.longer');
    a.lock.setAutoLockSeconds(300);
    expect(a.lock.autoLockSeconds()).toBe(300);
    expect(modules().lock.autoLockSeconds()).toBe(0);
  });
});

describe('the added networks', () => {
  const ARB = { chainId: 42161, name: 'Arbitrum', rpc: 'https://arb1.node-example.com/v1', symbol: 'ETH' };
  const add = async (a: App, n = ARB) => {
    a.gate.grant('network.add');
    await a.nets.addCustomNetwork(n);
  };

  it('ordinary use: registered at start; changed outside the app: blocked, listed, only to be removed; added again, usable', async () => {
    const a = await start();
    await add(a);
    await a.stores.flushIntegrityVersions();
    const b = await start();
    expect(b.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);

    mockRows.set('networks.v1', mockRows.get('networks.v1')!.replace('"Arbitrum"', '"Arbitrum One"'));
    const c = await start();
    expect(c.networks.findNetwork('custom:42161')).toBeNull();
    expect(c.networks.selectableNetworks(true).some((n) => n.id === 'custom:42161')).toBe(false);
    expect(c.nets.getNetworkStore().get()).toEqual([{ chainId: 42161, name: 'Arbitrum One', symbol: 'ETH', explorer: null, blocked: true }]);
    expect(c.nets.usable(c.nets.getNetworkStore().get()[0])).toBe(false);
    // Still blocked at the next start (saved so), even after the list is saved for another reason.
    await c.stores.flushIntegrityVersions();
    const d = await start();
    expect(d.networks.findNetwork('custom:42161')).toBeNull();
    d.gate.grant('network.remove');
    d.nets.removeCustomNetwork(42161);
    expect(d.nets.getNetworkStore().get()).toEqual([]);
    await add(d);
    expect(d.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
  });

  it('§7: the endpoint is in the Keychain as rpc.custom.<chainId>, not in networks.v1; removed, it goes from both', async () => {
    const a = await start();
    await add(a);
    expect(mockRows.get('networks.v1')).not.toMatch(/rpc/);
    expect(mockSecrets.get('rpc.custom.42161')).toBe(ARB.rpc);
    expect(JSON.parse(mockSecrets.get('rpc.custom.ids')!)).toEqual([42161]);
    a.gate.grant('network.remove');
    a.nets.removeCustomNetwork(42161);
    await new Promise((r) => setTimeout(r, 0));
    expect(mockSecrets.has('rpc.custom.42161')).toBe(false);
    expect(JSON.parse(mockSecrets.get('rpc.custom.ids')!)).toEqual([]);
    expect(a.networks.findNetwork('custom:42161')).toBeNull();
  });

  it('§7: no client before loadRpcKeys(): the list alone registers nothing', async () => {
    await add(await start());
    await (await start()).stores.flushIntegrityVersions();
    const a = modules();
    await a.stores.loadIntegrityKey();
    a.nets.getNetworkStore();
    expect(a.networks.findNetwork('custom:42161')).toBeNull();
    await a.rpc.loadRpcKeys();
    expect(a.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
  });

  it('§7: no client before loadRpcKeys() from a row of before either (its endpoint still in the row)', async () => {
    await earlierBuild();
    mockRows.set('networks.v1', JSON.stringify([ARB]));
    const a = modules();
    await a.stores.loadIntegrityKey();
    a.nets.getNetworkStore();
    expect(a.networks.findNetwork('custom:42161')).toBeNull();
  });

  it('an endpoint put into a signed list from outside is not kept: blocked, and never moved to the Keychain', async () => {
    const a = await start();
    await add(a);
    await a.stores.flushIntegrityVersions();
    const row = JSON.parse(mockRows.get('networks.v1')!) as { v: Record<string, unknown>[] };
    row.v[0].rpc = 'https://arb1.node-elsewhere.com/v1';
    mockRows.set('networks.v1', JSON.stringify(row));
    const b = await start();
    expect(b.nets.getNetworkStore().get()[0]).toEqual({ chainId: 42161, name: 'Arbitrum', symbol: 'ETH', explorer: null, blocked: true });
    expect(mockSecrets.get('rpc.custom.42161')).toBe(ARB.rpc);
    expect(b.networks.findNetwork('custom:42161')).toBeNull();
  });

  it('§7: the endpoint gone from the Keychain: the network is listed as not usable, not used', async () => {
    await add(await start());
    mockSecrets.delete('rpc.custom.42161');
    const a = await start();
    expect(a.networks.findNetwork('custom:42161')).toBeNull();
    expect(a.nets.usable(a.nets.getNetworkStore().get()[0])).toBe(false);
    expect(a.nets.listedAsUnusable(a.nets.getNetworkStore().get()[0])).toBe(true);
  });

  it.each([
    ['its entry', 'rpc.custom.42161'],
    ['the list of ids', 'rpc.custom.ids'],
  ])('§7: %s not readable at a start (an error, not nothing): not used, not in the red box, kept; used at the next start', async (_, item) => {
    await add(await start());
    mockFails.get.add(item);
    const a = await start();
    const n = a.nets.getNetworkStore().get()[0];
    expect(a.networks.findNetwork('custom:42161')).toBeNull();
    expect(a.nets.usable(n)).toBe(false);
    expect(a.nets.listedAsUnusable(n)).toBe(false);
    expect(mockSecrets.get('rpc.custom.42161')).toBe(ARB.rpc);
    mockFails.get.clear();
    expect((await start()).networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
  });

  it('§7: added, the id goes into the list of ids before the entry: an entry is never kept that forgetRpcKeys cannot find', async () => {
    const a = await start();
    mockFails.set.add('rpc.custom.ids');
    a.gate.grant('network.add');
    await expect(a.nets.addCustomNetwork(ARB)).rejects.toThrow();
    expect(mockSecrets.has('rpc.custom.42161')).toBe(false);
    expect(a.nets.getNetworkStore().get()).toEqual([]);
  });

  it('§7: removed, and the entry’s removal refused: the id stays in the list, and a new install still erases the entry', async () => {
    const a = await start();
    await add(a);
    mockFails.delete.add('rpc.custom.42161');
    a.gate.grant('network.remove');
    a.nets.removeCustomNetwork(42161);
    await new Promise((r) => setTimeout(r, 0));
    expect(mockSecrets.get('rpc.custom.42161')).toBe(ARB.rpc);
    expect(JSON.parse(mockSecrets.get('rpc.custom.ids')!)).toEqual([42161]);
    mockFails.delete.clear();
    await a.rpc.forgetRpcKeys();
    expect([...mockSecrets.keys()].filter((k) => k.startsWith('rpc.custom.'))).toEqual([]);
  });

  it('§7: a new install erases every added network’s endpoint (forgetRpcKeys)', async () => {
    const a = await start();
    await add(a);
    await add(a, { ...ARB, chainId: 10, name: 'Optimism', rpc: 'https://op.node-example.com/v1' });
    await a.rpc.forgetRpcKeys();
    expect([...mockSecrets.keys()].filter((k) => k.startsWith('rpc.custom.'))).toEqual([]);
  });

  it('the plain list from before (endpoints in the rows): taken once, the endpoints moved to the Keychain, registered', async () => {
    await earlierBuild();
    mockRows.set('networks.v1', JSON.stringify([ARB, { ...ARB, chainId: 10, name: 'Bad', rpc: 'https://192.168.1.10/rpc' }]));
    const a = await start();
    expect(a.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
    // A form never taken is dropped, as before, and not moved.
    expect(a.networks.findNetwork('custom:10')).toBeNull();
    expect(mockSecrets.has('rpc.custom.10')).toBe(false);
    expect(mockSecrets.get('rpc.custom.42161')).toBe(ARB.rpc);
    expect(mockRows.get('networks.v1')).not.toMatch(/rpc/);
    expect(Array.isArray(JSON.parse(mockRows.get('networks.v1')!))).toBe(false);
    await a.stores.flushIntegrityVersions();
    const b = await start();
    expect(b.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
  });

  it('the Keychain refusing at the move: the endpoint stays in the row and is used, and is moved at a later start', async () => {
    await earlierBuild();
    mockRows.set('networks.v1', JSON.stringify([ARB]));
    mockKeychainLocked = true;
    const a = await start();
    mockKeychainLocked = false;
    expect(a.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
    expect(mockRows.get('networks.v1')).toMatch(/arb1/);
    await a.stores.flushIntegrityVersions();
    const b = await start();
    expect(mockRows.get('networks.v1')).not.toMatch(/rpc/);
    expect(b.networks.findNetwork('custom:42161')?.rpcs).toEqual([ARB.rpc]);
  });

  it('before the integrity key is loaded it is not opened', () => {
    expect(() => modules().nets.getNetworkStore()).toThrow('Integrity key not loaded.');
  });
});
