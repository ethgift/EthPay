import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

import { addContact } from '@/core/contacts/contacts';
import { DEFAULT_LIMITS, LOCKED_LIMITS, setLimit } from '@/core/limits/limits';
import { DEFAULT_SITE_AUTH, STRICT_SITE_AUTH } from '@/core/provider/authPolicy';

/**
 * Audit A2-L54: the versions the Keychain keeps (L33) are the only thing that tells an older copy of a signed row
 * from the latest. Once the saves are numbered, the key is kept with a mark that says so (integrity.v2, `<64 hex>:n`)
 * and integrity.v1 is removed. A start that finds the mark, or a numbered row, without versions, or versions it cannot
 * read, is not the first start after the update: it does not number what is there afresh, and believes nothing saved
 * until it is saved again (fail closed). Adapted from the audit's proof of concept
 * (docs/security/poc/2026-12-11/tests/F10-01-code/versionsAnchor.test.ts).
 * Replaced: the app database (a map that outlives a restart) and the Keychain (another map).
 */
const mockRows = new Map<string, string>();
let mockPersists = true;
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => mockPersists,
}));
const mockSecrets = new Map<string, string>();
/** The Keychain does not take the versions: the app stopped before that write, or (iOS) the phone is locked. */
let mockRefuse = false;
/** Other Keychain steps that do not happen ('set <item>', 'delete <item>'): the app stopped before them, or they failed. */
const mockRefused = new Set<string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => mockSecrets.get(k) ?? null,
    set: async (k: string, v: string) => {
      if ((mockRefuse && k === 'integrity.versions.v1') || mockRefused.has(`set ${k}`)) throw new Error('Not written.');
      mockSecrets.set(k, v);
    },
    delete: async (k: string) => {
      if (mockRefused.has(`delete ${k}`)) throw new Error('Not removed.');
      mockSecrets.delete(k);
    },
  },
}));

type Stores = typeof import('../protectedStores');
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

/** A fresh start of the app: what is in memory goes, the rows and the Keychain stay. */
async function restart(): Promise<Stores> {
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  let s!: Stores;
  jest.isolateModules(() => {
    s = jest.requireActual('../protectedStores') as Stores;
  });
  await s.loadIntegrityKey();
  return s;
}

const TOKEN = 'ethereum:0x5FbDB2315678afecb367f032d93F642f64180aa3';
// Public development addresses (Hardhat/Foundry), no real funds.
const MOM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const DAD = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const versions = () => JSON.parse(mockSecrets.get('integrity.versions.v1') ?? 'null') as Record<string, number> | null;
/** What every start numbers first, in the Keychain, when it has no version for them (D134): the history, the networks, the auto-lock time. */
const LATER = { 'history.v1': 1, 'networks.v1': 1, 'lock.v1': 1, 'tokens.v1': 1 };
/** The version of the row saved under `label`. */
const nOf = (label: string) => (JSON.parse(mockRows.get(label)!) as { n: number }).n;
/** The key with the mark that the saves are numbered, as integrity.v2 keeps it. */
const MARKED = /^[0-9a-f]{64}:n$/;
/** The integrity key, wherever the Keychain keeps it: with the mark once the saves are numbered, else in integrity.v1. */
const keyHex = () => mockSecrets.get('integrity.v2')?.slice(0, 64) ?? mockSecrets.get('integrity.v1')!;
/** The key put back as a build from before the mark kept it: in integrity.v1, unmarked. Returns it. */
function unmark(): string {
  const hex = keyHex();
  mockSecrets.delete('integrity.v2');
  mockSecrets.set('integrity.v1', hex);
  return hex;
}

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  mockPersists = true;
  mockRefuse = false;
  mockRefused.clear();
});

type OldRows = { limits: string; siteAuth: string; contacts: string };

/** The owner: amount 1000, site requests 'never', a contact 認証なしOK; later all tightened. Returns the old rows. */
async function ownerHistory(): Promise<OldRows> {
  const s = await restart();
  s.getLimitsStore().update((l) => setLimit(l, TOKEN, 1000n));
  s.getSiteAuthStore().update(() => 'never');
  s.getContactsStore().update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
  const old = { limits: mockRows.get('limits.v1')!, siteAuth: mockRows.get('siteAuth.v1')!, contacts: mockRows.get('contacts.v1')! };
  s.getLimitsStore().update((l) => setLimit(l, TOKEN, 0n));
  s.getSiteAuthStore().update(() => 'always');
  s.getContactsStore().update((l) => l.map((c) => ({ ...c, trusted: false })));
  await s.flushIntegrityVersions();
  return old;
}

function putBack(old: OldRows) {
  mockRows.set('limits.v1', old.limits);
  mockRows.set('siteAuth.v1', old.siteAuth);
  mockRows.set('contacts.v1', old.contacts);
}

function expectAllChanged(s: Stores) {
  expect(s.getLimitsStore().tampered()).toBe(true);
  expect(s.getLimitsStore().get()).toEqual(LOCKED_LIMITS);
  expect(s.getSiteAuthStore().tampered()).toBe(true);
  expect(s.getSiteAuthStore().get()).toBe(STRICT_SITE_AUTH);
  expect(s.getContactsStore().tampered()).toBe(true);
  expect(s.getContactsStore().get().some((c) => c.trusted)).toBe(false);
}

function expectNoneChanged(s: Stores) {
  expect(s.getLimitsStore().tampered()).toBe(false);
  expect(s.getSiteAuthStore().tampered()).toBe(false);
  expect(s.getContactsStore().tampered()).toBe(false);
  expect(s.getSignedAccountsStore().tampered()).toBe(false);
}

describe('the versions removed, or not readable', () => {
  it('older rows put back with the versions removed: nothing is believed, and the Keychain is not put back to them', async () => {
    const old = await ownerHistory();
    putBack(old);
    mockSecrets.delete('integrity.versions.v1'); // what expo-secure-store also does on an AES-GCM tag failure
    const s = await restart();
    expectAllChanged(s);
    await s.flushIntegrityVersions();
    expect(versions()!['limits.v1']).toBeGreaterThan(JSON.parse(old.limits).n);
    expect(versions()!['siteAuth.v1']).toBeGreaterThan(JSON.parse(old.siteAuth).n);
  });

  it('a removed row with the versions removed: the strict value, not the default', async () => {
    await ownerHistory();
    mockRows.delete('siteAuth.v1');
    mockSecrets.delete('integrity.versions.v1');
    const s = await restart();
    expect(s.getSiteAuthStore().tampered()).toBe(true);
    expect(s.getSiteAuthStore().get()).toBe(STRICT_SITE_AUTH);
    expect(s.getLimitsStore().tampered()).toBe(true);
  });

  it('a plain own address list with the versions removed is a change, not taken as the list from before signing', async () => {
    await ownerHistory();
    mockRows.set('accounts.v1', JSON.stringify({ wallets: [{ id: 'w1', kind: 'mnemonic', backup: 'paper', createdAt: 1 }], accounts: [], activeId: null }));
    mockSecrets.delete('integrity.versions.v1');
    const s = await restart();
    expect(s.getSignedAccountsStore().tampered()).toBe(true);
  });

  it.each(['not json', 'null', '[]', '{"limits.v1":"x"}', '{"limits.v1":0}', '{"limits.v1":9,"siteAuth.v1":1.5}'])(
    'versions that cannot be read (%s) are not taken as none, nor in part',
    async (bad) => {
      const old = await ownerHistory();
      putBack(old);
      mockSecrets.set('integrity.versions.v1', bad);
      expectAllChanged(await restart());
    },
  );

  it('stays so at the next start; what is saved again is believed again', async () => {
    const old = await ownerHistory();
    putBack(old);
    mockSecrets.delete('integrity.versions.v1');
    const first = await restart();
    first.getSiteAuthStore().update(() => 'large');
    await first.flushIntegrityVersions();
    const s = await restart();
    expect(s.getSiteAuthStore().tampered()).toBe(false);
    expect(s.getSiteAuthStore().get()).toBe('large');
    expect(s.getLimitsStore().tampered()).toBe(true);
    expect(s.getLimitsStore().get()).toEqual(LOCKED_LIMITS);
  });

  // A database that could not be opened is an empty one in memory (appDriver): only versions that cannot be read lead
  // here then, as no row is numbered.
  it('without the database (it could not be opened) and with versions that cannot be read: changed all the same, and nothing is written', async () => {
    await ownerHistory();
    mockRows.clear();
    mockSecrets.set('integrity.versions.v1', 'not json');
    mockPersists = false;
    const s = await restart();
    expect(s.getSiteAuthStore().tampered()).toBe(true);
    expect(s.getSiteAuthStore().get()).toBe(STRICT_SITE_AUTH);
    expect(s.getLimitsStore().tampered()).toBe(true);
    await s.flushIntegrityVersions();
    expect(mockSecrets.get('integrity.versions.v1')).toBe('not json');
    expect(mockRows.size).toBe(0);
  });
});

/**
 * Audit A2-L54, the mark (round 5): with no mark, a start that found neither the versions nor a numbered row numbered
 * afresh and wrote empty versions, so the versions and every signed row could be removed with the key kept, the app
 * started once, and the old rows put back: each was then believed, with no band. Now the key moves, with the mark, to
 * integrity.v2 once the versions are in the Keychain, and a start that finds the mark without readable versions takes
 * every signed setting as changed, whatever rows there are (none included).
 */
describe('the mark that the saves are numbered', () => {
  it('the key is kept with the mark once the saves are numbered, and integrity.v1 is gone', async () => {
    await ownerHistory();
    expect(mockSecrets.get('integrity.v2')).toMatch(MARKED);
    expect(mockSecrets.has('integrity.v1')).toBe(false);
  });

  it('the versions and every signed row removed with the key kept, one start, then the old rows put back: nothing is believed', async () => {
    const old = await ownerHistory();
    mockSecrets.delete('integrity.versions.v1');
    mockRows.clear();
    // The start in between: every signed setting is a change, not the default of a new phone.
    const between = await restart();
    expectAllChanged(between);
    for (const v of Object.values(versions()!)) expect(v).toBeGreaterThanOrEqual(2 ** 20);
    putBack(old);
    const s = await restart();
    expectAllChanged(s);
    expect(s.getContactsStore().held().map((c) => c.id)).toEqual(['c1']);
    expect(s.getContactsStore().held().some((c) => c.trusted)).toBe(false);
    expectAllChanged(await restart());
  });

  it('without the mark (the key as a build from before kept it), a numbered row and no versions: every signed setting is a change, and the key is marked', async () => {
    const old = await ownerHistory();
    const hex = unmark();
    putBack(old);
    mockSecrets.delete('integrity.versions.v1');
    expectAllChanged(await restart());
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
    expect(mockSecrets.has('integrity.v1')).toBe(false);
  });

  // A database that could not be opened is an empty one in memory (appDriver), so no row is numbered: the mark alone
  // says the versions were there.
  it('without the database (it could not be opened), the mark and no versions: every signed setting is a change, and nothing is written', async () => {
    await ownerHistory();
    const marked = mockSecrets.get('integrity.v2');
    mockRows.clear();
    mockSecrets.delete('integrity.versions.v1');
    mockPersists = false;
    const s = await restart();
    expect(s.getSiteAuthStore().tampered()).toBe(true);
    expect(s.getSiteAuthStore().get()).toBe(STRICT_SITE_AUTH);
    expect(s.getLimitsStore().tampered()).toBe(true);
    expect(s.getContactsStore().tampered()).toBe(true);
    await s.flushIntegrityVersions();
    expect(versions()).toBeNull();
    expect(mockSecrets.get('integrity.v2')).toBe(marked);
    expect(mockRows.size).toBe(0);
  });
});

/**
 * Review of A2-L54: a list's entries pass at the version the Keychain keeps and the one after (createListStore), so
 * the version put there when the versions are gone stands far above the row, by an amount drawn at random at each such
 * start: no entry signed by an earlier save of the list passes, in a row whose own check fails as in one that carries
 * the entry checks of the save after it, nor one saved after an earlier such start (but by a chance of about (2 + S) in
 * 2^31 per kept save at each such start, S being the saves of the list since that start: each raises the versions at
 * which entries pass by one). A whole row put back intact is another path: 'a row ahead of the Keychain' below.
 */
describe('the entries of a list, the versions removed', () => {
  /** Mother added 認証なしOK (save 1), Father added (save 2), then Mother removed (save 3). Returns the rows of saves 1 and 2. */
  async function bookHistory(): Promise<string[]> {
    const s = await restart();
    // Another numbered row, as every wallet has one (accounts.v1).
    s.getSiteAuthStore().update(() => 'always');
    const book = s.getContactsStore();
    book.update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
    const rows = [mockRows.get('contacts.v1')!];
    book.update((l) => addContact(l, { id: 'c2', address: DAD, name: '父', now: 2 }));
    rows.push(mockRows.get('contacts.v1')!);
    book.update((l) => l.filter((c) => c.id !== 'c1'));
    await s.flushIntegrityVersions();
    return rows;
  }

  function expectMotherHeld(s: Stores) {
    const book = s.getContactsStore();
    expect(book.tampered()).toBe(true);
    expect(book.get().some((c) => c.id === 'c1' || c.trusted)).toBe(false);
    expect(book.held().map((c) => c.id)).toContain('c1');
    expect(book.held().some((c) => c.trusted)).toBe(false);
  }

  it.each([1, 2])('save %i put back with its own check broken: the removed contact is held, at this start and the next', async (save) => {
    const rows = await bookHistory();
    const row = JSON.parse(rows[save - 1]) as { mac: string };
    mockRows.set('contacts.v1', JSON.stringify({ ...row, mac: `${row.mac.slice(0, -1)}${row.mac.endsWith('0') ? '1' : '0'}` }));
    mockSecrets.delete('integrity.versions.v1');
    expectMotherHeld(await restart());
    expectMotherHeld(await restart());
  });

  it('save 1 put back with the entry checks of save 2: the removed contact is held', async () => {
    const [first, second] = (await bookHistory()).map((r) => JSON.parse(r) as { im: string[] });
    mockRows.set('contacts.v1', JSON.stringify({ ...first, im: second.im }));
    mockSecrets.delete('integrity.versions.v1');
    expectMotherHeld(await restart());
  });

  it('once the owner has dealt with what is held, the book is believed again at the next start', async () => {
    const rows = await bookHistory();
    mockRows.set('contacts.v1', rows[1]);
    mockSecrets.delete('integrity.versions.v1');
    const s = await restart();
    for (const c of s.getContactsStore().held()) s.getContactsStore().dropHeld(c.id);
    await s.flushIntegrityVersions();
    const again = await restart();
    expect(again.getContactsStore().tampered()).toBe(false);
    expect(again.getContactsStore().get()).toEqual([]);
  });

  // Review of A2-L54 (round 3): with 2^20 alone, a book without a row stood at exactly 2^20 after each such start, so its
  // first save after one (2^20 + 1) passed again at a second one. Each such start now adds a random amount as well.
  it('the first save after a start without the versions, put back with its own check broken at a second one: the removed contact is held', async () => {
    const s = await restart();
    s.getSiteAuthStore().update(() => 'always');
    await s.flushIntegrityVersions();
    expect(mockRows.has('contacts.v1')).toBe(false);
    mockSecrets.delete('integrity.versions.v1');
    const first = await restart();
    first.getContactsStore().update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
    const row = JSON.parse(mockRows.get('contacts.v1')!) as { mac: string };
    first.getContactsStore().update((l) => l.filter((c) => c.id !== 'c1'));
    await first.flushIntegrityVersions();
    mockRows.set('contacts.v1', JSON.stringify({ ...row, mac: `${row.mac.slice(0, -1)}${row.mac.endsWith('0') ? '1' : '0'}` }));
    mockSecrets.delete('integrity.versions.v1');
    expectMotherHeld(await restart());
    expectMotherHeld(await restart());
  });
});

/**
 * Review of A2-L54 (round 3): how far above its row a label is put when the versions are gone: 2^20 and a whole number
 * below 2^31 drawn from the OS random source (core/crypto/random) once at each such start. A start with the versions
 * there draws nothing.
 */
describe('the jump at a start without the versions', () => {
  const os = (globalThis as unknown as { crypto: { getRandomValues<T extends ArrayBufferView>(a: T): T } }).crypto;
  /** The OS random source made to give `byte` everywhere, counting what it is asked for. */
  const fill = (byte: number) =>
    jest.spyOn(os, 'getRandomValues').mockImplementation(<T extends ArrayBufferView>(a: T): T => {
      new Uint8Array(a.buffer, a.byteOffset, a.byteLength).fill(byte);
      return a;
    });
  afterEach(() => jest.restoreAllMocks());

  /** A wallet with a numbered siteAuth.v1 and no contacts row; then the versions are removed. Returns the row's n. */
  async function siteAuthOnly(): Promise<number> {
    const s = await restart();
    s.getSiteAuthStore().update(() => 'always');
    await s.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    return (JSON.parse(mockRows.get('siteAuth.v1')!) as { n: number }).n;
  }

  it('is not the same at two such starts in a row: a list without a row is not put where it was', async () => {
    const n = await siteAuthOnly();
    await (await restart()).flushIntegrityVersions();
    const first = versions()!;
    mockSecrets.delete('integrity.versions.v1');
    await (await restart()).flushIntegrityVersions();
    const second = versions()!;
    expect(second['contacts.v1']).not.toBe(first['contacts.v1']);
    for (const v of [first, second]) {
      expect(v['contacts.v1']).toBeGreaterThanOrEqual(2 ** 20);
      expect(v['contacts.v1']).toBeLessThan(2 ** 20 + 2 ** 31);
      // One draw for the start: every label is put the same distance above its row.
      expect(v['siteAuth.v1'] - n).toBe(v['contacts.v1']);
      expect(v['limits.v1']).toBe(v['contacts.v1']);
    }
  });

  it('comes from the OS random source, four bytes once for the start, and stays far below 2^53', async () => {
    const n = await siteAuthOnly();
    const source = fill(0xff);
    const s = await restart();
    expect(source).toHaveBeenCalledTimes(1);
    expect(source.mock.calls[0][0].byteLength).toBe(4);
    await s.flushIntegrityVersions();
    expect(versions()!['contacts.v1']).toBe(2 ** 20 + 2 ** 31 - 1);
    expect(versions()!['siteAuth.v1']).toBe(n + 2 ** 20 + 2 ** 31 - 1);
    expect(Object.values(versions()!).every((v) => v < 2 ** 33)).toBe(true);
    expect(s.getSiteAuthStore().tampered()).toBe(true);
    s.getSiteAuthStore().update(() => 'large');
    expect((JSON.parse(mockRows.get('siteAuth.v1')!) as { n: number }).n).toBe(n + 2 ** 20 + 2 ** 31);
  });

  it('is 2^20 at the least', async () => {
    await siteAuthOnly();
    fill(0);
    await (await restart()).flushIntegrityVersions();
    expect(versions()!['contacts.v1']).toBe(2 ** 20);
  });

  it('is not drawn at a start with the versions there: nothing moves and nothing is flagged', async () => {
    await ownerHistory();
    const before = versions();
    const source = fill(0xff);
    const s = await restart();
    expectNoneChanged(s);
    await s.flushIntegrityVersions();
    expect(versions()).toEqual(before);
    expect(source).not.toHaveBeenCalled();
  });
});

/**
 * Review of A2-L54 (round 4): a row above the version the Keychain keeps is believed only up to 2^10 above it, far more
 * than the database runs ahead when the app stops between the two writes. Before, any row above was believed: a whole
 * row signed after a start without the versions, kept intact, and put back after a later such start had put its label
 * lower (its row removed, failing its check, or in the format from before versions, each counting as 0, or an older
 * intact row signed before the first such start, whose version is small) was believed whenever that start drew less
 * than the first, about half the time, with no band. Now the label's version has to come within 2^10 below the kept
 * row, by the second draw or by the owner's saves of that label after it (each raises it by one): about (2^10 + S) in
 * 2^31 per kept save at each such start, S being those saves.
 */
describe('a row ahead of the Keychain', () => {
  const os = (globalThis as unknown as { crypto: { getRandomValues<T extends ArrayBufferView>(a: T): T } }).crypto;
  /** The next start without the versions draws `r`: the four bytes it asks the OS source for. */
  const draws = (r: number) =>
    jest.spyOn(os, 'getRandomValues').mockImplementationOnce(<T extends ArrayBufferView>(a: T): T => {
      new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set([r >>> 24, (r >>> 16) & 0xff, (r >>> 8) & 0xff, r & 0xff]);
      return a;
    });
  afterEach(() => jest.restoreAllMocks());

  /** How the second start without the versions finds the label's row. */
  type Lower = 'removed' | 'broken' | 'old';
  function lower(label: string, how: Lower, value: unknown) {
    if (how === 'removed') return void mockRows.delete(label);
    if (how === 'broken') {
      const row = JSON.parse(mockRows.get(label)!) as { mac: string };
      return void mockRows.set(label, JSON.stringify({ ...row, mac: `${row.mac.slice(0, -1)}${row.mac.endsWith('0') ? '1' : '0'}` }));
    }
    // Signed the way builds from before versions signed: no `n`.
    const key = hexToBytes(keyHex());
    mockRows.set(label, JSON.stringify({ v: value, mac: bytesToHex(hmac(sha256, key, utf8ToBytes(`${label}\n${JSON.stringify(value)}`))) }));
  }

  /**
   * Review 1's probe, with the two draws given. A wallet with another numbered row; a start without the versions draws
   * r1; Mother is added 認証なしOK and that whole row is kept; she is removed. A second such start draws r2, the book's
   * row `how`. Then the kept row is put back. Returns how far its version stands above the Keychain's.
   */
  async function keptBook(r1: number, r2: number, how: Lower): Promise<number> {
    const s = await restart();
    s.getSiteAuthStore().update(() => 'always');
    await s.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    draws(r1);
    const first = await restart();
    first.getContactsStore().update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
    const kept = mockRows.get('contacts.v1')!;
    first.getContactsStore().update((l) => l.filter((c) => c.id !== 'c1'));
    await first.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    lower('contacts.v1', how, []);
    draws(r2);
    await (await restart()).flushIntegrityVersions();
    mockRows.set('contacts.v1', kept);
    return (JSON.parse(kept) as { n: number }).n - versions()!['contacts.v1'];
  }

  /** The same with the setting for site requests: 'never' kept, then 'always'. */
  async function keptSiteAuth(r1: number, r2: number, how: Lower): Promise<number> {
    const s = await restart();
    s.getLimitsStore().update((l) => l);
    s.getSiteAuthStore().update(() => 'always');
    await s.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    draws(r1);
    const first = await restart();
    first.getSiteAuthStore().update(() => 'never');
    const kept = mockRows.get('siteAuth.v1')!;
    first.getSiteAuthStore().update(() => 'always');
    await first.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    lower('siteAuth.v1', how, 'always');
    draws(r2);
    await (await restart()).flushIntegrityVersions();
    mockRows.set('siteAuth.v1', kept);
    return (JSON.parse(kept) as { n: number }).n - versions()!['siteAuth.v1'];
  }

  /**
   * As keptBook, with two whole rows kept, one save apart: A, Mother added 認証なしOK; B, Father added, Mother still
   * 認証なしOK. Returns them; neither is put back.
   */
  async function keptBooks(r1: number, r2: number, how: Lower): Promise<[string, string]> {
    const s = await restart();
    s.getSiteAuthStore().update(() => 'always');
    await s.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    draws(r1);
    const first = await restart();
    const book = first.getContactsStore();
    book.update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
    const a = mockRows.get('contacts.v1')!;
    book.update((l) => addContact(l, { id: 'c2', address: DAD, name: '父', now: 2 }));
    const b = mockRows.get('contacts.v1')!;
    book.update((l) => l.filter((c) => c.id !== 'c1'));
    await first.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    lower('contacts.v1', how, []);
    draws(r2);
    await (await restart()).flushIntegrityVersions();
    return [a, b];
  }

  /** As keptSiteAuth, with two rows of 'never' kept, one save apart. Returns them; neither is put back. */
  async function keptSiteAuths(r1: number, r2: number, how: Lower): Promise<[string, string]> {
    const s = await restart();
    s.getLimitsStore().update((l) => l);
    s.getSiteAuthStore().update(() => 'always');
    await s.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    draws(r1);
    const first = await restart();
    first.getSiteAuthStore().update(() => 'never');
    const a = mockRows.get('siteAuth.v1')!;
    first.getSiteAuthStore().update(() => 'never');
    const b = mockRows.get('siteAuth.v1')!;
    first.getSiteAuthStore().update(() => 'always');
    await first.flushIntegrityVersions();
    mockSecrets.delete('integrity.versions.v1');
    lower('siteAuth.v1', how, 'always');
    draws(r2);
    await (await restart()).flushIntegrityVersions();
    return [a, b];
  }

  function motherHeld(s: Stores) {
    const book = s.getContactsStore();
    expect(book.tampered()).toBe(true);
    expect(book.get().some((c) => c.id === 'c1' || c.trusted)).toBe(false);
    expect(book.held().map((c) => c.id)).toEqual(['c1']);
    expect(book.held().some((c) => c.trusted)).toBe(false);
  }

  function neverHeld(s: Stores) {
    expect(s.getSiteAuthStore().tampered()).toBe(true);
    expect(s.getSiteAuthStore().get()).toBe(STRICT_SITE_AUTH);
  }

  const lowered = [
    ['removed', 'removed'],
    ['failing its check', 'broken'],
    ['in the format from before versions', 'old'],
  ] as const;

  describe('a whole row kept from after an earlier start without the versions', () => {
    it.each(lowered)('contacts, the row %s at the second such start: Mother is held, at this start and the next', async (_, how) => {
      expect(await keptBook(2 ** 31 - 1, 0, how)).toBe(2 ** 31);
      motherHeld(await restart());
      motherHeld(await restart());
    });

    it.each(lowered)("site requests, the row %s at the second such start: 'never' is not taken back, at this start and the next", async (_, how) => {
      expect(await keptSiteAuth(2 ** 31 - 1, 0, how)).toBe(2 ** 31 + 1);
      neverHeld(await restart());
      neverHeld(await restart());
    });

    it('2^10 + 1 above: held; 2^10 above: believed, the chance left (a second draw in a window of 2^10 + 1 of the 2^31)', async () => {
      expect(await keptBook(5000, 5000 + 1 - 1025, 'removed')).toBe(1025);
      motherHeld(await restart());
      mockRows.clear();
      mockSecrets.clear();
      expect(await keptBook(5000, 5000 + 1 - 1024, 'removed')).toBe(1024);
      const s = await restart();
      expect(s.getContactsStore().tampered()).toBe(false);
      expect(s.getContactsStore().get().find((c) => c.id === 'c1')?.trusted).toBe(true);
    });

    // The chance left grows with the saves of the label after the second such start: each raises its version, and the
    // versions at which a row is believed, by one (about (2^10 + S) in 2^31, S being those saves).
    it('2^10 + 5 above: held at once, and believed once the book has been saved five times since that start (the chance left moves up)', async () => {
      expect(await keptBook(5000, 5000 + 1 - 1024 - 5, 'removed')).toBe(1029);
      const kept = mockRows.get('contacts.v1')!;
      const s = await restart();
      motherHeld(s);
      s.getContactsStore().dropHeld('c1');
      for (let i = 0; i < 4; i++) s.getContactsStore().update((l) => l);
      await s.flushIntegrityVersions();
      mockRows.set('contacts.v1', kept);
      const later = await restart();
      expect(later.getContactsStore().tampered()).toBe(false);
      expect(later.getContactsStore().get().find((c) => c.id === 'c1')?.trusted).toBe(true);
    });

    // The second such start puts the label lower in a fourth way too (review of round 4): an older intact row, signed
    // before the first such start, in its place. The label then goes up from that row's version, which is small.
    it('contacts, an older intact row signed before the first such start in place at the second: Mother is held, at this start and the next', async () => {
      const s = await restart();
      s.getSiteAuthStore().update(() => 'always');
      s.getContactsStore().update((l) => l);
      const older = mockRows.get('contacts.v1')!;
      await s.flushIntegrityVersions();
      mockSecrets.delete('integrity.versions.v1');
      draws(2 ** 31 - 1);
      const first = await restart();
      first.getContactsStore().update((l) => addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
      const kept = mockRows.get('contacts.v1')!;
      first.getContactsStore().update((l) => l.filter((c) => c.id !== 'c1'));
      await first.flushIntegrityVersions();
      mockSecrets.delete('integrity.versions.v1');
      mockRows.set('contacts.v1', older);
      draws(0);
      await (await restart()).flushIntegrityVersions();
      expect(versions()!['contacts.v1']).toBe(1 + 2 ** 20);
      mockRows.set('contacts.v1', kept);
      expect(nOf('contacts.v1') - versions()!['contacts.v1']).toBe(2 ** 31);
      motherHeld(await restart());
      motherHeld(await restart());
    });

    it('once the owner has saved the book again, it is believed again', async () => {
      await keptBook(2 ** 31 - 1, 0, 'removed');
      const s = await restart();
      s.getContactsStore().dropHeld('c1');
      await s.flushIntegrityVersions();
      const again = await restart();
      expect(again.getContactsStore().tampered()).toBe(false);
      expect(again.getContactsStore().get()).toEqual([]);
    });
  });

  /**
   * The review of round 4 (A2-L54): a row held for standing more than 2^10 above still gave the next save its version.
   * The owner's first save after the band then moved the Keychain up to that row's version + 1, and a second row kept
   * from the same time, signed one save above the first, was believed with no band. The next save now follows the
   * Keychain's version, as after a row below.
   */
  describe('two whole rows kept from after an earlier start without the versions, put back one after the other', () => {
    /** B put back: none of its entries is believed, and Mother is not 認証なしOK. */
    function bothHeld(s: Stores) {
      const book = s.getContactsStore();
      expect(book.tampered()).toBe(true);
      expect(book.get()).toEqual([]);
      expect(book.held().map((c) => c.id).sort()).toEqual(['c1', 'c2']);
      expect(book.held().some((c) => c.trusted)).toBe(false);
    }

    /** How far each kept row stands above the version the Keychain keeps. */
    const above = (rows: string[], label: string) => rows.map((r) => (JSON.parse(r) as { n: number }).n - versions()![label]);

    it.each(lowered)('contacts, the row %s at the second such start: after the owner has dropped Mother, the second row is held too, at this start and the next', async (_, how) => {
      const [a, b] = await keptBooks(2 ** 31 - 1, 0, how);
      expect(above([a, b], 'contacts.v1')).toEqual([2 ** 31, 2 ** 31 + 1]);
      const k = versions()!['contacts.v1'];
      mockRows.set('contacts.v1', a);
      const owner = await restart();
      motherHeld(owner);
      owner.getContactsStore().dropHeld('c1');
      await owner.flushIntegrityVersions();
      const saved = nOf('contacts.v1');
      mockRows.set('contacts.v1', b);
      bothHeld(await restart());
      bothHeld(await restart());
      // The owner's save followed the version the Keychain keeps, not the held row's.
      expect(saved).toBe(k + 1);
      expect(versions()!['contacts.v1']).toBe(k + 1);
    });

    it.each(lowered)("site requests, the row %s at the second such start: after the owner has saved, the second 'never' is not taken back either, at this start and the next", async (_, how) => {
      const [a, b] = await keptSiteAuths(2 ** 31 - 1, 0, how);
      expect(above([a, b], 'siteAuth.v1')).toEqual([2 ** 31 + 1, 2 ** 31 + 2]);
      const k = versions()!['siteAuth.v1'];
      mockRows.set('siteAuth.v1', a);
      const owner = await restart();
      neverHeld(owner);
      owner.getSiteAuthStore().update(() => 'always');
      await owner.flushIntegrityVersions();
      const saved = nOf('siteAuth.v1');
      mockRows.set('siteAuth.v1', b);
      neverHeld(await restart());
      neverHeld(await restart());
      expect(saved).toBe(k + 1);
      expect(versions()!['siteAuth.v1']).toBe(k + 1);
    });
  });

  // The bound holds however the database got ahead. No path of the app's leaves it this far ahead: each save and each
  // start that finds the database ahead writes every version to the Keychain again.
  it('2^10 + 1 saves the Keychain did not take: a change (the limits at 0) until saved again', async () => {
    const s = await restart();
    s.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
    await s.flushIntegrityVersions();
    mockRefuse = true;
    for (let i = 2; i <= 2 ** 10 + 2; i++) s.getLimitsStore().update((l) => setLimit(l, TOKEN, BigInt(i)));
    await s.flushIntegrityVersions();
    mockRefuse = false;
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 1 });
    const again = await restart();
    expect(again.getLimitsStore().tampered()).toBe(true);
    expect(again.getLimitsStore().get()).toEqual(LOCKED_LIMITS);
    again.getLimitsStore().update((l) => setLimit(l, TOKEN, 5n));
    // As after a row below, the save follows the version the Keychain keeps.
    expect(nOf('limits.v1')).toBe(2);
    await again.flushIntegrityVersions();
    const later = await restart();
    expect(later.getLimitsStore().tampered()).toBe(false);
    expect(later.getLimitsStore().get()).toEqual(setLimit({}, TOKEN, 5n));
  });

  /**
   * §10 互換と注意: a Keychain that keeps not taking the writes (iOS while the phone is locked; on Android
   * expo-secure-store 58.0.3 takes a failed commit for done, so the app cannot tell).
   */
  describe('a Keychain that keeps not taking the writes', () => {
    it('2^10 + 1 saves not taken: a band until the label is saved, and that save is believed at the next starts, its write lost too', async () => {
      const s = await restart();
      s.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
      await s.flushIntegrityVersions();
      mockRefuse = true;
      for (let i = 2; i <= 2 ** 10 + 2; i++) s.getLimitsStore().update((l) => setLimit(l, TOKEN, BigInt(i)));
      await s.flushIntegrityVersions();
      const again = await restart();
      expect(again.getLimitsStore().tampered()).toBe(true);
      again.getLimitsStore().update((l) => setLimit(l, TOKEN, 5n));
      await again.flushIntegrityVersions();
      for (let i = 0; i < 2; i++) {
        const later = await restart();
        expect(later.getLimitsStore().tampered()).toBe(false);
        expect(later.getLimitsStore().get()).toEqual(setLimit({}, TOKEN, 5n));
      }
      expect(versions()).toEqual({ ...LATER, 'limits.v1': 1 });
    });

    it('no versions: the band comes back at each start, saved or not, until a write lands; then what is saved again is believed', async () => {
      const s = await restart();
      s.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
      s.getSiteAuthStore().update(() => 'always');
      await s.flushIntegrityVersions();
      mockSecrets.delete('integrity.versions.v1');
      mockRefuse = true;
      let again = await restart();
      for (let start = 0; start < 2; start++) {
        expect(again.getLimitsStore().tampered()).toBe(true);
        expect(again.getSiteAuthStore().tampered()).toBe(true);
        again.getLimitsStore().update((l) => setLimit(l, TOKEN, 5n));
        again.getSiteAuthStore().update(() => 'large');
        await again.flushIntegrityVersions();
        expect(versions()).toBeNull();
        again = await restart();
      }
      expect(again.getLimitsStore().tampered()).toBe(true);
      mockRefuse = false;
      again.getLimitsStore().update((l) => setLimit(l, TOKEN, 6n));
      await again.flushIntegrityVersions();
      const later = await restart();
      expect(later.getLimitsStore().tampered()).toBe(false);
      expect(later.getLimitsStore().get()).toEqual(setLimit({}, TOKEN, 6n));
      expect(later.getSiteAuthStore().tampered()).toBe(true);
    });
  });

  describe('what the app itself leaves is believed as before', () => {
    it('the app stopped between the two writes (the Keychain one save behind): believed, and the Keychain catches up', async () => {
      const s = await restart();
      s.getSiteAuthStore().update(() => 'never');
      await s.flushIntegrityVersions();
      mockRefuse = true;
      s.getSiteAuthStore().update(() => 'large');
      await s.flushIntegrityVersions();
      mockRefuse = false;
      expect(versions()).toEqual({ ...LATER, 'siteAuth.v1': 1 });
      const again = await restart();
      expect(again.getSiteAuthStore().tampered()).toBe(false);
      expect(again.getSiteAuthStore().get()).toBe('large');
      await again.flushIntegrityVersions();
      expect(versions()).toEqual({ ...LATER, 'siteAuth.v1': 2 });
    });

    it('the next save goes above a row believed ahead of the Keychain, not onto its version', async () => {
      const s = await restart();
      s.getSiteAuthStore().update(() => 'never');
      await s.flushIntegrityVersions();
      mockRefuse = true;
      s.getSiteAuthStore().update(() => 'large');
      s.getSiteAuthStore().update(() => 'always');
      await s.flushIntegrityVersions();
      mockRefuse = false;
      expect(versions()).toEqual({ ...LATER, 'siteAuth.v1': 1 });
      const again = await restart();
      expect(again.getSiteAuthStore().tampered()).toBe(false);
      again.getSiteAuthStore().update(() => 'large');
      expect(nOf('siteAuth.v1')).toBe(4);
      await again.flushIntegrityVersions();
      expect(versions()).toEqual({ ...LATER, 'siteAuth.v1': 4 });
      const later = await restart();
      expect(later.getSiteAuthStore().tampered()).toBe(false);
      expect(later.getSiteAuthStore().get()).toBe('large');
    });

    it('2^10 saves the Keychain did not take: believed, and the Keychain catches up', async () => {
      const s = await restart();
      s.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
      await s.flushIntegrityVersions();
      mockRefuse = true;
      for (let i = 2; i <= 2 ** 10 + 1; i++) s.getLimitsStore().update((l) => setLimit(l, TOKEN, BigInt(i)));
      await s.flushIntegrityVersions();
      mockRefuse = false;
      expect(versions()).toEqual({ ...LATER, 'limits.v1': 1 });
      const again = await restart();
      expect(again.getLimitsStore().tampered()).toBe(false);
      expect(again.getLimitsStore().get()).toEqual(setLimit({}, TOKEN, BigInt(2 ** 10 + 1)));
      await again.flushIntegrityVersions();
      expect(versions()).toEqual({ ...LATER, 'limits.v1': 2 ** 10 + 1 });
    });

    it('a label the Keychain has no version for (its first save never reached it): believed', async () => {
      const s = await restart();
      s.getLimitsStore().update((l) => setLimit(l, TOKEN, 1n));
      await s.flushIntegrityVersions();
      mockRefuse = true;
      s.getSiteAuthStore().update(() => 'large');
      await s.flushIntegrityVersions();
      mockRefuse = false;
      expect(versions()).toEqual({ ...LATER, 'limits.v1': 1 });
      const again = await restart();
      expect(again.getSiteAuthStore().tampered()).toBe(false);
      expect(again.getSiteAuthStore().get()).toBe('large');
    });

    it('after a start without the versions, the first save with the Keychain one behind: believed', async () => {
      const s = await restart();
      s.getSiteAuthStore().update(() => 'always');
      await s.flushIntegrityVersions();
      mockSecrets.delete('integrity.versions.v1');
      draws(2 ** 31 - 1);
      const first = await restart();
      await first.flushIntegrityVersions();
      mockRefuse = true;
      first.getSiteAuthStore().update(() => 'large');
      await first.flushIntegrityVersions();
      mockRefuse = false;
      const again = await restart();
      expect(again.getSiteAuthStore().tampered()).toBe(false);
      expect(again.getSiteAuthStore().get()).toBe('large');
    });

    it('more than 2^10 ordinary saves of one label, over several starts: nothing is flagged', async () => {
      let s = await restart();
      for (let start = 0; start < 3; start++) {
        for (let i = 0; i < 400; i++) s.getLimitsStore().update((l) => setLimit(l, TOKEN, BigInt(start * 400 + i)));
        await s.flushIntegrityVersions();
        s = await restart();
        expect(s.getLimitsStore().tampered()).toBe(false);
      }
      expect(s.getLimitsStore().get()).toEqual(setLimit({}, TOKEN, 1199n));
      expect(versions()).toEqual({ ...LATER, 'limits.v1': 1200 });
    });
  });
});

describe('what stays as it was', () => {
  it('older rows put back with the versions there: caught, as before', async () => {
    const old = await ownerHistory();
    putBack(old);
    expectAllChanged(await restart());
  });

  /** An install from before versions: the key in integrity.v1, the limits saved without `n`. Returns the key. */
  function savedBeforeVersions(): string {
    const hex = bytesToHex(new Uint8Array(32).fill(3));
    mockSecrets.set('integrity.v1', hex);
    const json = JSON.stringify({ [TOKEN]: '1000' });
    mockRows.set('limits.v1', JSON.stringify({ v: { [TOKEN]: '1000' }, mac: bytesToHex(hmac(sha256, hexToBytes(hex), utf8ToBytes(`limits.v1\n${json}`))) }));
    return hex;
  }

  it('the first start after the versions came in: the old format is numbered, not flagged, and the key moves to integrity.v2 with the mark', async () => {
    const hex = savedBeforeVersions();
    const before = mockRows.get('limits.v1')!;
    const s = await restart();
    expect(s.getLimitsStore().tampered()).toBe(false);
    expect(s.getLimitsStore().get()).toEqual({ [TOKEN]: '1000' });
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 1 });
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
    expect(mockSecrets.has('integrity.v1')).toBe(false);
    expectNoneChanged(await restart());
    // The old format put back is a change from then on.
    mockRows.set('limits.v1', before);
    expect((await restart()).getLimitsStore().tampered()).toBe(true);
  });

  it('an install from before the mark (the key in integrity.v1, the versions there): nothing is flagged, and the key moves to integrity.v2', async () => {
    await ownerHistory();
    const hex = unmark();
    const s = await restart();
    expectNoneChanged(s);
    expect(s.getSiteAuthStore().get()).toBe('always');
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
    expect(mockSecrets.has('integrity.v1')).toBe(false);
    expectNoneChanged(await restart());
  });

  it('a new phone started again before anything is saved: nothing is flagged', async () => {
    await restart();
    expect(versions()).toEqual(LATER);
    expect(mockSecrets.get('integrity.v2')).toMatch(MARKED);
    expectNoneChanged(await restart());
  });

  it('the app stopped after the versions were written and before the mark: nothing is flagged, and the next start marks the key', async () => {
    const hex = savedBeforeVersions();
    mockRefused.add('set integrity.v2');
    const first = await restart();
    expect(first.getLimitsStore().tampered()).toBe(false);
    expect(versions()).toEqual({ ...LATER, 'limits.v1': 1 });
    expect(mockSecrets.has('integrity.v2')).toBe(false);
    expect(mockSecrets.get('integrity.v1')).toBe(hex);
    mockRefused.clear();
    const again = await restart();
    expectNoneChanged(again);
    expect(again.getLimitsStore().get()).toEqual({ [TOKEN]: '1000' });
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
    expect(mockSecrets.has('integrity.v1')).toBe(false);
  });

  it('the mark written and the key without it not removed: nothing is flagged, and that copy goes at the next start', async () => {
    mockRefused.add('delete integrity.v1');
    const first = await restart();
    first.getSiteAuthStore().update(() => 'never');
    await first.flushIntegrityVersions();
    const hex = mockSecrets.get('integrity.v1')!;
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
    mockRefused.clear();
    const again = await restart();
    expectNoneChanged(again);
    expect(again.getSiteAuthStore().get()).toBe('never');
    expect(mockSecrets.has('integrity.v1')).toBe(false);
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
  });

  // The mark comes only once the versions read back. A first numbering whose versions never reach the Keychain leaves
  // numbered rows and no versions: the next start takes them as changed, as it did before the mark (§10 互換と注意).
  it('the versions not taken at the first numbering: the key is not marked, and the next start takes the numbered setting as changed, as before', async () => {
    const hex = savedBeforeVersions();
    mockRefuse = true;
    const first = await restart();
    expect(first.getLimitsStore().tampered()).toBe(false);
    expect(versions()).toBeNull();
    expect(mockSecrets.has('integrity.v2')).toBe(false);
    expect(mockSecrets.get('integrity.v1')).toBe(hex);
    mockRefuse = false;
    const again = await restart();
    expect(again.getLimitsStore().tampered()).toBe(true);
    expect(again.getLimitsStore().get()).toEqual(LOCKED_LIMITS);
    expect(mockSecrets.get('integrity.v2')).toBe(`${hex}:n`);
  });

  it('a start without the versions leaves the marked key as it is', async () => {
    const old = await ownerHistory();
    const marked = mockSecrets.get('integrity.v2');
    putBack(old);
    mockSecrets.delete('integrity.versions.v1');
    await (await restart()).flushIntegrityVersions();
    expect([...mockSecrets.keys()].sort()).toEqual(['integrity.v2', 'integrity.versions.v1']);
    expect(mockSecrets.get('integrity.v2')).toBe(marked);
  });

  // Why the marked key is a new item: a build from before reads only integrity.v1. Finding none, it makes a key of its
  // own there; it never writes over the one that signs the saves.
  it('a build from before, run after this one, makes a key of its own in integrity.v1: the marked key is left as it is, and nothing is flagged here', async () => {
    await ownerHistory();
    const marked = mockSecrets.get('integrity.v2');
    const own = bytesToHex(new Uint8Array(32).fill(9));
    mockSecrets.set('integrity.v1', own);
    const s = await restart();
    expectNoneChanged(s);
    expect(s.getSiteAuthStore().get()).toBe('always');
    expect(mockSecrets.get('integrity.v2')).toBe(marked);
    expect(mockSecrets.get('integrity.v1')).toBe(own);
  });

  it('a new install forgets the marked key and the versions: nothing is flagged after it, and a new key is marked', async () => {
    const first = await restart();
    first.getSiteAuthStore().update(() => 'never');
    await first.flushIntegrityVersions();
    const marked = mockSecrets.get('integrity.v2');
    expect(marked).toMatch(MARKED);
    mockRows.clear();
    await first.forgetIntegrity();
    expect([...mockSecrets.keys()]).toEqual([]);
    const again = await restart();
    expectNoneChanged(again);
    expect(mockSecrets.get('integrity.v2')).toMatch(MARKED);
    expect(mockSecrets.get('integrity.v2')).not.toBe(marked);
  });

  it('the versions and the key both removed: a new key, every saved row is a change', async () => {
    const old = await ownerHistory();
    putBack(old);
    mockSecrets.delete('integrity.versions.v1');
    mockSecrets.delete('integrity.v2');
    mockSecrets.delete('integrity.v1');
    expectAllChanged(await restart());
  });
});

/**
 * Audit A2-L54, round 6: the first start of a new install, where a removal of what the earlier install left fails (a
 * Keychain error). Before, the earlier install's mark left without versions took every signed setting of the brand-new
 * wallet as changed, at that start and the next; versions left took each label in them as changed; and a key left in
 * integrity.v1 went on signing, so the earlier install's rows put back passed. Now that start does not use what it
 * finds: it removes it again (best effort), takes a new key, numbers afresh, and writes the new key with the mark over
 * integrity.v2. Only that start: forgetIntegrity() says so, and reconcile is its only caller.
 */
describe('a new install whose removal of what the earlier install left fails', () => {
  /**
   * The first start of a new install as reconcile (WalletProvider) runs it: the database is new, the Keychain is the
   * earlier install's (as on iOS), and forgetIntegrity() comes before loadIntegrityKey() in the same modules. `refused`
   * ('delete <item>') fails inside forgetIntegrity(), and for the rest of that start too if `throughout`: the removal
   * tried again fails as well.
   */
  async function reinstall(refused: string | null, throughout = false): Promise<Stores> {
    delete cache.__ethpayIntegrityKey;
    delete cache.__ethpayIntegrityVersions;
    mockRows.clear();
    let s!: Stores;
    jest.isolateModules(() => {
      s = jest.requireActual('../protectedStores') as Stores;
    });
    if (refused) mockRefused.add(refused);
    await s.forgetIntegrity();
    if (!throughout) mockRefused.clear();
    await s.loadIntegrityKey();
    mockRefused.clear();
    return s;
  }

  /** A brand-new wallet: no signed setting is flagged, and each is its default. */
  function expectNew(s: Stores) {
    expectNoneChanged(s);
    expect(s.getExtensionsStore().tampered()).toBe(false);
    expect(s.getShopsStore().tampered()).toBe(false);
    expect(s.getKnownShopsStore().tampered()).toBe(false);
    expect(s.getLimitsStore().get()).toEqual(DEFAULT_LIMITS);
    expect(s.getSiteAuthStore().get()).toBe(DEFAULT_SITE_AUTH);
    expect(s.getContactsStore().get()).toEqual([]);
    expect(s.getContactsStore().held()).toEqual([]);
  }

  /** What the earlier install left in the Keychain, beyond the marked key and the versions; its key is returned. */
  const earlier: Record<string, () => string> = {
    'as it is': () => keyHex(),
    // Its removal failed when the mark was written.
    'with its key left in integrity.v1 beside the mark': () => {
      mockSecrets.set('integrity.v1', keyHex());
      return keyHex();
    },
    'from before the mark (its key in integrity.v1 only)': () => unmark(),
  };

  /** Whose removal fails, the earlier install, and the Keychain step refused. */
  const cases = [
    ["the mark's", 'as it is', 'delete integrity.v2'],
    ["the versions'", 'as it is', 'delete integrity.versions.v1'],
    ["integrity.v1's", 'with its key left in integrity.v1 beside the mark', 'delete integrity.v1'],
    ["integrity.v1's", 'from before the mark (its key in integrity.v1 only)', 'delete integrity.v1'],
  ] as const;

  describe.each([
    ['only inside forgetIntegrity', false],
    ['and again when that start tries it again', true],
  ])('the removal refused %s', (_, throughout) => {
    it.each(cases)('%s, the earlier install %s: nothing flagged at that start or the next, a new key in integrity.v2, earlier rows a change', async (_name, how, refused) => {
      const old = await ownerHistory();
      const oldKey = earlier[how]();
      const s = await reinstall(refused, throughout);
      expectNew(s);
      const newKey = keyHex();
      expect(mockSecrets.get('integrity.v2')).toBe(`${newKey}:n`);
      expect(newKey).not.toBe(oldKey);
      expect(versions()).toEqual(LATER);
      // The new wallet's first saves.
      s.getLimitsStore().update((l) => setLimit(l, TOKEN, 5n));
      s.getSiteAuthStore().update(() => 'always');
      s.getContactsStore().update((l) => addContact(l, { id: 'c2', address: DAD, name: '父', now: 2 }));
      await s.flushIntegrityVersions();
      const next = await restart();
      expectNoneChanged(next);
      expect(next.getLimitsStore().get()).toEqual(setLimit({}, TOKEN, 5n));
      expect(next.getSiteAuthStore().get()).toBe('always');
      expect(next.getContactsStore().get().map((c) => c.id)).toEqual(['c2']);
      expect(mockSecrets.get('integrity.v2')).toBe(`${newKey}:n`);
      expect(mockSecrets.has('integrity.v1')).toBe(false);
      // Signed with the earlier install's key, which is gone.
      putBack(old);
      expectAllChanged(await restart());
    });
  });

  it('nothing refused: the same, as before', async () => {
    const old = await ownerHistory();
    const oldKey = keyHex();
    const s = await reinstall(null);
    expectNew(s);
    expect(mockSecrets.get('integrity.v2')).toMatch(MARKED);
    expect(keyHex()).not.toBe(oldKey);
    expect([...mockSecrets.keys()].sort()).toEqual(['integrity.v2', 'integrity.versions.v1']);
    expectNoneChanged(await restart());
    putBack(old);
    expectAllChanged(await restart());
  });

  it('an ordinary start, with no forgetIntegrity, still fails closed when the mark is there and the versions are gone', async () => {
    await ownerHistory();
    const marked = mockSecrets.get('integrity.v2');
    mockSecrets.delete('integrity.versions.v1');
    expectAllChanged(await restart());
    expect(mockSecrets.get('integrity.v2')).toBe(marked);
  });

  it('only that start: at a later one, the mark there and the versions gone fail closed again', async () => {
    await ownerHistory();
    const s = await reinstall('delete integrity.v2', true);
    s.getSiteAuthStore().update(() => 'never');
    await s.flushIntegrityVersions();
    expectNoneChanged(await restart());
    mockSecrets.delete('integrity.versions.v1');
    const later = await restart();
    expect(later.getSiteAuthStore().tampered()).toBe(true);
    expect(later.getSiteAuthStore().get()).toBe(STRICT_SITE_AUTH);
    expect(later.getLimitsStore().tampered()).toBe(true);
    expect(later.getContactsStore().tampered()).toBe(true);
  });

  it('only once in that start: loading again in the same modules keeps the new mark', async () => {
    await ownerHistory();
    const s = await reinstall(null);
    const marked = mockSecrets.get('integrity.v2');
    await s.loadIntegrityKey();
    expect(mockSecrets.get('integrity.v2')).toBe(marked);
    expectNew(s);
    expectNoneChanged(await restart());
  });
  it('the mark refused inside forgetIntegrity and the versions not written at that start: its removal, tried again, keeps the next start clean (review of round 6)', async () => {
    await ownerHistory();
    mockRefuse = true;
    const s = await reinstall('delete integrity.v2');
    mockRefuse = false;
    expectNew(s);
    // The earlier mark went at the second try; the new key stays unmarked in integrity.v1 until its versions are written.
    expect(mockSecrets.has('integrity.v2')).toBe(false);
    expectNoneChanged(await restart());
  });
});
