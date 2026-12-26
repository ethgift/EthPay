import { addShop, editShop, newShop, sponsoredFor } from '@/core/shop/shop';

/**
 * Audit A3B-L8 (PoC: docs/security/poc/2026-12-13-B/reg/capTamper.test.ts): the shop list is signed, and a shop whose
 * own check fails is held (strictShop). Its fee cap goes with its coupon: a cap written or raised outside the app is
 * never used, and 「手数料はお店」 stays off until the owner sets the cap again (behind Face ID or the PIN, decision 3).
 * Same harness as src/wallet/__tests__/protectedStores.quarantine.test.ts.
 */
const mockRows = new Map<string, string>();
jest.mock('@/wallet/appDriver', () => ({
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
const mockClock = { boot: 'run-1', ms: 1_000 };
jest.mock('@/core/guard/clock', () => ({ ...jest.requireActual('@/core/guard/clock'), monotonicNow: () => mockClock }));
// The owner's release of a held shop is behind the PIN; here it is let through.
jest.mock('@/wallet/authGate', () => ({ ...jest.requireActual('@/wallet/authGate'), consume: () => {} }));

type Stores = typeof import('@/wallet/protectedStores');
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };
async function freshStart(): Promise<Stores> {
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let stores!: Stores;
  jest.isolateModules(() => {
    stores = jest.requireActual('@/wallet/protectedStores') as Stores;
  });
  await stores.loadIntegrityKey();
  return stores;
}
async function restart(s: Stores): Promise<Stores> {
  await s.flushIntegrityVersions();
  return freshStart();
}

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
});

describe('A3B-L8: the fee cap of a shop edited outside the app is not used', () => {
  it('the PoC: a cap raised outside the app is dropped with the coupon; 「手数料はお店」 is off', async () => {
    const s = await freshStart();
    const shop = editShop({ ...newShop({ name: 'パン屋', chainId: 1, token: JPYC }), locked: false }, { feeCap: { currency: 'jpy', value: '5000000000' } }); // 50 円
    s.getShopsStore().update((l) => addShop(l, { id: 'aaaaaaaa', shop, now: 1 }));
    const row = mockRows.get('shops.v1')!;
    expect(row).toContain('"value":"5000000000"');
    mockRows.set('shops.v1', row.split('"value":"5000000000"').join('"value":"999999999999999999999999999999"'));
    const store = (await restart(s)).getShopsStore();
    expect(store.tampered()).toBe(true);
    expect(store.held()).toEqual(['aaaaaaaa']);
    const got = store.get()[0].shop;
    expect(got.coupon).toBeUndefined();
    expect(got.locked).toBe(true);
    expect(got.feeCap).toBeUndefined();
    expect(sponsoredFor(got, JPYC)).toBe(false);
  });

  it('the PoC: 「手数料はお店」 turned on outside the app for a shop that never had it stays off', async () => {
    const s = await freshStart();
    const shop = { ...newShop({ name: 'パン屋', chainId: 1, token: JPYC }), locked: false };
    s.getShopsStore().update((l) => addShop(l, { id: 'aaaaaaaa', shop, now: 1 }));
    const row = mockRows.get('shops.v1')!;
    expect(row.split('"locked":false').length - 1).toBeGreaterThan(0);
    mockRows.set('shops.v1', row.split('"locked":false').join('"feeCap":{"currency":"eth","value":"1000000000000000000"},"locked":false'));
    const store = (await restart(s)).getShopsStore();
    expect(store.tampered()).toBe(true);
    const got = store.get()[0].shop;
    expect(got.feeCap).toBeUndefined();
    expect(sponsoredFor(got, JPYC)).toBe(false);
  });

  it('released by the owner, the shop comes back without the cap: it is set again in the settings', async () => {
    const s = await freshStart();
    const shop = editShop({ ...newShop({ name: 'パン屋', chainId: 1, token: JPYC }), locked: false }, { feeCap: { currency: 'jpy', value: '5000000000' } });
    s.getShopsStore().update((l) => addShop(l, { id: 'aaaaaaaa', shop, now: 1 }));
    const row = mockRows.get('shops.v1')!;
    mockRows.set('shops.v1', row.split('"value":"5000000000"').join('"value":"5000000001"'));
    const s2 = await restart(s);
    s2.getShopsStore().release('aaaaaaaa');
    const s3 = await restart(s2);
    expect(s3.getShopsStore().held()).toEqual([]);
    expect(s3.getShopsStore().get()[0].shop.feeCap).toBeUndefined();
  });

  it('a shop that was not edited keeps its cap', async () => {
    const s = await freshStart();
    const shop = editShop({ ...newShop({ name: 'パン屋', chainId: 1, token: JPYC }), locked: false }, { feeCap: { currency: 'jpy', value: '5000000000' } });
    s.getShopsStore().update((l) => addShop(l, { id: 'aaaaaaaa', shop, now: 1 }));
    const store = (await restart(s)).getShopsStore();
    expect(store.tampered()).toBe(false);
    expect(store.get()[0].shop.feeCap).toEqual({ currency: 'jpy', value: '5000000000' });
  });
});
