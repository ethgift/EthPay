import { gap, parseStamp, type Stamp } from '@/core/guard/stamp';
import { WINDOW_MS } from '@/core/limits/limits';

/**
 * The fees a register paid in the last 24 hours for 「手数料はお店」 sends that brought no money (D159, audit A3B-L7):
 * a transaction turned back in its block, or one that went through without the order's Transfer. A customer can make
 * the register pay such a fee again and again, each within the shop's cap; past a day's total (feeCap.lostQuestion),
 * the next send asks Face ID or the PIN first.
 *
 * The same 24 hours as the amounts sent with the swipe alone (core/limits): a rolling window measured on the clock
 * nobody can set, by the phone's clock only across a restart of the phone (D88). Only arithmetic here; the record is
 * kept in the Keychain (wallet/lostFees.ts).
 */
export type LostFee = {
  /** The transaction (its hash), so that the same one is counted once. Empty for a record that could not be read. */
  tx: string;
  /** Wei, as a decimal string. */
  wei: string;
  stamp: Stamp;
};

/** At most this many entries are kept (a Keychain item stays small): past it, the two oldest become one. */
export const MAX_KEPT = 8;

/**
 * What a record that cannot be read counts as, for its 24 hours: more than any cap (fail closed: every send asks
 * until it has gone out of the window).
 */
export const UNREADABLE_WEI = 10n ** 30n;

const HASH = /^0x[0-9a-f]{64}$/;
const WEI = /^\d{1,40}$/;

/** The kept record read back; null when it is not one (then it counts as UNREADABLE_WEI). No record is an empty list. */
export function parseLost(raw: string | null): LostFee[] | null {
  if (raw === null) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length > MAX_KEPT) return null;
    const out: LostFee[] = [];
    for (const x of v) {
      if (!x || typeof x !== 'object') return null;
      const e = x as Record<string, unknown>;
      const stamp = parseStamp(e.stamp);
      if (typeof e.tx !== 'string' || (e.tx !== '' && !HASH.test(e.tx)) || typeof e.wei !== 'string' || !WEI.test(e.wei) || !stamp) return null;
      out.push({ tx: e.tx, wei: e.wei, stamp });
    }
    return out;
  } catch {
    return null;
  }
}

/** What a record that could not be read is written over with: one entry worth more than any cap, from now. */
export const unreadable = (now: Stamp): LostFee[] => [{ tx: '', wei: UNREADABLE_WEI.toString(), stamp: now }];

const inWindow = (e: LostFee, now: Stamp) => gap(e.stamp, now).ms < WINDOW_MS;

/** The fees lost in the 24 hours up to `now`. An entry stamped ahead of now (the phone's clock set back) still counts. */
export function lostInWindow(list: readonly LostFee[], now: Stamp): bigint {
  return list.filter((e) => inWindow(e, now)).reduce((sum, e) => sum + BigInt(e.wei), 0n);
}

/**
 * The record with one more fee lost: what has left the window is dropped, a transaction already counted is not
 * counted again, and past MAX_KEPT the two oldest are added together under the later one's moment (kept the longer:
 * never less counted).
 */
export function withLost(list: readonly LostFee[], add: { tx: string; wei: bigint }, now: Stamp): LostFee[] {
  const tx = add.tx.toLowerCase();
  const kept = list.filter((e) => inWindow(e, now));
  if (add.wei <= 0n || (tx && kept.some((e) => e.tx === tx))) return kept;
  const out = [...kept, { tx, wei: add.wei.toString(), stamp: now }];
  while (out.length > MAX_KEPT) {
    const [a, b] = out.splice(0, 2);
    out.unshift({ tx: b.tx, wei: (BigInt(a.wei) + BigInt(b.wei)).toString(), stamp: b.stamp });
  }
  return out;
}
