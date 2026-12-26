import type { Address } from 'viem';

import type { NetworkId } from '@/core/chain/networks';
import type { Stamp } from '@/core/guard/stamp';
import { ageOf } from '@/core/limits/limits';

import { isSend, type SendRecord } from './history';

/** How far back a send to the same recipient is called out on the send screen (audit M10, the owner's decision). */
export const TWIN_WINDOW_MS = 30 * 60_000;

/** How long a 「手数料はお店」 signature can be used: ten minutes (src/core/sponsored/payment.ts, DEADLINE_S). */
export const SIGNED_LIVE_MS = 10 * 60_000;
/** The longest one can be used: its deadline is at most the phone's clock + an hour + ten minutes (signDeadline, A3B-L2). */
const SIGNED_MAX_MS = 70 * 60_000;

/**
 * How long this signature can be used, from the moment it was signed: until its own deadline, by the phone's clock of
 * that moment. Never less than the ten minutes (a phone whose clock is fast), nor more than the longest there is.
 */
export function signedLifeMs(s: Pick<SendRecord, 'at' | 'sponsored'>): number {
  const own = s.sponsored ? Number(s.sponsored.deadline) * 1000 - s.at : SIGNED_LIVE_MS;
  return Math.min(SIGNED_MAX_MS, Math.max(SIGNED_LIVE_MS, own));
}

/** How long such a signature not known to be used or run out counts as a twin: until its own deadline (audit A4-I31), and a minute more. */
const signedWindowMs = (s: SendRecord) => signedLifeMs(s) + 60_000;

/**
 * A 「手数料はお店」 signature that the shop may still send: not known to be paid (replaced). One marked run out or used
 * up (failed) still counts until its deadline on the phone's own clock: that mark rests on what endpoints say (its
 * sequence number on one's word; its block time on two's, or on the phone's clock, since audit A4-L17), and a lie
 * there must not end the warning while the shop could still send it.
 */
const signedLive = (s: SendRecord) => s.kind === 'signed' && !!s.sponsored && s.status !== 'replaced';

/** Whether the notice may say of this row for how many minutes more the shop can send it (recentTwin's `left`). */
export const countsDown = (s: SendRecord, now: Stamp) => signedLive(s) && ageOf(s, now) < signedWindowMs(s);

/** The longest a signature given to a site counts: a day, as long as it counts toward 送金認証の設定. */
const SITE_MAX_MS = 24 * 60 * 60_000;

/**
 * How long a send by signature alone (EIP-3009, given to a site) counts: the site may use it until its own deadline,
 * which may be hours away (audit A4 C278). Whether it has is not read, so it counts as one it still can. Never less than
 * the 30 minutes of a send.
 */
const siteSignedMs = (s: SendRecord) => (s.until ? Math.min(SITE_MAX_MS, Math.max(TWIN_WINDOW_MS, Number(s.until) * 1000 - s.at)) : TWIN_WINDOW_MS);

/**
 * What recentTwin found. `minutes`: how long ago, at least 1. `left`: a 「手数料はお店」 signature the shop may still
 * send, and for how many minutes, at least 1. `other`: it went to another recipient or on another network (then it is
 * always a 「手数料はお店」 one: with `left`, a signature; without, a payment that has arrived). `refused`: the network's
 * only endpoint turned it away, which nobody else can confirm. `next`: after a signature the shop may still send, what
 * went to this very recipient besides.
 */
export type Twin = { send: SendRecord; minutes: number; left?: number; other?: true; refused?: true; next?: Twin };

/** In what order recentTwin says them. */
const SHOP_HERE = 0;
const SHOP_ELSEWHERE = 1;
const SITE_SIGNED = 2;
const SENT = 3;
const PAID_ELSEWHERE = 4;
const REFUSED = 5;

function rankOf(s: SendRecord, here: boolean, age: number): number | null {
  // One paid (no longer live) has its own row among the sends, which counts where the recipient is the same.
  if (s.kind === 'signed' && s.sponsored) {
    if (!signedLive(s)) return here ? null : PAID_ELSEWHERE;
    if (age < (here && s.unsettled ? signedLifeMs(s) : signedWindowMs(s))) return here ? SHOP_HERE : SHOP_ELSEWHERE;
    // Its time is over, and nobody could say what came of it, or it is not known yet: it may have been paid.
    return here && (s.unsettled || s.status !== 'failed') ? SENT : null;
  }
  if (!here || s.status === 'replaced') return null;
  if (s.status === 'failed') return s.oneSaid ? REFUSED : null;
  return s.kind === 'signed' ? SITE_SIGNED : isSend(s) ? SENT : null;
}

/**
 * What the owner may be about to pay for a second time by sending to `to` (or to any of them, for a request that pays
 * several) on this network (audit M10):
 * - a 「手数料はお店」 signature that the shop may still send (signedLive), until its deadline (D155, audit A3B-M1; ten
 *   minutes, but up to an hour more where the endpoint's block time was ahead, A4-I31): paying again the ordinary way
 *   could pay twice. Whatever its recipient, network and address (audit A4-L72): the shop chooses which QR it shows
 *   next, and the customer may have changed to another address;
 * - a send to them by signature alone, given to a site (audit A4-L60, C278), for as long as the site may use it
 *   (siteSignedMs);
 * - a send to them on this network in the last 30 minutes, or longer ago and still `out` (not signed yet, or not in a
 *   block; audit A4 C326), from any address of the wallet (audit A4-L72), of any token and any amount, that may have
 *   reached them: one that failed, was turned away, or that the app put another in the place of, is left out;
 * - for as long as its signature, a 「手数料はお店」 payment the shop did send to another: it could send it first, then
 *   say it had failed and show another QR;
 * - one whose time is over while nobody could say that the shop was not paid (`unsettled`, audit A4 C367), or while
 *   what came of it is not known yet (A4-L140): as one paid, for 30 minutes after its time. Only to the same recipient:
 *   of another, it would be said that it was paid, which nobody knows (audit A4 J64);
 * - a send to them that the network's only endpoint turned away (oneSaid, audit A4-L64), for 30 minutes: a lying one
 *   passes it on all the same.
 * Said in this order, the newest of each: a signature that can still be used is never hidden by a later trifle (audit
 * A4 C328), and what went to them besides comes after a shop's (`next`). Measured on the clock nobody can set where the
 * record has its stamp (ageOf): a clock set back makes it look newer, never older.
 */
export function recentTwin(list: readonly SendRecord[], p: { to: Address | readonly Address[]; network: NetworkId; now: Stamp; out?: (s: SendRecord) => boolean }): Twin | null {
  const to = new Set([p.to].flat().map((a) => a.toLowerCase()));
  const newest = new Map<number, { send: SendRecord; age: number }>();
  for (const s of list) {
    const age = ageOf(s, p.now);
    const rank = rankOf(s, s.network === p.network && to.has(s.to.toLowerCase()), age);
    if (rank === null) continue;
    const lasts = s.kind !== 'signed' ? TWIN_WINDOW_MS : !s.sponsored ? siteSignedMs(s) : rank === SENT ? signedLifeMs(s) + TWIN_WINDOW_MS : signedWindowMs(s);
    if (age >= lasts && !(rank === SENT && p.out?.(s))) continue;
    const best = newest.get(rank);
    if (!best || age < best.age) newest.set(rank, { send: s, age });
  }
  const said = (rank: number): Twin | null => {
    const found = newest.get(rank);
    if (!found) return null;
    const { send, age } = found;
    return {
      send,
      minutes: Math.max(1, Math.floor(age / 60_000)),
      ...(rank <= SHOP_ELSEWHERE ? { left: Math.max(1, Math.ceil((signedLifeMs(send) - age) / 60_000)) } : null),
      ...(rank === SHOP_ELSEWHERE || rank === PAID_ELSEWHERE ? { other: true as const } : rank === REFUSED ? { refused: true as const } : null),
    };
  };
  const shop = said(SHOP_HERE) ?? said(SHOP_ELSEWHERE);
  const here = said(SITE_SIGNED) ?? said(SENT);
  if (shop) return here ? { ...shop, next: here } : shop;
  return here ?? said(PAID_ELSEWHERE) ?? said(REFUSED);
}
