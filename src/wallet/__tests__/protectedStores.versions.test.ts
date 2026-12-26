import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

import { addContact } from '@/core/contacts/contacts';
import { LOCKED_LIMITS, setLimit } from '@/core/limits/limits';
import { STRICT_SITE_AUTH } from '@/core/provider/authPolicy';

/**
 * Audit L33: the signed settings carry a version, and the Keychain keeps the last one written. An older copy of
 * the database (genuine, signed with the same key) or a removed row is noticed as a change made outside the app,
 * and fails closed, the same as an edit. The first start after the update numbers what is there instead of
 * flagging it.
 * Replaced: the app database (a map that outlives a restart) and the Keychain (another map).
 */
const mockRows = new Map<string, string>();
let mockPersists = true;
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => mockPersists,
}));
const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
  },
}));

type Stores = typeof import('../protectedStores');
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

/** The stores as a fresh start of the app would load them: what is in memory goes, the rows and the Keychain stay. */
async function freshStart(): Promise<Stores> {
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let stores!: Stores;
  jest.isolateModules(() => {
    stores = jest.requireActual('../protectedStores') as Stores;
  });
  await stores.loadIntegrityKey();
  return stores;
}

const versions = () => JSON.parse(mockSecrets.get('integrity.versions.v1') ?? 'null') as Record<string, number> | null;
/** What every start numbers first, in the Keychain, when it has no version for them (D134): the history, the networks, the auto-lock time. */
const LATER = { 'history.v1': 1, 'networks.v1': 1, 'lock.v1': 1, 'tokens.v1': 1 };
const TOKEN = 'ethereum:0x5FbDB2315678afecb367f032d93F642f64180aa3';
const MOM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  mockPersists = true;
});

describe('an older copy of the database', () => {
  it('limits: version 1, then 2; the database alone put back to 1 → changed, every send confirmed', async () => {
    const first = await freshStart();
    first.getLimitsStore().update((l) => setLimit(l, TOKEN, 1000n));
    const old = mockRows.get('limits.v1')!;
    first.getLimitsStore().update((l) => setLimit(l, TOKEN, 0n));
    await first.flushIntegrityVersions();
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 2 });

    mockRows.set('limits.v1', old);
    const store = (await freshStart()).getLimitsStore();
    expect(store.tampered()).toBe(true);
    expect(store.get()).toEqual(LOCKED_LIMITS);
  });

  it('an address book with 「認証なしOK」 that the owner has since taken off does not come back with it', async () => {
    const first = await freshStart();
    first.getContactsStore().update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
    const old = mockRows.get('contacts.v1')!;
    first.getContactsStore().update((l) => l.map((c) => ({ ...c, trusted: false })));
    await first.flushIntegrityVersions();

    mockRows.set('contacts.v1', old);
    const store = (await freshStart()).getContactsStore();
    expect(store.tampered()).toBe(true);
    expect(store.get().some((c) => c.trusted)).toBe(false);
  });
});

describe('a removed row', () => {
  it('siteAuth.v1 saved once, then deleted from the database → changed, back to asking every time', async () => {
    const first = await freshStart();
    first.getSiteAuthStore().update(() => 'always');
    first.getSiteAuthStore().update(() => 'never');
    await first.flushIntegrityVersions();
    mockRows.delete('siteAuth.v1');
    const store = (await freshStart()).getSiteAuthStore();
    expect(store.tampered()).toBe(true);
    expect(store.get()).toBe(STRICT_SITE_AUTH);
  });

  it('a label never saved is not missing: its default, not a change', async () => {
    const store = (await freshStart()).getSiteAuthStore();
    expect(store.tampered()).toBe(false);
  });
});

describe('a crash between the two writes', () => {
  async function savedTwice() {
    const first = await freshStart();
    for (let i = 1; i <= 5; i++) first.getLimitsStore().update((l) => setLimit(l, TOKEN, BigInt(i)));
    await first.flushIntegrityVersions();
    return first;
  }

  it('database at 5, Keychain at 4 (the app stopped after the database) → believed, and the Keychain catches up', async () => {
    await savedTwice();
    mockSecrets.set('integrity.versions.v1', JSON.stringify({ 'limits.v1': 4 }));
    const again = await freshStart();
    expect(again.getLimitsStore().tampered()).toBe(false);
    await again.flushIntegrityVersions();
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 5 });
  });

  it('database at 4, Keychain at 5 → changed', async () => {
    const first = await freshStart();
    for (let i = 1; i <= 4; i++) first.getLimitsStore().update((l) => setLimit(l, TOKEN, BigInt(i)));
    const four = mockRows.get('limits.v1')!;
    first.getLimitsStore().update((l) => setLimit(l, TOKEN, 5n));
    await first.flushIntegrityVersions();
    mockRows.set('limits.v1', four);
    expect((await freshStart()).getLimitsStore().tampered()).toBe(true);
  });

  it('a save after a change found goes above every version seen, never below the Keychain', async () => {
    await savedTwice();
    mockRows.delete('limits.v1');
    const again = await freshStart();
    expect(again.getLimitsStore().tampered()).toBe(true);
    again.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
    await again.flushIntegrityVersions();
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 6 });
    expect((await freshStart()).getLimitsStore().tampered()).toBe(false);
  });
});

describe('the first start after the update', () => {
  /** Saved by the version before this one: no `n`, the HMAC without it, nothing in the Keychain but the key. */
  function savedBefore(label: string, value: unknown) {
    const key = hexToBytes(mockSecrets.get('integrity.v1')!);
    const json = JSON.stringify(value);
    mockRows.set(label, JSON.stringify({ v: value, mac: bytesToHex(hmac(sha256, key, utf8ToBytes(`${label}\n${json}`))) }));
  }

  it('numbers what is there as version 1 instead of flagging it; that old format is a change from then on', async () => {
    mockSecrets.set('integrity.v1', bytesToHex(new Uint8Array(32).fill(3)));
    savedBefore('limits.v1', { [TOKEN]: '1000' });
    savedBefore('siteAuth.v1', 'never');
    const before = mockRows.get('limits.v1')!;

    const first = await freshStart();
    expect(first.getLimitsStore().tampered()).toBe(false);
    expect(first.getLimitsStore().get()).toEqual({ [TOKEN]: '1000' });
    expect(first.getSiteAuthStore().get()).toBe('never');
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 1, 'siteAuth.v1': 1 });
    expect(JSON.parse(mockRows.get('limits.v1')!).n).toBe(1);

    // The copy from before the update put back: a change.
    mockRows.set('limits.v1', before);
    const again = await freshStart();
    expect(again.getLimitsStore().tampered()).toBe(true);
    expect(again.getLimitsStore().get()).toEqual(LOCKED_LIMITS);
    expect(again.getSiteAuthStore().tampered()).toBe(false);
  });

  it('one that was already changed before the update stays a change', async () => {
    mockSecrets.set('integrity.v1', bytesToHex(new Uint8Array(32).fill(3)));
    savedBefore('siteAuth.v1', 'always');
    mockRows.set('siteAuth.v1', mockRows.get('siteAuth.v1')!.replace('always', 'never'));
    const store = (await freshStart()).getSiteAuthStore();
    expect(store.tampered()).toBe(true);
    expect(store.get()).toBe(STRICT_SITE_AUTH);
  });

  it('without a database (it could not be opened), nothing is numbered and the Keychain is not written', async () => {
    mockPersists = false;
    const first = await freshStart();
    first.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
    await first.flushIntegrityVersions();
    expect(versions()).toBeNull();
  });
});

describe('a new install', () => {
  it('forgets the key and versions an earlier install left in the Keychain, and any signed row', async () => {
    const first = await freshStart();
    first.getSiteAuthStore().update(() => 'never');
    await first.flushIntegrityVersions();
    expect(versions()).toEqual({ ...LATER, 'siteAuth.v1': 1 });
    const earlier = mockRows.get('siteAuth.v1')!;

    // iOS: the app is removed and put back. The database is new; the Keychain stays.
    mockRows.clear();
    await first.forgetIntegrity();
    const again = await freshStart();
    expect(again.getSiteAuthStore().tampered()).toBe(false);
    expect(versions()).toEqual(LATER);

    // The earlier install's row put back is not believed: it was signed with a key that is gone.
    mockRows.set('siteAuth.v1', earlier);
    const later = (await freshStart()).getSiteAuthStore();
    expect(later.tampered()).toBe(true);
    expect(later.get()).toBe(STRICT_SITE_AUTH);
  });
});
