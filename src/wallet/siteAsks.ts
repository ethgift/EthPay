import { useSyncExternalStore } from 'react';

import { approved, mayAsk, refused, WINDOW, type Gate } from '@/core/browser/askThrottle';
import { siteKey } from '@/core/browser/siteUrl';
import { monotonicNow } from '@/core/guard/clock';

/**
 * How often each site may put a question in front of the owner (audit M17, L6, L25; D72, browser-links.md 10):
 * the request sheet, the ask to notify and "open another app" share one gate per site. Three refusals within a
 * minute stop its questions for a minute (then two, four… up to ten), answered "no" without a sheet. The owner may
 * block a site outright: until the app is closed, it asks nothing. Kept in memory only.
 *
 * A site is its registrable domain (siteKey), not its exact origin: a page that moves on to another name under the
 * same domain (audit A2-L14), or to another port of it (audit A3-L8), is the same site.
 */
const gates = new Map<string, Gate>();
/** When the site's sheets went with their own page within the last minute (siteSheetGone), in monotonic ms. */
const sheetsGone = new Map<string, number[]>();
/** So many of them a minute count for nothing. */
const FREE_GONE = 2;
const blocked = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** At most this many of one site's requests wait in a tab, the one on the sheet included (audit M17). */
export const MAX_WAITING = 3;
/** At most this many requests wait in a tab, of all sites together, the one on the sheet included (audit A2-L14). */
export const MAX_WAITING_IN_TAB = 6;
/** What a page is told for a request beyond MAX_WAITING, or MAX_WAITING_IN_TAB. */
export const TOO_MANY_WAITING = { code: -32005, message: 'Too many requests waiting.' } as const;

/** Whether this site may put a question in front of the owner now. */
export function siteMayAsk(origin: string): boolean {
  const key = siteKey(origin);
  return !blocked.has(key) && mayAsk(gates.get(key), monotonicNow().ms);
}

/** The owner said no (or let the PIN go): counted. Returns the minutes of the pause this no started, else 0. */
export function siteRefused(origin: string): number {
  const key = siteKey(origin);
  const now = monotonicNow().ms;
  const before = gates.get(key);
  const g = refused(before, now);
  gates.set(key, g);
  return g.until > now && (before?.until ?? 0) !== g.until ? Math.ceil((g.until - now) / 60_000) : 0;
}

/**
 * A sheet of this site went by itself, its page having been made anew (audit A4-J202): the owner said nothing. Two in a
 * minute count for nothing, as a page loaded anew does; each one more counts as a no, or a site that names its page anew
 * every moment would hold the screen with sheets that go before their 「ことわる」 takes a tap (audit A4-J207). Returns the
 * minutes of the pause this one started, else 0.
 */
export function siteSheetGone(origin: string): number {
  const key = siteKey(origin);
  const now = monotonicNow().ms;
  const lately = [...(sheetsGone.get(key) ?? []).filter((at) => now - at < WINDOW), now];
  sheetsGone.set(key, lately);
  return lately.length > FREE_GONE ? siteRefused(origin) : 0;
}

/** The owner said yes: the refusals counted so far are forgotten (the pauses already earned still double). */
export function siteApproved(origin: string): void {
  const key = siteKey(origin);
  sheetsGone.delete(key);
  const g = approved(gates.get(key));
  if (g) gates.set(key, g);
}

export function blockSite(origin: string): void {
  const key = siteKey(origin);
  if (blocked.has(key)) return;
  blocked.add(key);
  changed();
}

export function unblockSite(origin: string): void {
  const key = siteKey(origin);
  if (!blocked.delete(key)) return;
  gates.delete(key);
  sheetsGone.delete(key);
  changed();
}

export const siteBlocked = (origin: string): boolean => blocked.has(siteKey(origin));

/** Whether the owner blocked this site, kept current. */
export function useSiteBlocked(origin: string): boolean {
  const key = siteKey(origin);
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
    () => blocked.has(key),
  );
}

/** For tests. */
export function resetSiteAsks(): void {
  gates.clear();
  sheetsGone.clear();
  blocked.clear();
  changed();
}
