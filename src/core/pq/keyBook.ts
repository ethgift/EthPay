import { isAddress, type Address } from 'viem';

import { HBKD_VERSION, MAX_ACCOUNT } from './hbkd';

/**
 * What the phone remembers about each phrase's hash-based keys. None of it
 * is secret:
 *
 * - `keys`: public keys already derived, so the slow derivation (about
 *   290,000 hashes a key) is not run again for the same number;
 * - `used`: the numbers known to be in use, each with where that knowledge
 *   comes from.
 *
 * A phrase does not record which numbers were used (ERC-8499, "Finding
 * accounts"), and what the chain shows is not complete: a key an address
 * has replaced, or a key registered at an address outside the phrase's own
 * list, may not be found. So this record is one of three sources, and the
 * person, not the app, has the last word on the number.
 *
 * "number" is ERC-8499's `account`: 0, 1, 2 ... under one phrase. It is
 * called number here because an EthPay account is an address.
 *
 * Every function returns a new book and never mutates its input.
 */

/** Where the knowledge that a number is used comes from. */
export type UsedBy =
  /** Read from the chain: registered at `address` now. */
  | 'chain'
  /** This phone registered it, or started to. */
  | 'device'
  /** The person said so, e.g. it is in use in another wallet. */
  | 'user';

export type UsedMark = { number: number; keyType: string; by: UsedBy; at: number; address?: Address };
export type KnownKey = { number: number; keyType: string; publicKey: string };

export type PhraseKeys = {
  /** ERC-8499 fingerprint of the phrase's root (8 hex digits), once its first SLH-DSA-SHA2-128s key is known. */
  fingerprint?: string;
  keys: KnownKey[];
  used: UsedMark[];
};

export type KeyBook = {
  /** How the keys were derived. A book made under another version is not read. */
  derivation: string;
  /** By wallet id (the phrase's id in the accounts list and the vault). */
  phrases: Record<string, PhraseKeys>;
};

export const EMPTY_BOOK: KeyBook = { derivation: HBKD_VERSION, phrases: {} };
const EMPTY_PHRASE: PhraseKeys = { keys: [], used: [] };

const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_ACCOUNT;
const isHexKey = (s: unknown): s is string => typeof s === 'string' && /^0x([0-9a-f]{2})+$/.test(s);
const isKeyType = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 255;
const BY: readonly UsedBy[] = ['chain', 'device', 'user'];

export function phraseKeys(book: KeyBook, walletId: string): PhraseKeys {
  return book.phrases[walletId] ?? EMPTY_PHRASE;
}

function withPhrase(book: KeyBook, walletId: string, fn: (p: PhraseKeys) => PhraseKeys): KeyBook {
  return { ...book, phrases: { ...book.phrases, [walletId]: fn(phraseKeys(book, walletId)) } };
}

/** The public key of a number, if it was derived before. */
export function knownKey(book: KeyBook, walletId: string, keyType: string, number: number): string | null {
  return phraseKeys(book, walletId).keys.find((k) => k.keyType === keyType && k.number === number)?.publicKey ?? null;
}

/** Every remembered public key of one key type, by number. */
export function knownKeys(book: KeyBook, walletId: string, keyType: string): KnownKey[] {
  return phraseKeys(book, walletId)
    .keys.filter((k) => k.keyType === keyType)
    .sort((a, b) => a.number - b.number);
}

export function rememberKey(book: KeyBook, walletId: string, key: KnownKey): KeyBook {
  if (!isNumber(key.number) || !isKeyType(key.keyType) || !isHexKey(key.publicKey)) throw new Error('Bad key.');
  return withPhrase(book, walletId, (p) => ({
    ...p,
    keys: [...p.keys.filter((k) => !(k.keyType === key.keyType && k.number === key.number)), key],
  }));
}

export function rememberFingerprint(book: KeyBook, walletId: string, fingerprint: string): KeyBook {
  if (!/^[0-9a-f]{8}$/.test(fingerprint)) throw new Error('Bad fingerprint.');
  return withPhrase(book, walletId, (p) => ({ ...p, fingerprint }));
}

/** Adds or renews one mark. A number can carry one mark from each source. */
export function markUsed(book: KeyBook, walletId: string, mark: UsedMark): KeyBook {
  if (!isNumber(mark.number) || !isKeyType(mark.keyType) || !BY.includes(mark.by)) throw new Error('Bad mark.');
  return withPhrase(book, walletId, (p) => ({
    ...p,
    used: [...p.used.filter((m) => !(m.keyType === mark.keyType && m.number === mark.number && m.by === mark.by)), mark],
  }));
}

/**
 * Takes one source's mark off a number: the person changing their mind
 * about their own mark, or a registration that certainly did not happen.
 * Marks from the chain are not removed by hand; a replaced key still counts
 * as used (ERC-8499).
 */
export function unmarkUsed(book: KeyBook, walletId: string, keyType: string, number: number, by: 'device' | 'user'): KeyBook {
  return withPhrase(book, walletId, (p) => ({
    ...p,
    used: p.used.filter((m) => !(m.keyType === keyType && m.number === number && m.by === by)),
  }));
}

export function usedMarks(book: KeyBook, walletId: string, keyType: string): UsedMark[] {
  return phraseKeys(book, walletId).used.filter((m) => m.keyType === keyType);
}

/** Drops everything remembered about one phrase (when the phrase itself is erased from the phone). */
export function forgetPhrase(book: KeyBook, walletId: string): KeyBook {
  const { [walletId]: _gone, ...phrases } = book.phrases;
  return { ...book, phrases };
}

/** Loads a saved book, dropping anything malformed instead of crashing the app. */
export function parseKeyBook(v: unknown): KeyBook {
  if (!v || typeof v !== 'object') return EMPTY_BOOK;
  const raw = v as { derivation?: unknown; phrases?: unknown };
  if (raw.derivation !== HBKD_VERSION || !raw.phrases || typeof raw.phrases !== 'object') return EMPTY_BOOK;
  const phrases: Record<string, PhraseKeys> = {};
  for (const [walletId, value] of Object.entries(raw.phrases as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const p = value as { fingerprint?: unknown; keys?: unknown; used?: unknown };
    const keys = (Array.isArray(p.keys) ? (p.keys as KnownKey[]) : [])
      .filter((k) => k && isNumber(k.number) && isKeyType(k.keyType) && isHexKey(k.publicKey))
      .map((k) => ({ number: k.number, keyType: k.keyType, publicKey: k.publicKey }));
    const used = (Array.isArray(p.used) ? (p.used as UsedMark[]) : [])
      .filter((m) => m && isNumber(m.number) && isKeyType(m.keyType) && BY.includes(m.by))
      .map((m) => ({
        number: m.number,
        keyType: m.keyType,
        by: m.by,
        at: typeof m.at === 'number' ? m.at : 0,
        ...(typeof m.address === 'string' && isAddress(m.address, { strict: false }) ? { address: m.address } : {}),
      }));
    const fingerprint = typeof p.fingerprint === 'string' && /^[0-9a-f]{8}$/.test(p.fingerprint) ? p.fingerprint : undefined;
    phrases[walletId] = { ...(fingerprint ? { fingerprint } : {}), keys, used };
  }
  return { derivation: HBKD_VERSION, phrases };
}

/**
 * After the saved book failed its integrity check: the public keys are
 * dropped (they are derived again from the phrase, never trusted from an
 * edited file), and the marks are kept, since a wrong "used" mark only
 * skips a number while a missing one could hand out a used key.
 */
export function distrustKeyBook(book: KeyBook): KeyBook {
  return {
    ...book,
    phrases: Object.fromEntries(Object.entries(book.phrases).map(([id, p]) => [id, { used: p.used, keys: [] }])),
  };
}
