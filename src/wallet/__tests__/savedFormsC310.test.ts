/**
 * Audit A4, C310: the form every signed list is saved in, as the first release writes it, kept here as it stands in the
 * database and the Keychain. A later version has to read it: when this fails, the change needs a way to take the old
 * form over (docs/TECH.md 「保存の形を変える時」); savedForms.release1.json itself is not to be written anew.
 * And: an entry a version cannot read stays in the list it saves.
 *
 * The addresses, the keys and the names are made up; no real key is in it.
 */
import SAVED from './savedForms.release1.json';

const mockRows = new Map<string, string>();
const mockPhone = { full: false };
jest.mock('../appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockRows.get(k) ?? null,
    set: (k: string, v: string) => {
      if (mockPhone.full) throw new Error('database or disk is full');
      mockRows.set(k, v);
    },
    delete: (k: string) => void mockRows.delete(k),
  }),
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
jest.spyOn(console, 'warn').mockImplementation(() => {});

let mockOs: 'ios' | 'android' | null = null;
jest.mock('react-native/Libraries/Utilities/Platform', () => {
  const real = jest.requireActual('react-native/Libraries/Utilities/Platform') as { default?: { OS: string } } & { OS: string };
  const p = real.default ?? real;
  const mocked = Object.create(p, { OS: { get: () => mockOs ?? p.OS } }) as { OS: string };
  return { __esModule: true, default: mocked };
});

const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown; __DEV__?: boolean };

/* eslint-disable @typescript-eslint/no-require-imports */
async function start() {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  const stores = require('../protectedStores') as typeof import('../protectedStores');
  await stores.loadIntegrityKey();
  return {
    stores,
    nets: require('../networkState') as typeof import('../networkState'),
    chain: require('../chainState') as typeof import('../chainState'),
    tokens: require('../tokenState') as typeof import('../tokenState'),
    shop: require('@/core/shop/shop') as typeof import('@/core/shop/shop'),
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */
const readAll = ({ stores, nets, chain, tokens }: Awaited<ReturnType<typeof start>>) => ({
  'contacts.v1': stores.getContactsStore().get(),
  'limits.v1': stores.getLimitsStore().get(),
  'siteAuth.v1': stores.getSiteAuthStore().get(),
  'extensions.v1': stores.getExtensionsStore().get(),
  'shops.v1': stores.getShopsStore().get(),
  'knownShops.v1': stores.getKnownShopsStore().get(),
  'accounts.v1': stores.getSignedAccountsStore().get(),
  'history.v1': { sends: chain.getHistoryStore().get() },
  'networks.v1': nets.getNetworkStore().get(),
  'lock.v1': stores.getLockStore().get(),
  'tokens.v1': tokens.getTokenStore().get(),
});
const valueIn = (label: string) => (JSON.parse(mockRows.get(label)!) as { v: never }).v;
/** As signed by the app itself, with another value in it. */
async function resign(label: string, change: (v: never) => unknown) {
  const { sign } = jest.requireActual('@/core/integrity/signed') as typeof import('@/core/integrity/signed');
  const { hexToBytes } = jest.requireActual('@/core/crypto/hex') as typeof import('@/core/crypto/hex');
  const n = (JSON.parse(mockRows.get(label)!) as { n: number }).n;
  mockRows.set(label, sign(hexToBytes(SAVED.keychain['integrity.v2'].slice(0, 64)), label, change(valueIn(label)), n, { items: label === 'contacts.v1' || label === 'shops.v1' }));
}

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  Object.entries(SAVED.rows).forEach(([k, v]) => mockRows.set(k, v));
  Object.entries(SAVED.keychain).forEach(([k, v]) => mockSecrets.set(k, v));
  cache.__DEV__ = false;
});
afterEach(() => {
  cache.__DEV__ = true;
});

it('every list of the first release is read whole, and none is taken for changed', async () => {
  const s = await start();
  expect([...s.stores.SIGNED_LABELS].sort()).toEqual(Object.keys(SAVED.rows).sort());
  const now = readAll(s);
  for (const label of s.stores.SIGNED_LABELS) expect([label, JSON.parse(JSON.stringify(now[label]))]).toEqual([label, valueIn(label)]);
  const { getContactsStore, getLimitsStore, getSiteAuthStore, getExtensionsStore, getShopsStore, getKnownShopsStore, getSignedAccountsStore, getLockStore } = s.stores;
  for (const store of [getContactsStore(), getLimitsStore(), getSiteAuthStore(), getExtensionsStore(), getShopsStore(), getKnownShopsStore(), getSignedAccountsStore(), getLockStore()]) expect(store.tampered()).toBe(false);
  expect(s.nets.takeNetworksNotice()).toBe(false);
  expect(s.chain.getHistoryStore().takeNotice?.()).toBe(false);
});

describe('a phone with a build from before the list of tokens was signed (tokens.v1, A4-L30)', () => {
  const plain = () => {
    const before = valueIn('tokens.v1') as { custom: { id: string }[] };
    mockRows.set('tokens.v1', JSON.stringify(before));
    const { 'tokens.v1': _, ...known } = JSON.parse(mockSecrets.get('integrity.versions.v1')!) as Record<string, number>;
    mockSecrets.set('integrity.versions.v1', JSON.stringify(known));
    return before.custom;
  };
  const custom = (s: Awaited<ReturnType<typeof start>>) => s.tokens.getTokenStore().get().custom;
  afterEach(() => {
    mockOs = null;
  });

  it('Android: the update takes it over, signs it and doubts none of it; a plain list put in later is a change', async () => {
    mockOs = 'android';
    const mine = plain();
    expect(mine.length).toBeGreaterThan(0);
    let s = await start();
    expect(custom(s).map((c) => [c.id, 'unsure' in c])).toEqual(mine.map((c) => [c.id, false]));
    await s.stores.flushIntegrityVersions();
    expect(JSON.parse(mockRows.get('tokens.v1')!)).toMatchObject({ n: 1, mac: expect.any(String) });
    mockRows.set('tokens.v1', JSON.stringify({ custom: mine, hidden: [], removed: [], looks: {} }));
    s = await start();
    expect(custom(s).every((c) => !!c.unsure)).toBe(true);
  });

  describe('J45: that first start is stopped after the Keychain has the number and before the list is signed', () => {
    /** The phone has no room, so the start fails: the app then says so. */
    const stopped = async () => {
      mockPhone.full = true;
      await expect(start()).rejects.toThrow('full');
      mockPhone.full = false;
    };
    const known = () => JSON.parse(mockSecrets.get('integrity.versions.v1')!) as Record<string, number>;
    beforeEach(() => {
      mockOs = 'android';
    });

    it('the next start signs that list and doubts none of it, also after two that were stopped', async () => {
      const mine = plain();
      await stopped();
      expect(known()).toMatchObject({ 'tokens.v1': 1 });
      await stopped();
      let s = await start();
      expect(custom(s).map((c) => [c.id, 'unsure' in c])).toEqual(mine.map((c) => [c.id, false]));
      await s.stores.flushIntegrityVersions();
      expect(JSON.parse(mockRows.get('tokens.v1')!)).toMatchObject({ n: 1, mac: expect.any(String) });
      expect(Object.keys(known()).filter((k) => k.startsWith('was:'))).toEqual([]);
      // Taken over once: the same list put back plain is a change from then on.
      mockRows.set('tokens.v1', JSON.stringify({ custom: mine, hidden: [], removed: [], looks: {} }));
      s = await start();
      expect(custom(s).every((c) => !!c.unsure)).toBe(true);
    });

    it('with room made, the same start goes on where it stood (「もう一度」)', async () => {
      const mine = plain();
      await stopped();
      mockPhone.full = true;
      jest.resetModules();
      delete cache.__ethpayIntegrityKey;
      delete cache.__ethpayIntegrityVersions;
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const stores = require('../protectedStores') as typeof import('../protectedStores');
      await expect(stores.loadIntegrityKey()).rejects.toThrow('full');
      mockPhone.full = false;
      await stores.loadIntegrityKey();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const tokens = require('../tokenState') as typeof import('../tokenState');
      expect(tokens.getTokenStore().get().custom.map((c) => [c.id, 'unsure' in c])).toEqual(mine.map((c) => [c.id, false]));
    });

    it('another list put in between is a change', async () => {
      const mine = plain();
      await stopped();
      mockRows.set('tokens.v1', JSON.stringify({ ...(JSON.parse(mockRows.get('tokens.v1')!) as object), custom: mine.map((c) => ({ ...c, decimals: 2 })) }));
      const s = await start();
      expect(custom(s)).toHaveLength(mine.length);
      expect(custom(s).every((c) => c.unsure === true)).toBe(true);
    });
  });

  it('a new phone with no room at its very first start says of nothing that it was changed', async () => {
    mockOs = 'android';
    mockRows.clear();
    mockSecrets.clear();
    mockPhone.full = true;
    await expect(start()).rejects.toThrow('full');
    mockPhone.full = false;
    const s = await start();
    expect([s.chain.getHistoryStore().takeNotice?.(), s.nets.takeNetworksNotice(), s.stores.getLockStore().tampered()]).toEqual([false, false, false]);
  });

  it('an iPhone: never taken over, as anyone could have put it into a backup (C261)', async () => {
    mockOs = 'ios';
    const mine = plain();
    expect(custom(await start()).map((c) => [c.id, !!c.unsure])).toEqual(mine.map((c) => [c.id, true]));
  });
});

it('a register, a contact and a token that this version cannot read stay in what it saves', async () => {
  const register = { id: '2222222222222222', shop: { from: 'a rule of another version' }, createdAt: 1, updatedAt: 1 };
  const contact = { id: 'later', address: 'someone.eth', name: 'later' };
  const token = { id: 'monad:0x1', network: 'monad', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', symbol: 'MON', decimals: 18 };
  await resign('shops.v1', (v: unknown[]) => [register, ...v]);
  await resign('contacts.v1', (v: unknown[]) => [contact, ...v]);
  await resign('tokens.v1', (v: { custom: unknown[]; removed: string[]; looks: object }) => ({ ...v, custom: [token, ...v.custom], removed: ['base:EURC', ...v.removed], looks: { ...v.looks, 'base:EURC': { mark: 'E' } } }));
  for (let round = 0; round < 2; round++) {
    const s = await start();
    expect(s.stores.getShopsStore().tampered()).toBe(false);
    expect(s.stores.getShopsStore().get().map((e) => e.id)).not.toContain(register.id);
    s.stores.getShopsStore().update((l) => l.map((e) => ({ ...e, updatedAt: 7 })));
    s.stores.getContactsStore().update((l) => l.map((c) => ({ ...c, name: '父' })));
    s.tokens.getTokenStore().update((p) => ({ ...p, hidden: [...p.hidden, 'base:USDC'] }));
    await s.stores.flushIntegrityVersions();
    expect(valueIn('shops.v1')).toHaveLength(2);
    expect(valueIn('shops.v1')).toContainEqual(register);
    expect(valueIn('contacts.v1')).toHaveLength(2);
    expect(valueIn('contacts.v1')).toContainEqual(contact);
    expect((valueIn('tokens.v1') as { custom: unknown[] }).custom).toHaveLength(2);
    expect(valueIn('tokens.v1')).toMatchObject({ custom: expect.arrayContaining([token]), removed: expect.arrayContaining(['base:EURC']), looks: { 'base:EURC': { mark: 'E' } } });
  }
  // What the owner takes off the list goes.
  const s = await start();
  s.stores.getContactsStore().update(() => []);
  s.stores.getShopsStore().update((l) => s.shop.removeShop(l, l[0].id));
  expect(valueIn('contacts.v1')).toEqual([contact]);
  expect(valueIn('shops.v1')).toEqual([register]);
});
