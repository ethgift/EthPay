import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * Tamper check for settings that guard money (address book, big-send
 * limits; docs/PLAN.md データの形): the JSON is stored with an HMAC whose key
 * lives in the Keychain/Keystore, so editing the app database by hand is
 * noticed. It does not hide the data.
 *
 * Each save carries its version `n`, one more than the save before, inside the HMAC. The last version written is
 * also kept in the Keychain (wallet/protectedStores), so an older copy of the database, genuine but out of date,
 * is noticed too (audit L33).
 */
export type Signed = {
  v: unknown;
  /** The label's version. Absent in what was saved before versions existed. */
  n?: number;
  mac: string;
  /** Entries held apart after a failed check (quarantine), signed with the rest; absent when there are none. */
  h?: unknown[];
  /** One HMAC per entry of a list `v`, so that the entries of a changed list that are still the app's own can be told. */
  im?: string[];
};

const hexMac = (key: Uint8Array, text: string) => bytesToHex(hmac(sha256, key, utf8ToBytes(text)));

// JSON.stringify never writes a raw newline, so the parts cannot run into one another.
function recordMac(key: Uint8Array, label: string, n: number | null, v: unknown, h: unknown[] | undefined): string {
  const body = JSON.stringify(v) + (h ? `\n${JSON.stringify(h)}` : '');
  return hexMac(key, n === null ? `${label}\n${body}` : `${label}\n${n}\n${body}`);
}

/** The HMAC of one entry of a list saved as version `n`. */
export function itemMac(key: Uint8Array, label: string, n: number, item: unknown): string {
  return hexMac(key, `item\n${label}\n${n}\n${JSON.stringify(item)}`);
}

/** Constant-time compare of two hex strings. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * The HMAC of one value kept in a store that is not signed, for the few things in it that must never be taken back
 * changed (audit L30: the call kept to send again with a higher fee).
 */
export function valueMac(key: Uint8Array, label: string, value: unknown): string {
  return hexMac(key, `value\n${label}\n${JSON.stringify(value)}`);
}

export function valueMacHolds(key: Uint8Array, label: string, value: unknown, mac: unknown): boolean {
  return typeof mac === 'string' && same(valueMac(key, label, value), mac);
}

/**
 * `held`: entries kept apart, signed with the rest. `items`: the value is a list, and each entry gets its own HMAC
 * as well (see {@link sortItems}).
 */
export function sign(key: Uint8Array, label: string, value: unknown, n: number, opts: { held?: unknown[]; items?: boolean } = {}): string {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Bad version.');
  const h = opts.held && opts.held.length ? opts.held : undefined;
  const s: Signed = { v: value, n, mac: recordMac(key, label, n, value, h) };
  if (h) s.h = h;
  if (opts.items && Array.isArray(value)) s.im = value.map((x) => itemMac(key, label, n, x));
  return JSON.stringify(s);
}

/**
 * 'missing': nothing saved yet. 'tampered': saved but the check failed (or unreadable).
 * `n` is null for the format from before versions, checked the old way; only a first start that numbers what is
 * saved may accept it.
 */
export function verify(
  key: Uint8Array,
  label: string,
  raw: string | null,
): { ok: true; value: unknown; n: number | null; held: unknown[] } | { ok: false; reason: 'missing' | 'tampered' } {
  if (raw == null) return { ok: false, reason: 'missing' };
  const tampered = { ok: false, reason: 'tampered' } as const;
  try {
    const s = JSON.parse(raw) as Signed;
    if (!s || typeof s !== 'object' || typeof s.mac !== 'string') return tampered;
    let n: number | null = null;
    if (s.n !== undefined) {
      if (!Number.isSafeInteger(s.n) || s.n < 1) return tampered;
      n = s.n;
    }
    let h: unknown[] | undefined;
    if (s.h !== undefined) {
      if (n === null || !Array.isArray(s.h) || s.h.length === 0) return tampered;
      h = s.h;
    }
    if (!same(recordMac(key, label, n, s.v, h), s.mac)) return tampered;
    return { ok: true, value: s.v, n, held: h ?? [] };
  } catch {
    return tampered;
  }
}

/**
 * For a saved list that failed its check: each entry as found, with whether it still carries an HMAC of one of the
 * given versions (the one the Keychain says was written last). Every save signs all entries again under its own
 * version, so an entry copied in from an older save fails as surely as an edited or an added one. The entries the
 * record held apart come back as `held`: the record they came in is not believed, so they stay apart.
 */
export function sortItems(key: Uint8Array, label: string, raw: string | null, versions: number[]): { entries: { item: unknown; ok: boolean }[]; held: unknown[] } {
  const none = { entries: [], held: [] };
  if (raw == null) return none;
  let s: Partial<Signed> | null;
  try {
    s = JSON.parse(raw) as Partial<Signed> | null;
  } catch {
    return none;
  }
  if (!s || typeof s !== 'object') return none;
  const im = Array.isArray(s.im) ? s.im : [];
  const entries = Array.isArray(s.v)
    ? s.v.map((item, i) => {
        const m = im[i];
        return { item, ok: typeof m === 'string' && versions.some((n) => same(itemMac(key, label, n, item), m)) };
      })
    : [];
  return { entries, held: Array.isArray(s.h) ? s.h : [] };
}
