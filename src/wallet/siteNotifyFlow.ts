import { siteKey } from '@/core/browser/siteUrl';
import { monotonicNow } from '@/core/guard/clock';
import { ERR, type ProviderError, type SiteNotifyCall } from '@/core/provider/router';
import { isNotifyAllowed, mayNotifyOrigin, parseClearRequest, parseNoticeRequest, parseTimerRequest, timerView, type TimerRequest } from '@/core/provider/siteNotify';

import { lockedNow } from './lockSignal';
import { allowedByPhone, phoneCanNotify } from './phoneNotice';
import { pushSiteNotice } from './siteNotice';
import { logSiteNotice } from './siteNoticeLog';
import { clearSiteTimers, getNotifySitesStore, setSiteTimers, siteTimers } from './siteNotifyState';

/**
 * What the wallet answers when a site asks about notifying (`ethpay_*`,
 * docs/SITE_NOTIFY.md): the answer itself, an error, or that the owner
 * has to be asked first (the browser then shows its sheet, and calls
 * `settleNotify` after a yes).
 */
export type NotifyAnswer = { result: unknown } | { error: ProviderError } | { ask: TimerRequest | null };

export type NotifyQuestion = {
  /** The asking page's site, its address, and its tab. */
  origin: string;
  page: string;
  tab: string;
  call: SiteNotifyCall;
  param: unknown;
  /** The page is the one the owner is looking at: the browser is the screen in view and its tab is in front. */
  inFront: boolean;
  /** Somebody is looking at the app. */
  appActive: boolean;
  now?: number;
};

/** Asks of one site within a minute, and a day, that are answered (audit M14 / L26); kept in memory only. */
const RATE = { 'set-timers': { minute: 3, day: 20 }, notice: { minute: 3, day: Infinity } } as const;
const asked = new Map<string, number[]>();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * Sites whose ask the owner turned down (やめる on the sheet), with when, in monotonic ms (audit L25): for a day,
 * or until the app is closed, such a site's asks are answered "no" without a sheet. Kept in memory only. A site is
 * its registrable domain (siteKey), not its exact origin: its other names and ports are not asked either (audit
 * A2-L14, A3-L8).
 */
const turnedDown = new Map<string, number>();

/** The owner said no to this site's ask: it is not shown again for a while (audit L25). */
export function turnDownNotify(origin: string): void {
  turnedDown.set(siteKey(origin), monotonicNow().ms);
}

/** Whether the owner turned this site's ask down within the day (audit L25). */
export function notifyTurnedDown(origin: string): boolean {
  const key = siteKey(origin);
  const at = turnedDown.get(key);
  if (at === undefined) return false;
  const ago = monotonicNow().ms - at;
  if (ago >= 0 && ago < DAY) return true;
  turnedDown.delete(key);
  return false;
}

/** Counts one ask; false when the site has asked too often. */
function counted(call: keyof typeof RATE, origin: string, now: number): boolean {
  const key = `${call} ${origin}`;
  const times = (asked.get(key) ?? []).filter((t) => now - t < DAY && t <= now);
  const lastMinute = times.filter((t) => now - t < MINUTE).length;
  if (lastMinute >= RATE[call].minute || times.length >= RATE[call].day) return false;
  asked.set(key, [...times, now]);
  return true;
}

export async function answerSiteNotify(q: NotifyQuestion): Promise<NotifyAnswer> {
  const now = q.now ?? Date.now();
  if (!q.origin || !mayNotifyOrigin(q.origin)) return { error: ERR.unsupported };
  const allowed = isNotifyAllowed(getNotifySitesStore().get(), q.origin);
  switch (q.call) {
    case 'state':
      return { result: { allowed, phone: allowed ? await allowedByPhone(false) : false } };
    case 'get-timers':
      return { result: allowed ? siteTimers(q.origin, now).map(timerView) : [] };
    case 'clear-timers': {
      const what = parseClearRequest(q.param);
      if (!what) return { error: ERR.invalid };
      // A site not allowed has nothing waiting (forbidSite and upgradeSiteTimers took it back): nothing is done, and
      // nothing written (audit A2-L45).
      if (allowed) await clearSiteTimers(q.origin, what.tag);
      return { result: null };
    }
    case 'notice': {
      const notice = parseNoticeRequest(q.param);
      if (!notice) return { error: ERR.invalid };
      if (!allowed) return { error: ERR.notAllowed };
      if (!counted('notice', q.origin, now)) return { error: ERR.tooMany };
      // Not while its page is the one being looked at (the page shows it itself), and not while nobody looks at the app.
      // Nor while the wallet is locked (D109): with auto-lock 「すぐ」 it locks as the app goes, and what a page sent
      // just before was handed over as the app came back, before the lock screen was drawn; it showed there for a
      // moment, over the browser's page (device check 2026-12-13).
      const shown = !q.inFront && q.appActive && !lockedNow() && pushSiteNotice({ origin: q.origin, url: q.page, tab: q.tab, ...notice }, now);
      // What was put on the screen can be looked back on (audit L27: 設定 › 通知を許可したサイト › お知らせの履歴).
      if (shown) logSiteNotice({ origin: q.origin, url: q.page, tab: q.tab, title: notice.title, body: notice.body }, now);
      return { result: { shown } };
    }
    case 'ask':
    case 'set-timers': {
      const timers = q.call === 'set-timers' ? parseTimerRequest(q.param, now) : null;
      if (q.call === 'set-timers' && !timers) return { error: ERR.invalid };
      // Clearing is free; setting is counted.
      if (timers?.items.length && !counted('set-timers', q.origin, now)) return { error: ERR.tooMany };
      if (allowed) return settleNotify(q.origin, q.page, timers, now);
      // Nothing to set: nothing to ask the owner for.
      if (timers && !timers.items.length) return { result: { set: 0 } };
      // The owner is asked: only by the page they are looking at, and not again soon after a no (audit L25).
      return q.inFront && !notifyTurnedDown(q.origin) ? { ask: timers } : { error: ERR.rejected };
    }
  }
}

/** For tests. */
export function resetSiteNotifyFlow(): void {
  asked.clear();
  turnedDown.clear();
}

/** For a site the owner allows: the phone's own leave, then the timers, if the request brought any. */
export async function settleNotify(origin: string, page: string, timers: TimerRequest | null, now: number = Date.now()): Promise<{ result: unknown } | { error: ProviderError }> {
  // Nothing is set, nor the phone asked, for a site that may not notify (audit A2-L6).
  if (!mayNotifyOrigin(origin)) return { error: ERR.unsupported };
  if (!timers) return { result: { allowed: true, phone: await allowedByPhone(true) } };
  if (!timers.items.length) {
    await clearSiteTimers(origin, timers.tag);
    return { result: { set: 0 } };
  }
  if (!phoneCanNotify()) return { error: ERR.unsupported };
  if (!(await allowedByPhone(true))) return { error: ERR.phoneOff };
  // The owner may have taken the site's leave back while the phone was asked: nothing is set then (A2-L45 review).
  // From here on a leave taken back takes these timers too: its clear (forbidSite, forbidAllSites) comes in line after
  // setSiteTimers.
  if (!isNotifyAllowed(getNotifySitesStore().get(), origin)) return { error: ERR.notAllowed };
  const made = await setSiteTimers(origin, page, timers.tag, timers.items, now);
  return made === 'full' ? { error: ERR.tooMany } : { result: { set: made } };
}
