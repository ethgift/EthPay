import { parseWebUrl } from '@/core/browser/siteUrl';
import {
  allowNotify,
  forbidNotify,
  isNotifyAllowed,
  MAX_AHEAD,
  NOTIFY_DEFAULTS_VERSION,
  parseNotifySites,
  parseTimers,
  pending,
  planTimers,
  type NotifySite,
  type SiteTimer,
  type TimerItem,
  withDefaultNotifySites,
} from '@/core/provider/siteNotify';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver, driverPersists } from './appDriver';
import { cancelSiteTimer, cancelUnknownTimers, dismissSiteTimers, scheduleSiteTimer, siteTimerTitle } from './phoneNotice';
import { dropSiteNoticesOf } from './siteNotice';

/**
 * The sites the owner allowed to notify, and the notifications they have
 * waiting on this phone (core/provider/siteNotify, docs/SITE_NOTIFY.md).
 * The list of timers here is the app's own record of what it handed to
 * the phone, so a site's set can be replaced and taken back.
 */

let sites: JsonStore<NotifySite[]> | null = null;
export function getNotifySitesStore(): JsonStore<NotifySite[]> {
  if (!sites) {
    sites = createJsonStore(appDriver(), 'notifySites.v1', parseNotifySites);
    addDefaultNotifySites(sites);
  }
  return sites;
}

/** The last set of default sites (core/provider/siteNotify NOTIFY_DEFAULTS) this install was given, as a number. */
const DEFAULTS_KEY = 'notifySites.defaults';

/**
 * COINU allowed from the start (the owner, 2026-12-17): on a new install, and once on an install from before, as if
 * the owner had said yes to it. Once only: the mark is kept, so a site the owner takes out (止める, すべて止める) is
 * never put back, at the next start or the next update.
 */
function addDefaultNotifySites(store: JsonStore<NotifySite[]>, now: number = Date.now()): void {
  const driver = appDriver();
  const given = Number(driver.get(DEFAULTS_KEY) ?? 0) || 0;
  if (given >= NOTIFY_DEFAULTS_VERSION) return;
  const list = store.get();
  const next = withDefaultNotifySites(list, given, now);
  try {
    if (next !== list) store.update(() => next);
    driver.set(DEFAULTS_KEY, String(NOTIFY_DEFAULTS_VERSION));
  } catch {
    // Not written (the phone is full): given at the next start, and whoever only wants to read the list can (audit A4-J221).
  }
}

let timers: JsonStore<SiteTimer[]> | null = null;
export function getSiteTimersStore(): JsonStore<SiteTimer[]> {
  if (!timers) timers = createJsonStore(appDriver(), 'siteTimers.v1', parseTimers);
  return timers;
}

export function allowSite(origin: string, now: number = Date.now()): void {
  getNotifySitesStore().update((l) => allowNotify(l, origin, now));
}

/**
 * The owner takes the site's leave back (from its page's wallet sheet, or Settings: 通知を許可したサイト): what it
 * had waiting goes, and so does what it already put on the screen and in the phone's list (audit L24).
 */
export async function forbidSite(origin: string): Promise<void> {
  const all = getSiteTimersStore().get();
  getNotifySitesStore().update((l) => forbidNotify(l, origin));
  dropSiteNoticesOf(origin);
  await clearSiteTimers(origin, null);
  await dropUnknownTimers();
  // A notification shown longer ago than the app remembers is known by its title, the registrable domain: not while
  // another allowed site of the same domain has its own under that title.
  const name = notifyName(origin);
  const shared = getNotifySitesStore()
    .get()
    .some((s) => notifyName(s.origin) === name);
  const ids = all.filter((t) => t.origin === origin).map((t) => t.id);
  const keep = all.filter((t) => t.origin !== origin).map((t) => t.id);
  await dismissSiteTimers(ids, name && !shared ? { title: siteTimerTitle(name), keep } : undefined);
}

/** Every site's leave taken back at once, with all they had waiting or shown (audit L24). */
export async function forbidAllSites(): Promise<void> {
  const origins = new Set([...getNotifySitesStore().get().map((s) => s.origin), ...getSiteTimersStore().get().map((t) => t.origin)]);
  getNotifySitesStore().update(() => []);
  for (const origin of origins) {
    dropSiteNoticesOf(origin);
    await clearSiteTimers(origin, null);
  }
  await dropUnknownTimers(true);
  await dismissSiteTimers([], { title: null, keep: [] });
}

/** The site's timers still to come, soonest first. */
export function siteTimers(origin: string, now: number = Date.now()): SiteTimer[] {
  return pending(getSiteTimersStore().get(), now)
    .filter((t) => t.origin === origin)
    .sort((a, b) => a.at - b.at);
}

/**
 * How long a shown timer is remembered: a tap on it opens its page only while the app still knows it set it
 * (audit M14 / I2). After that a tap only opens the app.
 */
export const TAP_WINDOW = 3 * 24 * 60 * 60 * 1000;
const MAX_SHOWN = 96;
/** Those still to come, and the most recent of those shown within TAP_WINDOW. */
function recent(all: SiteTimer[], now: number): SiteTimer[] {
  const shown = all
    .filter((t) => t.at <= now && t.at > now - TAP_WINDOW)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_SHOWN);
  return [...shown, ...all.filter((t) => t.at > now)];
}

/** The name a site's notification is titled with: its registrable domain (D63; "account-check.xyz から"). */
export function notifyName(origin: string): string {
  const p = parseWebUrl(origin);
  return p.ok ? p.url.registrable : '';
}

/** Forgets the timers shown longer ago than TAP_WINDOW. */
export function pruneSiteTimers(now: number = Date.now()): void {
  const all = getSiteTimersStore().get();
  const keep = recent(all, now);
  if (keep.length !== all.length) getSiteTimersStore().update(() => keep);
}

/**
 * The page a tapped site notification leads to: only one this app set (known by the phone's id for it), shown
 * not long ago, of a site still allowed to notify. Null otherwise: the tap then only opens the app.
 */
export function timerTapUrl(id: string, now: number = Date.now()): string | null {
  const t = getSiteTimersStore()
    .get()
    .find((x) => x.id === id);
  if (!t || t.at <= now - TAP_WINDOW || !isNotifyAllowed(getNotifySitesStore().get(), t.origin)) return null;
  return t.url;
}

/**
 * Whether a tapped notice or notification may bring this page to the front: only for a site still allowed to notify
 * (audit L24; a leave taken back since it was shown opens nothing).
 */
export function mayOpenFromNotice(url: string): boolean {
  const p = parseWebUrl(url);
  return p.ok && isNotifyAllowed(getNotifySitesStore().get(), p.url.origin);
}

/** One at a time: two requests of a site must not both count the same free places. */
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(run: () => Promise<T>): Promise<T> {
  const next = line.then(run, run);
  line = next.catch(() => undefined);
  return next;
}

/**
 * Sets a tag's timers for a site, in place of the ones the tag had. `full` when they do not fit (nothing is
 * changed then); else how many the phone took.
 */
export function setSiteTimers(origin: string, url: string, tag: string, items: TimerItem[], now: number = Date.now()): Promise<'full' | number> {
  return inLine(async () => {
    const plan = planTimers(getSiteTimersStore().get(), origin, tag, items.length, now);
    if (!plan.fits) return 'full';
    await Promise.all(plan.drop.map((t) => cancelSiteTimer(t.id)));
    // The site's address, not the name its page gives itself: a page can call itself anything.
    const site = notifyName(origin);
    const made: SiteTimer[] = [];
    for (const item of items) {
      const id = await scheduleSiteTimer({ ...item, site });
      if (id) made.push({ id, origin, tag, url, ...item, v: 2 });
    }
    const shown = recent(getSiteTimersStore().get(), now).filter((t) => t.at <= now);
    getSiteTimersStore().update(() => [...shown, ...plan.keep, ...made]);
    return made.length;
  });
}

/**
 * Takes back the timers the phone has and the record does not (audit A4-I129): the app ended while it was handing them
 * over, or the record could not be written; or they came back with a backup of the phone (A2-I18). In line, so that
 * those just being set are not taken for unknown ones. A database that could not be opened is no empty record: nothing
 * is taken back then, unless `all` are to go.
 */
function dropUnknownTimers(all = false): Promise<void> {
  return inLine(async () => {
    if (all || driverPersists()) await cancelUnknownTimers(getSiteTimersStore().get().map((t) => t.id));
  });
}

/** Takes back a site's timers: those of one tag, or all of them. */
export function clearSiteTimers(origin: string, tag: string | null): Promise<void> {
  return inLine(async () => {
    const all = getSiteTimersStore().get();
    const gone = all.filter((t) => t.origin === origin && (tag === null || t.tag === tag));
    await Promise.all(gone.map((t) => cancelSiteTimer(t.id)));
    // Nothing taken away and nothing forgotten: nothing written, and nobody woken to draw it again (audit A2-L45).
    const keep = recent(all, Date.now()).filter((t) => !gone.includes(t));
    if (keep.length !== all.length) getSiteTimersStore().update(() => keep);
  });
}

/**
 * Hands every waiting timer to the phone again: after the owner allowed exact times, so that the ones set before
 * are shown on time too; and once, for timers set before 2026-12-09, in the new form (EthPay's title, the quieter
 * channel). Those more than a month ahead are taken back (D65). One by one, and an old one goes only once the new one is
 * written down: on a phone with no room the old ones still come (audit A4-J221).
 */
export function rescheduleSiteTimers(now: number = Date.now()): Promise<void> {
  return inLine(async () => {
    for (const t of pending(getSiteTimersStore().get(), now)) {
      const id = t.at > now + MAX_AHEAD ? null : await scheduleSiteTimer({ at: t.at, title: t.title, body: t.body, site: notifyName(t.origin) });
      try {
        getSiteTimersStore().update((l) => l.flatMap((x): SiteTimer[] => (x.id !== t.id ? [x] : id ? [{ ...x, id, v: 2 }] : [])));
      } catch (e) {
        if (id) await cancelSiteTimer(id);
        throw e;
      }
      await cancelSiteTimer(t.id);
    }
  });
}

/**
 * At start: timers of a site that may no longer notify (a plain-http site allowed before that was refused, audit
 * L24) are taken back, and so are those the app has no record of (audit A4-I129); timers set in the old form (or too
 * far ahead) are set again in the new one (audit M14). What a full phone cannot write is done at the next start.
 */
export async function upgradeSiteTimers(now: number = Date.now()): Promise<void> {
  try {
    await dropUnknownTimers();
    const allowed = getNotifySitesStore().get();
    const orphans = new Set(pending(getSiteTimersStore().get(), now).filter((t) => !isNotifyAllowed(allowed, t.origin)).map((t) => t.origin));
    for (const origin of orphans) await clearSiteTimers(origin, null);
    const live = pending(getSiteTimersStore().get(), now);
    if (live.some((t) => t.v !== 2 || t.at > now + MAX_AHEAD)) await rescheduleSiteTimers(now);
  } catch {
    // See above.
  }
}

/** For tests. */
export function resetSiteNotifyState(): void {
  sites = null;
  timers = null;
  line = Promise.resolve();
}
