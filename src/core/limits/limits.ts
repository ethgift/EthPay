import type { Contact } from '@/core/contacts/contacts';
import { gap, type Stamp } from '@/core/guard/stamp';
import type { SendRecord } from '@/core/history/history';

/**
 * 送金認証の設定 (docs/SCREENS.md 7-11): per token, how much may go out in
 * 24 hours with the swipe alone. A send that takes the total past that
 * amount needs Face ID or the PIN after the swipe; nothing is refused.
 *
 * The amount is 0 for every token until the owner sets one, for the listed
 * tokens and for the ones the owner adds alike. Any send is more than 0, so
 * at 0 every send is confirmed.
 *
 * People who are 「認証なしOK」 in the address book are the exception,
 * whatever the amount is, 0 included: sends to them need no confirmation
 * and are not counted. (Giving someone that mark is itself confirmed with
 * Face ID or the PIN.) Rolling window, not calendar days, measured on the
 * clock nobody can set (audit M3). An in-app safety net only.
 *
 * (Called "limits" in the code from when this stopped sends outright.)
 */
/** Per token id: the 24-hour amount in the smallest unit, as a decimal string. A token that is not here has 0. */
export type Limits = Record<string, string>;

export const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Where every token starts: no amounts, so every send is confirmed. */
export const DEFAULT_LIMITS: Limits = {};
/** What a tampered record falls back to: the same, every send confirmed (fail closed). */
export const LOCKED_LIMITS: Limits = {};

/** The amount set for a token; 0 when none is. */
export function authAmount(limits: Limits, tokenId: string): bigint {
  const v = limits[tokenId];
  return v && /^\d+$/.test(v) ? BigInt(v) : 0n;
}

function isTrusted(contacts: Contact[], address: string): boolean {
  const a = address.toLowerCase();
  return contacts.some((c) => c.trusted && c.address.toLowerCase() === a);
}

/**
 * Whether a send counts toward the 24-hour total: anything signed and sent does, whatever its receipt says (audit
 * H3). A receipt is one endpoint's word and can be a lie, so "turned back" never gives the amount back. Only a send
 * the app itself put another in the place of (the same number) is left out; the other one counts.
 */
export function countsTowardLimit(s: Pick<SendRecord, 'status'>): boolean {
  return s.status !== 'replaced';
}

/**
 * How long ago a send went: on the clock nobody can set, from its stamp, so that setting the phone's clock forward
 * does not age it (audit M3). Without a stamp from this start of the phone (an older record, or one from before a
 * restart, D88) by the phone's clock, where a time ahead of now (the clock set back) is 0 and still counts.
 */
export function ageOf(s: Pick<SendRecord, 'at' | 'stamp'>, now: Stamp): number {
  return s.stamp ? gap(s.stamp, now).ms : Math.max(0, now.wall - s.at);
}

/**
 * Sends of this token in the window that count toward the amount. Allowances given to sites are in
 * the same list and count the same: what a site may take is as good as sent.
 */
export function usedInWindow(history: SendRecord[], contacts: Contact[], tokenId: string, now: Stamp): bigint {
  return history
    .filter((s) => s.tokenId === tokenId && countsTowardLimit(s) && ageOf(s, now) < WINDOW_MS && !isTrusted(contacts, s.to))
    .reduce((sum, s) => sum + BigInt(s.amount), 0n);
}

/**
 * Whether this send needs Face ID or the PIN after the swipe: never for a
 * 「認証なしOK」 recipient; for anyone else, when it takes the 24-hour
 * total past the token's amount, which at 0 is every time.
 */
export function sendNeedsAuth(p: {
  limits: Limits;
  history: SendRecord[];
  contacts: Contact[];
  tokenId: string;
  to: string;
  amount: bigint;
  now: Stamp;
}): boolean {
  if (isTrusted(p.contacts, p.to)) return false;
  const cap = authAmount(p.limits, p.tokenId);
  // At 0 even a send of nothing is confirmed: "every time" is kept to the letter.
  if (cap === 0n) return true;
  return usedInWindow(p.history, p.contacts, p.tokenId, p.now) + p.amount > cap;
}

/**
 * Reads the saved amounts. Anything that is not a plain amount is left out, which is 0. Records
 * from before 2026-12-03 had a switch beside the amount (`{ on, cap }`): switched off meant every
 * send was confirmed, which is 0 now.
 */
export function parseLimits(v: unknown): Limits {
  const out: Limits = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    let cap: unknown = x;
    if (x && typeof x === 'object') {
      const old = x as Record<string, unknown>;
      cap = old.on === true ? old.cap : null;
    }
    if (typeof cap === 'string' && /^\d+$/.test(cap) && BigInt(cap) > 0n) out[k] = BigInt(cap).toString();
  }
  return out;
}

/** Sets a token's amount; 0 takes it out of the record. */
export function setLimit(limits: Limits, tokenId: string, amount: bigint): Limits {
  const { [tokenId]: _gone, ...rest } = limits;
  return amount > 0n ? { ...rest, [tokenId]: amount.toString() } : rest;
}
