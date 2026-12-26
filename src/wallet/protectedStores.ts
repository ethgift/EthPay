import { Platform } from 'react-native';

import { EMPTY, parseAccountsValue, type AccountsState } from '@/core/accounts/accounts';
import { formerWallets, type FormerWallet } from '@/core/accounts/former';
import { parseContacts, type Contact } from '@/core/contacts/contacts';
import { bytesToHex, hexToBytes } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { disableAll, parseExtensions, type Extension } from '@/core/extensions/store';
import { safeClockNow } from '@/core/guard/clock';
import { parseStamp, type Stamp } from '@/core/guard/stamp';
import { parseSends, type SendRecord } from '@/core/history/history';
import { sign, sortItems, valueMac, valueMacHolds, verify } from '@/core/integrity/signed';
import { ageOf, DEFAULT_LIMITS, LOCKED_LIMITS, parseLimits, WINDOW_MS, type Limits } from '@/core/limits/limits';
import { DEFAULT_SITE_AUTH, parseSiteAuth, STRICT_SITE_AUTH, type SiteAuth } from '@/core/provider/authPolicy';
import { parseKnownShops, strictKnownShops, type KnownShop } from '@/core/shop/contract/known';
import { parseShops, removeShop, strictShops, type ShopEntry } from '@/core/shop/shop';
import { isKeyMissing } from '@/core/vault/keyTrouble';
import { secureStorage } from '@/core/vault/secureStorage';
import { memoryStorage, VAULT_META } from '@/core/vault/storage';
import type { JsonStore } from '@/store/jsonStore';
import { decodeSetting, defaultSettings, getSettingsStore } from '@/store/settings';

import { appDriver, driverPersists } from './appDriver';
import { consume } from './authGate';

const secrets = Platform.OS === 'web' ? memoryStorage() : secureStorage;
/** The key until the saves are numbered (and the one builds from before A2-L54 read). */
const KEY_NAME = 'integrity.v1';
/**
 * The same key once the saves are numbered, with the mark that says so: `<64 hex>:n`. From then on the key is read
 * only from here and integrity.v1 is removed, so the mark cannot be taken away without the key (audit A2-L54). A
 * build from before reads integrity.v1, finds none and makes a key of its own, leaving this one as it is.
 */
const MARKED_NAME = 'integrity.v2';
const MARKED = /^([0-9a-f]{64}):n$/;
/** The last version written of each label, as one JSON object in the Keychain (audit L33). */
const VERSIONS_NAME = 'integrity.versions.v1';

/** Every label signed here. A first start that numbers them goes through all of them. */
export const SIGNED_LABELS = [
  'contacts.v1',
  'limits.v1',
  'siteAuth.v1',
  'extensions.v1',
  'shops.v1',
  'knownShops.v1',
  'accounts.v1',
  // The send history, the added networks and the auto-lock time (D134, audit A2-L43).
  'history.v1',
  'networks.v1',
  'lock.v1',
  // The owner's token list: a send's decimals and contract are read from it (audit A4-L30).
  'tokens.v1',
] as const;

/** Lists whose entries are signed one by one as well, so that after a change only the changed entries are held apart (audit L31). */
const ITEMIZED: ReadonlySet<string> = new Set(['contacts.v1', 'shops.v1', 'knownShops.v1']);

/** Labels kept as a plain JSON list before they were signed (D134): the send history and the added networks. */
const PLAIN_LISTS: ReadonlySet<string> = new Set(['history.v1', 'networks.v1']);

/** The plain JSON some labels were kept as before they were signed (accounts.v1, audit L31; D134; tokens.v1, A4-L30). */
function plainForm(label: string, raw: string | null): { value: unknown } | null {
  if (raw == null || (label !== 'accounts.v1' && label !== 'tokens.v1' && !PLAIN_LISTS.has(label))) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (PLAIN_LISTS.has(label)) return Array.isArray(v) ? { value: v } : null;
    if (label === 'tokens.v1') return v && typeof v === 'object' && !('mac' in v) && Array.isArray(v.custom) ? { value: v } : null;
    return v && typeof v === 'object' && !('mac' in v) && Array.isArray(v.wallets) && Array.isArray(v.accounts) ? { value: v } : null;
  } catch {
    return null;
  }
}

/**
 * Whether what was kept before it was signed is taken over. Not in an iPhone's release: none ever wrote it, and an iPhone
 * set up from a backup has the first start again, with rows that anyone who had the backup on a computer could have put
 * in (audit A4, C261). On Android the database is in no backup, and phones that hold a build from before the first
 * release have a list of tokens that was not signed yet: it goes on without a word.
 */
const beforeSigning = () => __DEV__ || Platform.OS === 'android';

/** That form is taken once, at the first start that signs it, and is a change from then on. */
function plainBefore(label: string, raw: string | null): { value: unknown } | null {
  return beforeSigning() ? plainForm(label, raw) : null;
}

/** The value as found in a row that failed its check, to be shown or held apart; null when it cannot be read. */
function foundValue(label: string, raw: string | null): unknown {
  const plain = plainForm(label, raw);
  if (plain) return plain.value;
  try {
    const s = JSON.parse(raw ?? 'null') as { v?: unknown } | null;
    return s && typeof s === 'object' ? (s.v ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * What the Keychain says of the versions. `migrated`: the saves are numbered, so the format from before versions
 * is no longer accepted. `unnumbered`: labels signed from this build on (LATER) whose numbering did not reach the
 * Keychain at this start: kept as before, not signed (numberLater). Null until loadIntegrityKey().
 */
type Versions = { known: Record<string, number>; migrated: boolean; unnumbered?: readonly string[] };

// Survives Fast Refresh re-running this module in development (the app
// loads it once at start; a hot reload would otherwise forget it).
const devCache = globalThis as { __ethpayIntegrityKey?: Uint8Array; __ethpayIntegrityVersions?: Versions };
let integrityKey: Uint8Array | null = __DEV__ ? (devCache.__ethpayIntegrityKey ?? null) : null;
let versions: Versions | null = __DEV__ ? (devCache.__ethpayIntegrityVersions ?? null) : null;

function remember(k: Uint8Array) {
  integrityKey = k;
  if (__DEV__) devCache.__ethpayIntegrityKey = k;
}

function rememberVersions(v: Versions | null) {
  versions = v;
  if (__DEV__) devCache.__ethpayIntegrityVersions = v ?? undefined;
}

/** The auto-lock time, from where it was kept before it was signed. */
const autoLockBefore = (): LockValue => ({ autoLockSeconds: beforeSigning() ? getSettingsStore().get('autoLockSeconds') : defaultSettings.autoLockSeconds });

/**
 * Labels signed from D134 on, with the value each starts from when it has no row: the send history, the added networks
 * and the auto-lock time (from the settings, where it was kept before). A start after an update from a build that
 * did not sign them finds versions without them.
 */
const LATER: Readonly<Record<string, () => unknown>> = {
  'history.v1': () => ({ sends: [] }),
  'networks.v1': () => [],
  'lock.v1': autoLockBefore,
  'tokens.v1': () => ({ custom: [], hidden: [], removed: [], looks: {} }),
};

/** Whether a LATER label is still kept as before at this start: its numbering did not reach the Keychain. */
function isUnnumbered(label: string): boolean {
  return !!versions?.unnumbered?.includes(label);
}

/** Then its saves are kept in the form from before, where the next start takes it. */
const keptPlain = (label: string) => beforeSigning() && isUnnumbered(label);

/** Null when it is not as the app writes it: then nothing is known of the versions, and nothing is believed (audit A2-L54). */
function parseVersions(raw: string): Record<string, number> | null {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    return Object.values(v).every((n) => Number.isSafeInteger(n) && (n as number) >= 1) ? (v as Record<string, number>) : null;
  } catch {
    return null;
  }
}

/**
 * The versions go to the Keychain after the database (a crash in between leaves the database ahead, which is
 * accepted up to AHEAD and caught up with), one write at a time, the latest only.
 */
let writing: Promise<void> | null = null;
let dirty = false;
function persistVersions(): void {
  dirty = true;
  if (writing) return;
  writing = (async () => {
    while (dirty) {
      dirty = false;
      // Forgotten meanwhile, by a save that was cut short (rememberVersions(null)): the Keychain keeps what it has. Written
      // empty, a row put back later was believed, as one never numbered (audit A4-J205).
      if (!versions) break;
      const snapshot = JSON.stringify(versions.known);
      await secrets.set(VERSIONS_NAME, snapshot).catch(() => {});
    }
    writing = null;
  })();
}

/** The saved list of wallets as it was found, whatever its signature says. */
const walletsFound = () => parseAccountsValue(foundValue('accounts.v1', appDriver().get('accounts.v1')));

/**
 * Whether the saved list of wallets names any, whatever its signature says. Asked before the key is loaded: where the
 * vault is not found, that key would be made anew, and its save is the first of the start (audit A4, C274).
 */
export function walletsListed(): boolean {
  return walletsFound().wallets.length > 0;
}

/**
 * The wallets the list names, for the owner to look at before it is erased (StartProblemScreen; audit A4-I166). Only read,
 * and without the key, as above. A list that cannot be read is none: it never stands in the way of starting over.
 */
export function walletsBefore(): FormerWallet[] {
  try {
    return formerWallets(walletsFound());
  } catch {
    return [];
  }
}

/** For tests: waits until the versions are in the Keychain. */
export async function flushIntegrityVersions(): Promise<void> {
  while (writing) await writing;
}

/**
 * Raises a label's version in the Keychain; never lowers it. Not while the database is not kept (it could not
 * be opened): what is written now is gone at the next start, and the database there would look out of date.
 */
function bumpVersion(label: string, n: number, settled = false): void {
  if (!versions || !driverPersists()) return;
  if ((versions.known[label] ?? 0) >= n) return;
  const known = { ...versions.known, [label]: n };
  if (settled) delete known[MOVED + label];
  rememberVersions({ ...versions, known });
  persistVersions();
}

/**
 * An iPhone set up from another one's backup (audit A4, C259): the database came with it, the Keychain did not. Its
 * signed rows fail their check, and nothing in them is believed, as always; but nobody edited them, and the screens say
 * so. Kept with the versions in the Keychain (`moved:<label>`), where someone who edits the database cannot put it,
 * until the owner has saved that label again (for a list: with nothing held apart any more). 1, or for a row that is
 * saved again unsaid (NOTHING_IN) a number made from that row (movedMark), until that is done (saveNothingIn).
 */
const MOVED = 'moved:';

/** Whether what failed its check under this label came from another iPhone, and was not edited. */
export function movedHere(label: (typeof SIGNED_LABELS)[number]): boolean {
  return versions?.known[MOVED + label] !== undefined;
}

/** True once, for Home, after a wallet is back on an iPhone that settings of another one came to. */
export function takeMovedNotice(): boolean {
  if (versions?.known[`${MOVED}home`] === undefined) return false;
  const known = { ...versions.known };
  delete known[`${MOVED}home`];
  rememberVersions({ ...versions, known });
  persistVersions();
  return true;
}

/** Saved again as it was, unsaid: as a new install has it, or already as strict as what a failed check gives. */
const NOTHING_IN: Readonly<Record<string, (v: unknown) => boolean>> = {
  'contacts.v1': (v) => Array.isArray(v) && v.length === 0,
  'shops.v1': (v) => Array.isArray(v) && v.length === 0,
  'networks.v1': (v) => Array.isArray(v) && v.length === 0,
  // What was hidden or taken off the list is kept as found in any case.
  'tokens.v1': (v) => Array.isArray((v as { custom?: unknown } | null)?.custom) && (v as { custom: unknown[] }).custom.length === 0,
  'limits.v1': (v) => !!v && typeof v === 'object' && Object.keys(v).length === 0,
  'siteAuth.v1': (v) => v === DEFAULT_SITE_AUTH || v === STRICT_SITE_AUTH,
  'history.v1': (v) => Array.isArray((v as { sends?: unknown } | null)?.sends) && (v as HistoryRow).sends.length === 0 && !(v as HistoryRow).changed,
  'lock.v1': (v) => [0, defaultSettings.autoLockSeconds].includes((v as LockValue | null)?.autoLockSeconds ?? -1),
};

/** The mark of a row that is saved again unsaid: of that very row, 48 bits of its HMAC as a number (as `was:`). Never 1. */
const movedMark = (key: Uint8Array, label: string, raw: string) => 2 + parseInt(valueMac(key, MOVED + label, raw).slice(0, 12), 16);

/**
 * At a start that finds no versions: the marks (MOVED) for the rows of another iPhone, or null when they are not. They
 * are when there is no vault either, a row is signed, and the key here vouches for none. That this start made the key
 * says nothing: a first try cut short left it here, and the next one took everything for rows whose key was lost, and
 * let the address book go (audit A4-J204). Not on Android, whose data is in no backup.
 */
async function fromOtherPhone(key: Uint8Array): Promise<Record<string, number> | null> {
  if (Platform.OS !== 'ios' || (await secrets.get(VAULT_META).catch(() => '')) !== null) return null;
  const d = appDriver();
  const rows = SIGNED_LABELS.flatMap((label) => {
    const raw = d.get(label);
    return raw === null ? [] : [{ label, raw }];
  });
  const signed = (raw: string) => {
    try {
      return typeof (JSON.parse(raw) as { mac?: unknown } | null)?.mac === 'string';
    } catch {
      return false;
    }
  };
  if (!rows.some(({ raw }) => signed(raw)) || rows.some(({ label, raw }) => verify(key, label, raw).ok)) return null;
  const marks: Record<string, number> = {};
  for (const { label, raw } of rows) {
    // In a development build, a row from before it was signed: taken over as ever.
    if (plainBefore(label, raw)) continue;
    const nothing = signed(raw) && NOTHING_IN[label]?.(foundValue(label, raw)) && !sortItems(key, label, raw, []).held.length;
    marks[MOVED + label] = nothing ? movedMark(key, label, raw) : 1;
    // The list of addresses goes by itself, and the vault gives it anew.
    if (!nothing && label !== 'accounts.v1') marks[`${MOVED}home`] = 1;
  }
  return marks;
}

/**
 * The marks go to the Keychain, and are read back, before any row is written: a start cut short after that, by a full
 * phone or the app stopped, finds them at the next one (audit A4-J204). Not kept, nothing was changed, and the start stops.
 */
async function keepMarks(marks: Record<string, number>): Promise<void> {
  const text = JSON.stringify(marks);
  await secrets.set(VERSIONS_NAME, text);
  if ((await secrets.get(VERSIONS_NAME)) !== text) throw new Error('Not kept.');
  rememberVersions({ known: marks, migrated: true });
}

/**
 * What came from another iPhone with nothing in it is saved anew, unsaid (NOTHING_IN), also by a start after the one that
 * marked it. Only the row that was marked: one put there since is not believed, and is not called the old iPhone's.
 */
async function saveNothingIn(key: Uint8Array): Promise<void> {
  const d = appDriver();
  const known = { ...versions!.known };
  const marked = SIGNED_LABELS.filter((label) => (known[MOVED + label] ?? 1) !== 1);
  if (!marked.length) return;
  try {
    for (const label of marked) {
      const raw = d.get(label);
      const c = verify(key, label, raw);
      if (raw !== null && movedMark(key, label, raw) === known[MOVED + label]) {
        d.set(label, sign(key, label, foundValue(label, raw), 1, { items: ITEMIZED.has(label) }));
        known[label] = 1;
      } else if (c.ok) known[label] = c.n ?? 1; // Written by a start that was stopped before it could say so.
      delete known[MOVED + label];
    }
  } catch (e) {
    rememberVersions(null);
    throw e;
  }
  rememberVersions({ ...versions!, known });
  persistVersions();
  await flushIntegrityVersions();
}

/** What each label holds on a phone where nothing was saved yet, for {@link startAnew}. The list of wallets is not here. */
const AT_FIRST: Readonly<Record<string, () => unknown>> = {
  ...LATER,
  'contacts.v1': () => [],
  'limits.v1': () => DEFAULT_LIMITS,
  'siteAuth.v1': () => DEFAULT_SITE_AUTH,
  'extensions.v1': () => [],
  'shops.v1': () => [],
  'knownShops.v1': () => [],
  'lock.v1': (): LockValue => ({ autoLockSeconds: defaultSettings.autoLockSeconds }),
};

/**
 * The owner pressed 「消してやり直す」 and there is no vault (audit A4-J182): what cannot be believed goes, before
 * anything is numbered or read. Left, it was all said to have been changed outside the app, over a wallet just put
 * back. A row that is believed stays, and so does one marked as another iPhone's (C259), with its mark, however often
 * this is asked for (A4-J204). Only the auto-lock time begins anew either way: it was the wallet's that is gone, and
 * there is no way to the settings before there is a wallet. Not while the other iPhone's list of addresses is still
 * here: its time was dealt with like the rest of what it had.
 *
 * A label that has a version is saved with the value of a new phone, one version up: taken away instead, an older copy
 * of its row, signed with the key that is still here, would pass. One without a version is as never saved.
 *
 * The list of wallets is left to the caller, who empties it last: until then a start that was cut short asks again.
 */
function startAnew(key: Uint8Array): void {
  const d = appDriver();
  const moving = versions?.known[`${MOVED}accounts.v1`] !== undefined;
  for (const [label, atFirst] of Object.entries(AT_FIRST)) {
    if (versions?.known[MOVED + label] !== undefined) continue;
    const raw = d.get(label);
    const believed = versions ? load(label).fresh : raw === null || verify(key, label, raw).ok;
    if (believed && (label !== 'lock.v1' || moving)) continue;
    const n = versions?.known[label];
    if (n === undefined) {
      if (raw !== null) d.delete(label);
      continue;
    }
    d.set(label, sign(key, label, atFirst(), n + 1, { items: ITEMIZED.has(label) }));
    bumpVersion(label, n + 1, true);
  }
  // Where the auto-lock time was kept before it was signed: not taken for the owner's by the numbering that follows.
  getSettingsStore().reset('autoLockSeconds');
}

/** One that could not write is done again by the next try, from what the Keychain has (as numberOrForget). */
async function startAnewOrForget(key: Uint8Array): Promise<void> {
  try {
    startAnew(key);
  } catch (e) {
    rememberVersions(null);
    throw e;
  }
  await flushIntegrityVersions();
}

/**
 * The first start after versions came in: every save in the old format is checked the old way, then saved again
 * as version 1, and the Keychain is told. One that fails its check is left as it is (it loads as changed). After
 * this the old format is changed too.
 */
function migrate(key: Uint8Array): Record<string, number> {
  const d = appDriver();
  const known: Record<string, number> = {};
  for (const label of SIGNED_LABELS) {
    const raw = d.get(label);
    const c = verify(key, label, raw);
    const plain = c.ok ? null : plainBefore(label, raw);
    const items = ITEMIZED.has(label);
    if (plain) {
      d.set(label, sign(key, label, plain.value, 1, { items }));
      known[label] = 1;
      continue;
    }
    if (!c.ok) continue;
    if (c.n === null) d.set(label, sign(key, label, c.value, 1, { items }));
    known[label] = c.n ?? 1;
  }
  return known;
}

/**
 * What a label was signed from when its version was written (numberLater), kept with the versions (`was:<label>`) until
 * its row is written too: 48 bits of the HMAC of the row as found and of the value signed for it, as a number.
 */
const WAS = 'was:';
const printOf = (key: Uint8Array, label: string, raw: string | null, value: unknown) => 1 + parseInt(valueMac(key, WAS + label, [raw, value]).slice(0, 12), 16);

/**
 * Numbers the LATER labels the versions do not have yet, Keychain first: their versions are written and read back
 * before any of their rows is signed. Signed first, a Keychain write that failed (and none after it that held) left
 * the next start without their versions, which then took a plain list put in by someone else as the one from before
 * signing, and settings edited by someone else as the auto-lock time to sign (review of D134). Once read back, a plain
 * list and a missing row are signed at version 1 at once, in the same turn; a row that fails its check is left (it
 * loads as changed). If the Keychain fails, nothing is signed: these labels are kept as before (createProtectedStore),
 * and this is tried again at the next start.
 *
 * A start that ends between the two writes (the phone full, or the app stopped) is made good at the next one: the row
 * that start saw, and no other, is signed then (WAS; audit A4-J45). Before, every token added by hand was said to
 * have been changed outside the app.
 */
async function numberLater(key: Uint8Array): Promise<void> {
  const d = appDriver();
  const known = { ...versions!.known };
  const rows: [string, string][] = [];
  const fresh = Object.keys(LATER).filter((label) => known[label] === undefined);
  const halfway = Object.keys(LATER).filter((label) => known[label] !== undefined && known[WAS + label] !== undefined);
  for (const label of [...fresh, ...halfway]) {
    const raw = d.get(label);
    const c = verify(key, label, raw);
    if (c.ok && c.n !== null) {
      known[label] = Math.max(known[label] ?? 1, c.n);
      delete known[WAS + label];
      continue;
    }
    known[label] ??= 1;
    const plain = c.ok ? { value: c.value } : (plainBefore(label, raw) ?? (c.reason === 'missing' ? { value: LATER[label]() } : null));
    const print = plain && printOf(key, label, raw, plain.value);
    if (!plain || (known[WAS + label] ?? print) !== print) {
      delete known[WAS + label];
      continue;
    }
    known[WAS + label] = print!;
    rows.push([label, sign(key, label, plain.value, known[label])]);
  }
  if (!fresh.length && !halfway.length) return;
  let unnumbered: readonly string[] | undefined;
  if (fresh.length) {
    try {
      await secrets.set(VERSIONS_NAME, JSON.stringify(known));
      const back = parseVersions((await secrets.get(VERSIONS_NAME)) ?? '');
      if (!back || fresh.some((label) => back[label] !== known[label])) throw new Error('Not kept.');
    } catch {
      unnumbered = fresh;
      for (const label of fresh) delete known[label];
    }
  }
  for (const [label, row] of rows) if (!unnumbered?.includes(label)) d.set(label, row);
  // Written: what they were signed from is asked for no more.
  for (const label of Object.keys(LATER)) delete known[WAS + label];
  rememberVersions({ ...versions!, known, unnumbered });
  persistVersions();
}

/** One that could not write its rows is done again by the next try at this start, from what the Keychain has (J45). */
async function numberOrForget(key: Uint8Array): Promise<void> {
  try {
    await numberLater(key);
  } catch (e) {
    rememberVersions(null);
    throw e;
  }
}

/**
 * The key is kept with the mark that the saves are numbered (MARKED_NAME), and the copy without it goes. Only once
 * the versions read back from the Keychain: a start that finds the mark without them fails closed (audit A2-L54). What
 * fails here is tried again at the next start.
 */
async function markNumbered(key: Uint8Array): Promise<void> {
  try {
    const back = await secrets.get(VERSIONS_NAME);
    if (back === null || !parseVersions(back)) return;
    await secrets.set(MARKED_NAME, `${bytesToHex(key)}:n`);
    await secrets.delete(KEY_NAME);
  } catch {
    // Not marked yet, or the copy without the mark is still there (see loadIntegrityKey).
  }
}

/** Whether a signed row with a version is there: only saves made after the first numbering have one (audit A2-L54). */
function numbered(key: Uint8Array): boolean {
  const d = appDriver();
  return SIGNED_LABELS.some((label) => {
    const c = verify(key, label, d.get(label));
    return c.ok && c.n !== null;
  });
}

/**
 * How far above its row each label's version is put at the least when the versions are gone or unreadable (aboveAll).
 * Not one above: a list's entries pass at the version the Keychain keeps and the one after (createListStore), so
 * entries signed by an earlier save of the list could pass, in a row whose own check fails or in one given the entry
 * checks of the save after it. No list is saved this many times (review of A2-L54). A whole row put back intact is
 * another path: one signed after an earlier such start can stand above where a later one puts its label, and load()
 * believes a row above the Keychain's version, as the database ahead, up to AHEAD. So such a row passes by a chance of
 * about (2^10 + S) in 2^31 per kept save at each such start, S being the saves of that label since (see aboveAll).
 */
const ABOVE = 2 ** 20;

/** The random part of that jump is below this. Versions stay far below 2^53: one such start adds less than 2^31 + 2^20. */
const UNFORESEEN = 2 ** 31;

/**
 * A whole number below UNFORESEEN from the OS random source (core/crypto/random), drawn once at each start that puts
 * versions in place of lost ones. With ABOVE alone, a list without a row was put at exactly 2^20 at each such start, so
 * its first save after one (2^20 + 1) passed again at the next one, put back with its own check broken: a contact
 * removed since came back with 「認証なしOK」 (review of A2-L54). Now no one can tell from the saves where the next
 * such start puts it.
 */
function unforeseen(): number {
  return randomBytes(4).reduce((a, b) => a * 256 + b, 0) % UNFORESEEN;
}

/**
 * A version far above every row there is, for each label, by an amount drawn at random at each such start: each signed
 * setting is a change until it is saved again (fail closed), and every entry of a list is held apart, at this start and
 * the ones after (audit A2-L54). A row that is missing, fails its check, or is in the format from before versions
 * counts as 0. Each later save of a label raises its version by one, and the versions at which its rows pass with it.
 * What is left to chance, for each save made before this start and kept, at each such start, S being the saves of
 * that label since:
 * - an entry of a list, put back in a row that is not believed (its own check fails, or it is an older save), passes
 *   if the label's version, as drawn or as raised since, comes to the version the entry was signed under or the one
 *   below it: about (2 + S) in 2^31, about 1 in 1.07e9 while S is small;
 * - a whole row signed after an earlier such start and kept intact stands above where this start puts its label when
 *   the label's row here is missing, fails its check or is old, or is an older intact row signed before that earlier
 *   start (its version is small). load() believes it only up to AHEAD above, so it passes if the label's version, as
 *   drawn or as raised since, comes within AHEAD below it: about (2^10 + S) in 2^31, about 1 in 2.1 million while S is
 *   small, where it was about half without that bound (review of A2-L54, round 4). One draw serves every label and a
 *   row's version is in plain text, so the saves after this start tell whether and when a kept row would pass; the
 *   chance of holding one stays as above.
 */
function aboveAll(key: Uint8Array): Record<string, number> {
  const d = appDriver();
  const jump = ABOVE + unforeseen();
  return Object.fromEntries(
    SIGNED_LABELS.map((label) => {
      const c = verify(key, label, d.get(label));
      return [label, (c.ok && c.n !== null ? c.n : 0) + jump];
    }),
  );
}

/** Whether loadIntegrityKey() has run: the signed stores can be opened. */
/**
 * The HMAC of a value kept in a store that is not signed, under the integrity key (audit L30). Null before the key
 * is loaded: what has none is never taken back.
 */
export function macOf(label: string, value: unknown): string | null {
  return integrityKey ? valueMac(integrityKey, label, value) : null;
}

/** Whether `mac` is the HMAC `macOf` made of this value. False before the key is loaded. */
export function macHolds(label: string, value: unknown, mac: unknown): boolean {
  return !!integrityKey && valueMacHolds(integrityKey, label, value, mac);
}

export function integrityLoaded(): boolean {
  return !!integrityKey && !!versions;
}

/**
 * Set by forgetIntegrity() and used by the loadIntegrityKey() after it, at the same start: a key, a mark or versions
 * still in the Keychain then are what the earlier install left because a removal failed, and are not this install's
 * (audit A2-L54, round 6). Kept in memory only, so it lives for that start alone. The app's only caller of
 * forgetIntegrity() is reconcile (WalletProvider.tsx), at the first start of a new install, after it has erased the
 * vault and the other keys: taking a new key then opens nothing that reconcile has not already erased.
 */
let forgotten = false;

/**
 * Reads one item. One whose key the phone lost for good counts as none (audit A4-M9), as before the native module threw
 * for it: the signed settings then load as changed. The vault is asked first at start (reconcile), and if its key is
 * gone too the app stops there. A read that failed otherwise throws: a key that could not be read is not a missing one.
 *
 * On Android 11 a Keystore that has stopped says "no such key" too. The vault's record is under the same key and was
 * read a moment ago: only while that one still opens is this item lost, and it is asked for once more (audit A4, J20).
 */
async function read(name: string): Promise<string | null> {
  try {
    return await secrets.get(name);
  } catch (e) {
    if (!isKeyMissing(e)) throw e;
  }
  if ((await secrets.get(VAULT_META)) === null) return null;
  return secrets.get(name).catch((e: unknown) => {
    if (isKeyMissing(e)) return null;
    throw e;
  });
}

/**
 * Loads (or makes) the Keychain/Keystore key that signs the address book and limits, and the versions. Called once at
 * start, and again only when that failed (audit A4-M9): it throws when something could not be read. `anew`: the owner
 * starts over, and no vault is there (startAnew); true from WalletProvider's startOver only.
 */
export async function loadIntegrityKey(anew = false): Promise<void> {
  const left = forgotten;
  forgotten = false;
  try {
    await loadKeyAndVersions(left, anew);
  } catch (e) {
    forgotten = left;
    throw e;
  }
}

/** The rows, at a start whose versions are in the Keychain. `marked`: the key has the mark that they are numbered. */
async function goOn(key: Uint8Array, anew: boolean, marked: boolean): Promise<void> {
  await saveNothingIn(key);
  if (anew) await startAnewOrForget(key);
  await numberOrForget(key);
  // Numbered by a build from before the mark, or the mark was not written: it is now.
  if (!marked) await markNumbered(key);
}

async function loadKeyAndVersions(left: boolean, anew: boolean): Promise<void> {
  // A new install whose removals failed (forgetIntegrity at this start): what the earlier install left is removed again
  // (best effort) and not used. A new key, numbered afresh, which markNumbered writes over integrity.v2. Else a mark left
  // without versions took every signed setting of the new wallet as changed, versions left took each label in them as
  // changed, and a key left in integrity.v1 went on signing, so the earlier install's rows put back passed. Used once.
  const foundMark = await read(MARKED_NAME);
  if (left && foundMark !== null) await secrets.delete(MARKED_NAME).catch(() => {});
  const marked = left ? null : MARKED.exec(foundMark ?? '');
  if (!integrityKey) {
    if (marked) {
      remember(hexToBytes(marked[1]));
      // The same key left without the mark (its removal failed when the mark was written) goes now: else the mark could
      // be taken away and the key kept. A key of its own that a build from before made there is left to that build.
      if ((await secrets.get(KEY_NAME).catch(() => null)) === marked[1]) await secrets.delete(KEY_NAME).catch(() => {});
    } else {
      const raw = await read(KEY_NAME);
      if (left && raw !== null) await secrets.delete(KEY_NAME).catch(() => {});
      if (!left && raw && /^[0-9a-f]{64}$/.test(raw)) {
        remember(hexToBytes(raw));
      } else {
        const k = randomBytes(32);
        await secrets.set(KEY_NAME, bytesToHex(k));
        remember(k);
      }
    }
  }
  if (versions) return;
  const key = integrityKey!;
  const foundVersions = await read(VERSIONS_NAME);
  if (left && foundVersions !== null) await secrets.delete(VERSIONS_NAME).catch(() => {});
  const raw = left ? null : foundVersions;
  const known = raw === null ? null : parseVersions(raw);
  if (known) {
    rememberVersions({ known, migrated: true });
    if (driverPersists()) await goOn(key, anew, !!marked);
    return;
  }
  // Versions that cannot be read, or none where the saves are numbered (the key has the mark, or a saved row has a
  // version): they were broken or removed, and this is not the first start after the update. Nothing is numbered
  // afresh, and nothing saved is believed until it is saved again (audit A2-L54).
  if (marked || raw !== null || numbered(key)) {
    rememberVersions({ known: aboveAll(key), migrated: true });
    if (driverPersists()) {
      persistVersions();
      if (anew) await startAnewOrForget(key);
      await flushIntegrityVersions();
      if (!marked) await markNumbered(key);
    }
    return;
  }
  // Without the database nothing can be numbered; the old format is still accepted, and nothing is written.
  if (!driverPersists()) {
    rememberVersions({ known: {}, migrated: false });
    return;
  }
  // A changed iPhone keeps what the old one had, to be looked through by the owner (C259), when it starts over too: an
  // address book is not lost with every new phone. Once the marks are kept, it is like any start that finds versions.
  const marks = left || foundMark !== null ? null : await fromOtherPhone(key);
  if (marks) {
    await keepMarks(marks);
    return goOn(key, anew, false);
  }
  if (anew) await startAnewOrForget(key);
  rememberVersions({ known: migrate(key), migrated: true });
  persistVersions();
  await flushIntegrityVersions();
  await numberOrForget(key);
  await markNumbered(key);
}

/**
 * A new install (the database is new, the Keychain may be an earlier install's, as on iOS): that install's key and
 * versions go, and so does any signed row, which a new database should not have. A copy of the earlier install's
 * rows put back later then fails its check, instead of passing as never numbered. Called before loadIntegrityKey(),
 * at the same start; in the app, only by reconcile (WalletProvider.tsx). What a failed removal leaves is not used at
 * that start either (see `forgotten`).
 */
export async function forgetIntegrity(): Promise<void> {
  const d = appDriver();
  for (const label of SIGNED_LABELS) d.delete(label);
  integrityKey = null;
  if (__DEV__) delete devCache.__ethpayIntegrityKey;
  rememberVersions(null);
  forgotten = true;
  await secrets.delete(VERSIONS_NAME).catch(() => {});
  // The marked key too: else the new install would find the mark without versions and take everything as changed.
  await secrets.delete(MARKED_NAME).catch(() => {});
  await secrets.delete(KEY_NAME).catch(() => {});
}

export type ProtectedStore<T> = JsonStore<T> & {
  /** The saved value failed its check: someone edited it outside the app, put an older copy back, or removed it. */
  tampered(): boolean;
};

type Rules<T> = {
  parse: (v: unknown) => T;
  /** Nothing saved yet. */
  fallback: T;
  /**
   * What a value that failed its check becomes. `found`: the value as found in the row (null if unreadable or missing).
   * `moved`: it came from another iPhone (movedHere): no less doubted, only said in other words.
   */
  onTamper: (found: unknown, moved: boolean) => T;
  /**
   * The value kept elsewhere before the label was signed (lock.v1 from the settings, D134), for a label neither saved
   * nor numbered: numberLater signs it at the first start whose numbering reaches the Keychain; until then it is read
   * from there. Like plainBefore, signed this once only.
   */
  first?: () => T;
  /**
   * How a save is kept while the label is unnumbered (a LATER label whose numbering did not reach the Keychain at this
   * start): in the form from before it was signed, which the next start numbers. Not signed: a signed row whose label
   * the Keychain does not know could be taken out for a plain one that would pass (review of D134).
   */
  keepPlain?: (v: T) => void;
  /**
   * What is written for `next`, given the believed value as it was found at this start: with the entries in it that this
   * version cannot read (`parse` left them out), as they were, for a version that can (audit A4, C310).
   */
  withUnread?: (next: T, found: unknown) => unknown;
};

/**
 * For a list whose entries are signed one by one (ITEMIZED). After a failed check, the entries that still pass
 * their own are kept as they are, and the others are held apart, signed with the list, until the owner has looked
 * at each one (audit L31). Saving the list again never takes them back in.
 */
type ListRules<T, H> = {
  parse: (v: unknown) => T;
  /** What the record held apart, when the record passed its check. `found`: every entry in it. */
  parseHeld: (h: unknown[], found: unknown[]) => H[];
  /** From a list that failed its check: its entries in order (`ok`: passed its own check), and what it held apart. */
  split: (entries: { item: unknown; ok: boolean }[], held: unknown[]) => { value: T; held: H[] };
  /**
   * Whether this version cannot read this entry, which passed its check (a rule made stricter since it was saved, say).
   * It is kept in the saved list as it is, after the others, for a version that can (audit A4, C310). `value`: those read.
   */
  unread?: (item: unknown, value: T) => boolean;
};

export type HeldStore<T, H> = ProtectedStore<T> & {
  /** What was held apart after the list was changed outside the app (see ListRules). */
  held(): H[];
  /** Changes the list and what is held apart together, in one save. */
  updateWithHeld(fn: (s: { value: T; held: H[] }) => { value: T; held: H[] }): void;
};

type Loaded = {
  key: Uint8Array;
  raw: string | null;
  check: ReturnType<typeof verify>;
  /** Believed: the check passed and the version is not older than the Keychain's, nor more than AHEAD above it. */
  fresh: boolean;
  /** The plain JSON from before the label was signed, taken this once. */
  plain: { value: unknown } | null;
  known: number | undefined;
  /** The version the next save follows. */
  n: number;
};

/**
 * How far a row's version may stand above the one the Keychain keeps and still be believed. The database is ahead
 * only when the Keychain missed the latest versions: the app stopped between the two writes, or the Keychain refused
 * a write the database took (on iOS these items cannot be written while the phone is locked). Every save and every
 * start that finds the database ahead writes all the versions again, so that is a few saves at the most. A row
 * further above is one signed after an earlier start without the versions and put back after a later such start put
 * its label lower (review of A2-L54): it is a change, like a row below, and the next save follows the Keychain's
 * version, not the row's. Following the row's, the owner's first save after the band let a second row kept from the
 * same time, a little above the first, be believed with no band (A2-L54, the review of round 4).
 */
const AHEAD = 2 ** 10;

/**
 * Reads one signed value. It is believed only if its HMAC holds and its version is not below the one the Keychain
 * keeps, nor more than AHEAD above it; a label that was saved before and is now missing is changed too (audit L33).
 */
function load(label: string): Loaded {
  if (!integrityKey || !versions) throw new Error('Integrity key not loaded.');
  const key = integrityKey;
  const raw = appDriver().get(label);
  const check = verify(key, label, raw);
  const known = versions.known[label];
  // Plain JSON from before the label was signed: only while it has never been numbered. Signed now.
  const plain = !check.ok && known === undefined ? plainBefore(label, raw) : null;
  let fresh: boolean;
  if (plain) fresh = true;
  else if (!check.ok) fresh = check.reason === 'missing' && known === undefined;
  // The format from before versions: only until the saves are numbered.
  else if (check.n === null) fresh = !versions.migrated && known === undefined;
  else fresh = known === undefined || (check.n >= known && check.n - known <= AHEAD);
  // The database ahead of the Keychain, by AHEAD at the most: the app stopped between the two writes. Caught up.
  if (fresh && check.ok && check.n !== null) bumpVersion(label, check.n);
  // The next save is above the Keychain's version and a believed row's; a row not believed (below, failing, or more
  // than AHEAD above) does not move it.
  const n = Math.max(fresh && check.ok && check.n !== null ? check.n : 0, known ?? 0);
  return { key, raw, check, fresh, plain, known, n };
}

function createProtectedStore<T>(label: string, rules: Rules<T>): ProtectedStore<T> {
  const l = load(label);
  const { key } = l;
  const driver = appDriver();
  let n = l.n;
  const first = l.fresh && !l.plain && !l.check.ok && l.known === undefined ? rules.first : undefined;
  let value = !l.fresh
    ? rules.onTamper(foundValue(label, l.raw), movedHere(label as (typeof SIGNED_LABELS)[number]))
    : l.plain
      ? rules.parse(l.plain.value)
      : l.check.ok
        ? rules.parse(l.check.value)
        : first
          ? first()
          : rules.fallback;
  let tampered = !l.fresh;
  const found: unknown = !l.fresh ? null : l.plain ? l.plain.value : l.check.ok ? l.check.value : null;
  const listeners = new Set<() => void>();
  const save = (next: T) => {
    if (keptPlain(label)) return rules.keepPlain?.(next);
    n += 1;
    driver.set(label, sign(key, label, rules.withUnread?.(next, found) ?? next, n));
    bumpVersion(label, n, true);
  };
  if ((l.plain || first) && driverPersists() && !isUnnumbered(label)) save(value);
  return {
    get: () => value,
    tampered: () => tampered,
    update(fn) {
      const next = fn(value);
      save(next);
      value = next;
      tampered = false;
      listeners.forEach((f) => f());
      return value;
    },
    subscribe(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}

function createListStore<T extends unknown[], H>(label: string, rules: ListRules<T, H>): HeldStore<T, H> {
  const l = load(label);
  const { key } = l;
  const driver = appDriver();
  let n = l.n;
  let value: T;
  let held: H[];
  let believed: unknown[];
  if (l.fresh) {
    const found: unknown = l.plain ? l.plain.value : l.check.ok ? l.check.value : [];
    believed = Array.isArray(found) ? found : [];
    value = rules.parse(found);
    held = l.check.ok ? rules.parseHeld(l.check.held, believed) : [];
  } else {
    // Entries signed under the version the Keychain keeps (or the one after, if the app stopped between writes).
    const sorted = sortItems(key, label, l.raw, l.known === undefined ? [] : [l.known, l.known + 1]);
    ({ value, held } = rules.split(sorted.entries, sorted.held));
    believed = sorted.entries.filter((e) => e.ok).map((e) => e.item);
  }
  const unread = believed.filter((x) => rules.unread?.(x, value) === true);
  let changed = !l.fresh;
  const listeners = new Set<() => void>();
  // Written first, then taken: what could not be written is not shown as if it were (audit A4 C258).
  const save = (next: { value: T; held: H[] }) => {
    n += 1;
    driver.set(label, sign(key, label, unread.length ? [...next.value, ...unread] : next.value, n, { held: next.held, items: true }));
    bumpVersion(label, n, next.held.length === 0);
    ({ value, held } = next);
  };
  // A list saved before its entries were signed one by one gets them now.
  let lacksItems = false;
  try {
    lacksItems = l.fresh && value.length > 0 && !Array.isArray((JSON.parse(l.raw ?? 'null') as { im?: unknown } | null)?.im);
  } catch {
    lacksItems = false;
  }
  if (driverPersists() && (l.plain || lacksItems)) save({ value, held });
  const tell = () => listeners.forEach((f) => f());
  return {
    get: () => value,
    held: () => held,
    tampered: () => changed || held.length > 0,
    update(fn) {
      save({ value: fn(value), held });
      changed = false;
      tell();
      return value;
    },
    updateWithHeld(fn) {
      save(fn({ value, held }));
      changed = false;
      tell();
    },
    subscribe(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}

export type ContactsStore = HeldStore<Contact[], Contact> & {
  /** 「正しい」: a held entry goes back into the book, without 「認証なしOK」. Needs authorize(…, 'contact.release'). */
  release(id: string): void;
  /** 「消す」: a held entry is dropped. Asks nothing: it only makes the book smaller. */
  dropHeld(id: string): void;
};

/** Each entry as its own: the first with an id or an address wins. */
function oneEach(list: Contact[], taken: Contact[] = []): Contact[] {
  const out: Contact[] = [];
  for (const c of list) {
    const a = c.address.toLowerCase();
    if ([...taken, ...out].some((o) => o.id === c.id || o.address.toLowerCase() === a)) continue;
    out.push(c);
  }
  return out;
}

let contacts: ContactsStore | null = null;
/**
 * Address book. If it was changed outside the app (audit L31), the people whose own entry still passes its check
 * stay as they are, 「認証なしOK」 too; anyone else (edited, added, or copied in from an older save) is held apart:
 * not offered as a recipient, not named, never 「認証なしOK」, until the owner has looked at the whole address and
 * said it is right (with the PIN) or removed it. Saving the book again does not take them back in.
 */
export function getContactsStore(): ContactsStore {
  if (!contacts) {
    const parseHeld = (h: unknown[]) => parseContacts(h).map((c) => ({ ...c, trusted: false }));
    const base = createListStore<Contact[], Contact>('contacts.v1', {
      parse: (v) => oneEach(parseContacts(v)),
      unread: (x) => parseContacts([x]).length === 0,
      parseHeld,
      split(entries, held) {
        const value = oneEach(parseContacts(entries.filter((e) => e.ok).map((e) => e.item)));
        return { value, held: oneEach(parseHeld([...entries.filter((e) => !e.ok).map((e) => e.item), ...held]), value) };
      },
    });
    contacts = {
      ...base,
      release(id) {
        consume('contact.release');
        base.updateWithHeld(({ value, held }) => {
          const c = held.find((x) => x.id === id);
          if (!c) return { value, held };
          const rest = held.filter((x) => x.id !== id);
          return { value: [...value, ...oneEach([{ ...c, trusted: false }], value)], held: rest };
        });
      },
      dropHeld(id) {
        base.updateWithHeld(({ value, held }) => ({ value, held: held.filter((x) => x.id !== id) }));
      },
    };
  }
  return contacts;
}

let limits: ProtectedStore<Limits> | null = null;
/** 送金認証の設定. If tampered, every token's amount goes back to 0, so every send is confirmed (fail closed). */
export function getLimitsStore(): ProtectedStore<Limits> {
  if (!limits) {
    limits = createProtectedStore<Limits>('limits.v1', { parse: parseLimits, fallback: DEFAULT_LIMITS, onTamper: () => LOCKED_LIMITS });
  }
  return limits;
}

let siteAuth: ProtectedStore<SiteAuth> | null = null;
/**
 * When requests from sites also need Face ID or the PIN (Settings). Signed like the limits, so it
 * cannot be relaxed by editing the saved value: if tampered, it goes back to asking every time.
 */
export function getSiteAuthStore(): ProtectedStore<SiteAuth> {
  if (!siteAuth) {
    siteAuth = createProtectedStore<SiteAuth>('siteAuth.v1', { parse: parseSiteAuth, fallback: DEFAULT_SITE_AUTH, onTamper: () => STRICT_SITE_AUTH });
  }
  return siteAuth;
}

let extensions: ProtectedStore<Extension[]> | null = null;
/**
 * The owner's extensions (AI拡張). A recipe decides what a transaction will be, so the list is
 * signed like the address book: if tampered, the extensions are still listed but every one is
 * stopped. They can then only be removed (fail closed).
 */
export function getExtensionsStore(): ProtectedStore<Extension[]> {
  if (!extensions) {
    extensions = createProtectedStore<Extension[]>('extensions.v1', {
      parse: parseExtensions,
      fallback: [],
      onTamper: (found) => disableAll(parseExtensions(found)),
    });
  }
  return extensions;
}

export type ShopsStore = HeldStore<ShopEntry[], string> & {
  /** The owner looked at a held shop's settings and they are right. Needs authorize(…, 'shop.release'). */
  release(id: string): void;
  /** The shop goes, and with it that it was held: no notice is left of one that is gone (audit A4-J223). */
  remove(id: string): void;
};

let shops: ShopsStore | null = null;
/**
 * お店のレジ (docs/SHOP.md): the owner's shops. A shop decides what is asked of customers and what
 * is handed out to them, so the list is signed and each shop in it too. If it was changed outside the app, a shop
 * whose own check fails keeps its menus but hands nothing out and stays locked, and is held (by id) until the owner
 * has looked at its settings and said so with the PIN; saving the list for another reason does not release it.
 * While any shop is held, no contract shop is used (shopState).
 */
export function getShopsStore(): ShopsStore {
  if (!shops) {
    const base = createListStore<ShopEntry[], string>('shops.v1', {
      parse: parseShops,
      unread: (x, value) => !value.some((e) => e.id === (x as { id?: unknown } | null)?.id),
      // (Not one that was removed while held, before `remove` was there.)
      parseHeld: (h, found) => h.filter((x): x is string => typeof x === 'string' && found.some((e) => (e as { id?: unknown } | null)?.id === x)),
      split(entries, held) {
        const all = parseShops(entries.map((e) => e.item));
        // The first entry with an id is the one parseShops kept.
        const okOf = (id: string) => entries.find((e) => (e.item as { id?: unknown } | null)?.id === id)?.ok === true;
        const bad = new Set([...all.filter((e) => !okOf(e.id)).map((e) => e.id), ...held.filter((x): x is string => typeof x === 'string')]);
        const value = all.map((e) => (bad.has(e.id) ? strictShops([e])[0] : e));
        return { value, held: value.filter((e) => bad.has(e.id)).map((e) => e.id) };
      },
    });
    shops = {
      ...base,
      release(id) {
        consume('shop.release');
        base.updateWithHeld(({ value, held }) => ({ value, held: held.filter((x) => x !== id) }));
      },
      remove(id) {
        base.updateWithHeld(({ value, held }) => ({ value: removeShop(value, id), held: held.filter((x) => x !== id) }));
      },
    };
  }
  return shops;
}

let knownShops: ProtectedStore<KnownShop[]> | null = null;
/**
 * The contract shops this wallet has paid, and the ones it hides (docs/SHOP_CONTRACT.md). The list
 * decides whether a shop is shown as known, so it is signed, each entry too: if it was changed outside the app,
 * nothing in an entry that fails its own check is believed about past payments (that shop is new again), while
 * what was hidden stays hidden (fail closed). Nothing needs the owner's look, so nothing is held.
 */
export function getKnownShopsStore(): ProtectedStore<KnownShop[]> {
  if (!knownShops) {
    knownShops = createListStore<KnownShop[], never>('knownShops.v1', {
      parse: parseKnownShops,
      parseHeld: () => [],
      split(entries, held) {
        const all = parseKnownShops([...entries.map((e) => e.item), ...held]);
        const okOf = (k: KnownShop) =>
          entries.find((e) => {
            const x = e.item as { chainId?: unknown; address?: unknown } | null;
            return x?.chainId === k.chainId && typeof x.address === 'string' && x.address.toLowerCase() === k.address.toLowerCase();
          })?.ok === true;
        return { value: all.flatMap((k) => (okOf(k) ? [k] : strictKnownShops([k]))), held: [] };
      },
    });
  }
  return knownShops;
}

let accounts: ProtectedStore<AccountsState> | null = null;
/**
 * Own wallets and addresses (audit L31). Signed like the rest: if it fails its check, the list is shown as found,
 * and no address in it is used until the wallet has derived it again from the vault at unlock (WalletProvider).
 * That check is made at every unlock in any case: it also stops an address that a stolen signing key could sign.
 */
export function getSignedAccountsStore(): ProtectedStore<AccountsState> {
  if (!accounts) {
    // Changed outside the app, it says nothing about what to erase (audit A4, C304).
    const onTamper = (found: unknown) => ({ ...parseAccountsValue(found), erase: undefined });
    accounts = createProtectedStore<AccountsState>('accounts.v1', { parse: parseAccountsValue, fallback: EMPTY, onTamper });
  }
  return accounts;
}

/** The send history as signed (D134): the sends, and when it was found changed outside the app. */
type HistoryRow = { sends: SendRecord[]; changed?: { at: number; stamp?: Stamp }; told?: boolean };

function parseHistoryRow(v: unknown): HistoryRow {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const c = o.changed as { at?: unknown; stamp?: unknown } | undefined;
  const at = c && typeof c.at === 'number' && Number.isFinite(c.at) ? c.at : null;
  const stamp = at === null ? null : parseStamp(c?.stamp);
  return {
    sends: parseSends(Array.isArray(v) ? v : o.sends),
    ...(at === null ? null : { changed: stamp ? { at, stamp } : { at } }),
    ...(o.told === true ? { told: true } : null),
  };
}

export type HistoryStore = JsonStore<SendRecord[]> & {
  /**
   * Whether the history was found changed outside the app less than 24 hours before `now` (on the clock nobody can
   * set, as the sends are): then every send and every site's transaction asks (D134). Optional, as stand-ins in tests
   * have none.
   */
  changedWithin?(now: Stamp): boolean;
  /** True once after the history was found changed, for the one notice on Home; it is not given again. */
  takeNotice?(): boolean;
};

/**
 * The send history, signed (D134, audit A2-L43). Found changed outside the app (edited, an older copy put back, or
 * removed), its sends are kept for showing and still counted, each marked `doubt` (not taken as an address sent to),
 * and the moment is saved with them at once: for 24 hours from then every send asks. Written only with the key in
 * memory, at the moment of the send, also while the app is in the background; on iOS the version may fail to reach
 * the Keychain while the phone is locked, which load() takes as the database ahead (AHEAD), not as a change.
 */
export function openSignedHistoryStore(): HistoryStore {
  const base = createProtectedStore<HistoryRow>('history.v1', {
    parse: parseHistoryRow,
    fallback: { sends: [] },
    // Numbered at the first start (numberLater), even with nothing sent: else a plain list put in later would pass as
    // the one from before signing (review of D134). This is the value until then.
    first: () => ({ sends: [] }),
    keepPlain: (v) => appDriver().set('history.v1', JSON.stringify(v.sends)),
    onTamper: (found, moved) => {
      const s = safeClockNow();
      return {
        sends: parseHistoryRow(found).sends.map((x) => ({ ...x, doubt: true as const })),
        changed: s ? { at: s.wall, stamp: s } : { at: Date.now() },
        // Home says it with the other settings that came along (takeMovedNotice).
        ...(moved ? { told: true } : null),
      };
    },
  });
  // Saved at once, so that the 24 hours hold at the next start too.
  if (base.tampered()) base.update((v) => v);
  return {
    get: () => base.get().sends,
    update(fn) {
      return base.update((v) => ({ ...v, sends: fn(v.sends) })).sends;
    },
    subscribe: base.subscribe,
    changedWithin(now) {
      const c = base.get().changed;
      return !!c && ageOf(c, now) < WINDOW_MS;
    },
    takeNotice() {
      const v = base.get();
      if (!v.changed || v.told) return false;
      try {
        base.update((x) => ({ ...x, told: true }));
      } catch {
        // The phone is full: said again the next time.
      }
      return true;
    },
  };
}

/**
 * An added network as kept (D134): `blocked` once the list was found changed outside the app ('moved': it came from
 * another iPhone, whose key is not here; C259). `rpc` only in a row
 * from before the endpoints went to the Keychain (auth-gates-rpc.md §7), until it is moved at that start, and in the
 * list kept in memory without a database.
 */
export type KeptNetwork = { chainId: number; name: string; rpc?: string; symbol: string; explorer: null; blocked?: true | 'moved' };

/** The added networks as signed; `foundChanged`: the list was found changed outside the app at this start (`moved`: another iPhone's). */
export type SignedNetworkStore = ProtectedStore<KeptNetwork[]> & { foundChanged: boolean; moved: boolean };

/**
 * The added networks, signed (D134, audit A2-L43). Found changed outside the app, every network in the list is kept
 * but blocked, and saved so at once: not registered (nothing reads, signs or sends on it), listed with a red notice,
 * and only to be removed (with the PIN). `parse` takes the rows the app writes only (networkState). A row removed or
 * put in from elsewhere leaves no network to block: networkState blocks one for each endpoint the Keychain has
 * (audit A3-L4).
 */
export function openSignedNetworkStore(parse: (v: unknown) => KeptNetwork[]): SignedNetworkStore {
  const store = createProtectedStore<KeptNetwork[]>('networks.v1', {
    parse,
    fallback: [],
    // Numbered at the first start, even with none added (see the history's).
    first: () => [],
    keepPlain: (v) => appDriver().set('networks.v1', JSON.stringify(v)),
    // Blocked, and an endpoint found in it is not kept: it was not the owner's.
    onTamper: (found, moved) => parse(found).map(({ rpc: _rpc, ...n }) => ({ ...n, blocked: moved ? ('moved' as const) : (true as const) })),
  });
  const moved = movedHere('networks.v1');
  const foundChanged = store.tampered();
  if (foundChanged) store.update((v) => v);
  return { ...store, foundChanged, moved };
}

/**
 * The owner's token list, signed (audit A4-L30): with 8 decimals written for USDC's 6, 「10 USDC」 was a send of 1,000 on
 * every screen. Found changed outside the app, `doubt` marks what it changes the meaning of, and that is saved at once,
 * so that it holds at the next start too.
 */
export function openSignedTokenStore<T>(parse: (v: unknown) => T, doubt: (v: T, moved: boolean) => T, withUnread: (next: T, found: unknown) => T): ProtectedStore<T> {
  const store = createProtectedStore<T>('tokens.v1', {
    parse,
    fallback: parse(null),
    // Numbered at the first start, even with none added (see the history's).
    first: () => parse(null),
    keepPlain: (v) => appDriver().set('tokens.v1', JSON.stringify(v)),
    withUnread,
    onTamper: (found, moved) => doubt(parse(found), moved),
  });
  if (store.tampered()) store.update((v) => v);
  return store;
}

export type LockValue = { autoLockSeconds: number };

function parseLock(v: unknown): LockValue {
  const n = (v as { autoLockSeconds?: unknown } | null)?.autoLockSeconds;
  return { autoLockSeconds: decodeSetting('autoLockSeconds', typeof n === 'number' ? JSON.stringify(n) : null) };
}

let lockStore: ProtectedStore<LockValue> | null = null;
/**
 * The auto-lock time (D134, audit A2-L43, L32), signed. Taken from the settings at the first start that signs it. Found
 * changed outside the app, it is 「すぐ」 (0) until the owner chooses again, and the settings say so once.
 */
export function getLockStore(): ProtectedStore<LockValue> {
  if (!lockStore) {
    lockStore = createProtectedStore<LockValue>('lock.v1', {
      parse: parseLock,
      fallback: { autoLockSeconds: defaultSettings.autoLockSeconds },
      first: autoLockBefore,
      // Not numbered yet: kept in the settings, as before.
      keepPlain: (v) => getSettingsStore().set('autoLockSeconds', v.autoLockSeconds),
      onTamper: () => ({ autoLockSeconds: 0 }),
    });
    // Saved signed by now (or found so): the copy in the settings goes, so that JS rolled back by an update cannot read
    // a value somebody edited there (review of D134). Not read again in any case. Kept while not numbered.
    if (driverPersists() && !isUnnumbered('lock.v1')) getSettingsStore().reset('autoLockSeconds');
  }
  return lockStore;
}
