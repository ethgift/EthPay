import { addContact } from '@/core/contacts/contacts';
import { rememberPaid, setHidden } from '@/core/shop/contract/known';
import { addShop, newShop, removeShop } from '@/core/shop/shop';


/**
 * Audit L31: when the address book (or the shop lists) was changed outside the app, the entries that still pass
 * their own check stay as they are, and the others are held apart: shown in full, used nowhere, until the owner
 * has looked at each one. The old way kept every entry, took 「認証なしOK」 off them all, and signed the swapped
 * address again with the next save, which also cleared the warning.
 * Replaced: the app database and the Keychain (maps that outlive a restart).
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
const mockClock = { boot: 'run-1', ms: 1_000 };
jest.mock('@/core/guard/clock', () => ({ ...jest.requireActual('@/core/guard/clock'), monotonicNow: () => mockClock }));

type Gate = typeof import('../authGate');
type Stores = typeof import('../protectedStores') & { gate: Gate };
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

/** A fresh start of the app: what is in memory goes, the rows and the Keychain stay. */
async function freshStart(): Promise<Stores> {
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let stores!: Stores;
  jest.isolateModules(() => {
    // The PIN's leave from the same start as the stores that check it.
    stores = { ...(jest.requireActual('../protectedStores') as typeof import('../protectedStores')), gate: jest.requireActual('../authGate') as Gate };
  });
  await stores.loadIntegrityKey();
  return stores;
}
async function restart(s: Stores): Promise<Stores> {
  await s.flushIntegrityVersions();
  return freshStart();
}

// Public development addresses (Hardhat/Foundry), no real funds.
const MOM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SON = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ATTACKER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const AUNT = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65';

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
});

/** 母 and 息子, both 「認証なしOK」. */
async function family(): Promise<Stores> {
  const s = await freshStart();
  s.getContactsStore().update((l) =>
    addContact(addContact(l, { id: 'mom', address: MOM, name: '母', trusted: true, now: 1 }), { id: 'son', address: SON, name: '息子', trusted: true, now: 2 }),
  );
  return s;
}

describe('the address book, changed outside the app', () => {
  it('only 母, whose address was swapped, is held apart; 息子 keeps 「認証なしOK」', async () => {
    const s = await family();
    mockRows.set('contacts.v1', mockRows.get('contacts.v1')!.replace(MOM, ATTACKER));
    const store = (await restart(s)).getContactsStore();
    expect(store.tampered()).toBe(true);
    expect(store.get().map((c) => [c.name, c.trusted])).toEqual([['息子', true]]);
    // Held apart, with the whole address to look at, and never 「認証なしOK」.
    expect(store.held().map((c) => [c.name, c.address, c.trusted])).toEqual([['母', ATTACKER, false]]);
  });

  it('saving the book for something else does not take 母 back in, and the warning stays (also after a restart)', async () => {
    const s = await family();
    mockRows.set('contacts.v1', mockRows.get('contacts.v1')!.replace(MOM, ATTACKER));
    const s2 = await restart(s);
    s2.getContactsStore().update((l) => addContact(l, { id: 'aunt', address: AUNT, name: '叔母', now: 3 }));
    expect(s2.getContactsStore().get().map((c) => c.address)).not.toContain(ATTACKER);
    expect(s2.getContactsStore().tampered()).toBe(true);
    const later = (await restart(s2)).getContactsStore();
    expect(later.get().map((c) => c.name)).toEqual(['息子', '叔母']);
    expect(later.held().map((c) => c.address)).toEqual([ATTACKER]);
    expect(later.tampered()).toBe(true);
  });

  it('「正しい」 needs the PIN, and brings 母 back without 「認証なしOK」; 「消す」 asks nothing', async () => {
    const s = await family();
    mockRows.set('contacts.v1', mockRows.get('contacts.v1')!.replace(MOM, ATTACKER).replace(SON, AUNT));
    const s2 = await restart(s);
    const store = s2.getContactsStore();
    expect(store.held()).toHaveLength(2);
    expect(() => store.release('mom')).toThrow(s2.gate.NotAuthorized);
    expect(store.held()).toHaveLength(2);
    s2.gate.grant('contact.release');
    store.release('mom');
    expect(store.get().map((c) => [c.name, c.trusted])).toEqual([['母', false]]);
    store.dropHeld('son');
    expect(store.held()).toEqual([]);
    expect(store.tampered()).toBe(false);
  });

  it('an entry copied in from an older save is held too, though its own signature was once real', async () => {
    const s = await family();
    const older = JSON.parse(mockRows.get('contacts.v1')!) as { v: unknown[]; im: string[] };
    // The owner then takes 「認証なしOK」 off 母.
    s.getContactsStore().update((l) => l.map((c) => (c.id === 'mom' ? { ...c, trusted: false } : c)));
    const now = JSON.parse(mockRows.get('contacts.v1')!) as { v: unknown[]; im: string[] };
    // The old 母 (still 「認証なしOK」) is spliced into the current save.
    mockRows.set('contacts.v1', JSON.stringify({ ...now, v: [older.v[0], now.v[1]], im: [older.im[0], now.im[1]] }));
    const store = (await restart(s)).getContactsStore();
    expect(store.get().map((c) => c.name)).toEqual(['息子']);
    expect(store.held().map((c) => [c.name, c.trusted])).toEqual([['母', false]]);
  });

  it('a whole older copy put back: everyone in it is held', async () => {
    const s = await family();
    const older = mockRows.get('contacts.v1')!;
    s.getContactsStore().update((l) => l.map((c) => ({ ...c, trusted: false })));
    mockRows.set('contacts.v1', older);
    const store = (await restart(s)).getContactsStore();
    expect(store.get()).toEqual([]);
    expect(store.held().map((c) => c.name)).toEqual(['母', '息子']);
    expect(store.held().every((c) => !c.trusted)).toBe(true);
  });

  it('an address added outside the app is held, not listed', async () => {
    const s = await family();
    const saved = JSON.parse(mockRows.get('contacts.v1')!) as { v: Record<string, unknown>[]; im: string[] };
    mockRows.set('contacts.v1', JSON.stringify({ ...saved, v: [...saved.v, { ...saved.v[0], id: 'evil', name: '銀行', address: ATTACKER }], im: [...saved.im, saved.im[0]] }));
    const store = (await restart(s)).getContactsStore();
    expect(store.get().map((c) => c.name)).toEqual(['母', '息子']);
    expect(store.held().map((c) => c.name)).toEqual(['銀行']);
  });

  it('a book saved before entries were signed one by one gets them at the next start', async () => {
    const s = await family();
    const saved = JSON.parse(mockRows.get('contacts.v1')!) as { im?: unknown };
    delete saved.im;
    mockRows.set('contacts.v1', JSON.stringify(saved));
    const again = await restart(s);
    expect(again.getContactsStore().tampered()).toBe(false);
    expect(Array.isArray((JSON.parse(mockRows.get('contacts.v1')!) as { im?: unknown }).im)).toBe(true);
  });
});

describe('the shop lists, changed outside the app', () => {
  const shop = (name: string) => newShop({ name, chainId: 31337, token: null });

  it('a shop whose own check fails is held, locked and without its coupon, until released with the PIN', async () => {
    const s = await freshStart();
    s.getShopsStore().update((l) => addShop(addShop(l, { id: 'aaaaaaaa', shop: shop('パン屋'), now: 1 }), { id: 'bbbbbbbb', shop: { ...shop('花屋'), locked: false }, now: 2 }));
    mockRows.set('shops.v1', mockRows.get('shops.v1')!.replace('パン屋', 'パン屋2'));
    const s2 = await restart(s);
    const store = s2.getShopsStore();
    expect(store.held()).toEqual(['aaaaaaaa']);
    expect(store.tampered()).toBe(true);
    expect(store.get().find((e) => e.id === 'aaaaaaaa')!.shop.locked).toBe(true);
    // The other shop is as the owner left it.
    expect(store.get().find((e) => e.id === 'bbbbbbbb')!.shop.locked).toBe(false);
    // Saving for another reason does not release it.
    store.update((l) => l);
    expect(store.held()).toEqual(['aaaaaaaa']);
    expect(() => store.release('aaaaaaaa')).toThrow(s2.gate.NotAuthorized);
    s2.gate.grant('shop.release');
    store.release('aaaaaaaa');
    expect(store.held()).toEqual([]);
    expect(store.tampered()).toBe(false);
  });

  // Audit A4-J223: the notice on the お店 tab stood for a register that was gone, and for good.
  it('one that is held and removed takes the notice with it; so does one that was removed before that was so', async () => {
    const s = await freshStart();
    s.getShopsStore().update((l) => addShop(addShop(l, { id: 'aaaaaaaa', shop: shop('パン屋'), now: 1 }), { id: 'bbbbbbbb', shop: shop('花屋'), now: 2 }));
    mockRows.set('shops.v1', mockRows.get('shops.v1')!.replace('パン屋', 'パン屋2').replace('花屋', '花屋2'));
    const s2 = await restart(s);
    const store = s2.getShopsStore();
    expect([...store.held()].sort()).toEqual(['aaaaaaaa', 'bbbbbbbb']);
    store.remove('aaaaaaaa');
    expect(store.get().map((e) => e.id)).toEqual(['bbbbbbbb']);
    expect(store.held()).toEqual(['bbbbbbbb']);
    // As it was removed before: from the list alone.
    store.update((l) => removeShop(l, 'bbbbbbbb'));
    expect(store.held()).toEqual(['bbbbbbbb']);
    const later = (await restart(s2)).getShopsStore();
    expect(later.get()).toEqual([]);
    expect(later.held()).toEqual([]);
    expect(later.tampered()).toBe(false);
  });

  it('one that this version cannot read stays held: it is still in the list, for a version that can', async () => {
    const s = await freshStart();
    const unknown = { id: 'cccccccc', from: 'a later version' };
    s.getShopsStore().updateWithHeld(({ value }) => ({ value: [...value, unknown as never], held: ['cccccccc'] }));
    const s2 = await restart(s);
    expect(s2.getShopsStore().get()).toEqual([]);
    expect(s2.getShopsStore().held()).toEqual(['cccccccc']);
  });

  it('the shops paid before: an entry that fails is new again (hidden stays hidden), the rest are kept', async () => {
    const s = await freshStart();
    const A = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
    const B = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';
    s.getKnownShopsStore().update((l) => setHidden(rememberPaid(rememberPaid(l, { chainId: 31337, address: A, name: 'パン屋', now: 1 }), { chainId: 31337, address: B, name: '花屋', now: 2 }), { chainId: 31337, address: B, name: '花屋', now: 3 }, true));
    const saved = JSON.parse(mockRows.get('knownShops.v1')!) as { v: { count: number; address: string }[] };
    mockRows.set('knownShops.v1', JSON.stringify({ ...saved, v: saved.v.map((k) => ({ ...k, count: k.count + 5 })) }));
    const store = (await restart(s)).getKnownShopsStore();
    expect(store.tampered()).toBe(true);
    // Both entries were edited: the hidden one stays hidden with no payments believed; the other is forgotten.
    expect(store.get().map((k) => [k.address, k.count, k.hidden ?? false])).toEqual([[B, 0, true]]);
  });
});
