import { useSyncExternalStore } from 'react';

import { describeIcon, ICON_PREFIX, iconCandidates, MAX_ICON_BYTES, type IconLink } from '@/core/browser/siteIcon';
import { cleanName } from '@/core/browser/siteMeta';
import { originOf } from '@/core/provider/sites';

import { appDriver } from './appDriver';
import { downloadImageResult, type DownloadSource } from './downloadImage';
import { phoneOnline } from './phoneOnline';

/**
 * A site's name and icon, kept on the device per origin. The icon is
 * looked for while the site's page is open, and once for a bookmark the
 * owner saved that has never been looked for; it is stored as a data
 * URI, so showing the browser's home contacts no site but for that one
 * look (on a new phone: Uniswap's and Aave's bookmarks, whose marks the
 * app does not carry, wallet/siteMark.ts). A site whose icon could not be
 * had is not asked again from a bookmark, and from its own page only after
 * a week (audit R2-L11). A look that reached no site at all (the phone
 * offline) does not count: it is made again when the bookmark is next
 * shown, after a wait that grows from a minute to a week (audit A4-L43).
 * The wait grows only by looks made while the phone did reach the
 * internet (phoneOnline): a phone with no connection has told the site
 * nothing, and asks again a minute later until it has one.
 */
export type SiteMeta = {
  name: string | null;
  icon: string | null;
  /** See SiteIconData.bleed. */
  bleed: boolean;
  /** True until the icon has been looked for with the page's own links (a better one may exist). */
  guessed: boolean;
  /** When the icon was last looked for. */
  at: number;
  /**
   * The looks in a row that reached no site although the phone was online, and when the last look that reached none was
   * made, online or not. None once a site has answered. `told`: counted by an app that tells the two apart (since
   * 2026-12-24); the count of one before may be all looks made offline, and starts anew.
   */
  missed?: { n: number; at: number; told?: true };
  /**
   * 2: the icon is a PNG the app wrote itself (audit R2-L3). An icon kept before that is not shown. 3 (since
   * 2026-12-17): written by an app that tells a look that reached no site from one the site answered. A kept entry
   * before 3 with no icon may come from a look made offline: it is read as never looked for, and looked for once more.
   */
  v?: 2 | 3;
};

const INDEX = 'site.v1.index';
const key = (origin: string) => `site.v1:${origin}`;
const DAY = 86_400_000;
/** From the site's own page, look again after a week (whether an icon was found or not). */
const FRESH = 7 * DAY;
const MAX_SITES = 60;
/**
 * After looks that reached no site, the least time before a bookmark's next, by how many there were in a row with the
 * phone online: a site that keeps silent on purpose would learn the owner's IP address and the time at every look at
 * the browser's home. Soon again at first, then as seldom as any site (audit A4-L43, D29). Looks made with the phone
 * offline count for nothing: the next may come after the first of these.
 */
const RETRY_WAITS = [60_000, 600_000, 3_600_000, DAY, FRESH];

const cache = new Map<string, SiteMeta | null>();
const listeners = new Set<() => void>();
let version = 0;
const inFlight = new Map<string, Promise<void>>();

function parseMissed(v: unknown): SiteMeta['missed'] {
  const m = v as SiteMeta['missed'] | null;
  return m && Number.isSafeInteger(m.n) && m.n >= 0 && Number.isFinite(m.at) ? { n: m.told === true ? m.n : 0, at: m.at, told: true } : undefined;
}

function parse(raw: string | null): SiteMeta | null {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<SiteMeta>) : null;
    if (!v || typeof v !== 'object') return null;
    // Only a PNG of the app's own making ever reaches the phone's decoder (audit R2-L3). An icon kept before is the
    // site's own file (GIF, WebP and BMP among them): it is dropped, and looked for again as never before.
    const ours = (v.v === 2 || v.v === 3) && typeof v.icon === 'string' && v.icon.startsWith(ICON_PREFIX) && /^[A-Za-z0-9+/=]+$/.test(v.icon.slice(ICON_PREFIX.length));
    const icon = ours ? (v.icon as string) : null;
    const dropped = !ours && typeof v.icon === 'string';
    // No icon, kept by an app from before 2026-12-17: the look may have been made offline, which that app counted as
    // made all the same (a bookmark then never looked again). Looked for once more; what that look writes is a 3.
    const stale = v.v !== 3 && !icon;
    const at = dropped || stale ? 0 : typeof v.at === 'number' ? v.at : 0;
    return { name: cleanName(v.name), icon, bleed: v.bleed === true && !!icon, guessed: dropped || v.guessed !== false, at, missed: parseMissed(v.missed), v: 3 };
  } catch {
    return null;
  }
}

function index(): string[] {
  try {
    const v: unknown = JSON.parse(appDriver().get(INDEX) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function getSiteMeta(origin: string): SiteMeta | null {
  if (!cache.has(origin)) cache.set(origin, parse(appDriver().get(key(origin))));
  return cache.get(origin) ?? null;
}

function setSiteMeta(origin: string, meta: SiteMeta) {
  const d = appDriver();
  d.set(key(origin), JSON.stringify(meta));
  cache.set(origin, meta);
  const list = index();
  if (!list.includes(origin)) {
    // Oldest out first, so the table cannot grow without end.
    const next = [...list, origin];
    for (const old of next.splice(0, Math.max(0, next.length - MAX_SITES))) {
      d.delete(key(old));
      cache.delete(old);
    }
    d.set(INDEX, JSON.stringify(next));
  }
  version++;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The kept name and icon of the site at `url` (any page of it), or null. */
export function useSiteMeta(url: string): SiteMeta | null {
  const origin = originOf(url);
  return useSyncExternalStore(
    subscribe,
    () => (origin ? getSiteMeta(origin) : null),
    () => null,
  );
}

/**
 * For a list that needs several sites at once: re-renders when anything
 * kept here changes, and gives `getSiteMeta` to read with.
 */
export function useSiteMetaReader(): (url: string) => SiteMeta | null {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  return (url) => {
    const origin = originOf(url);
    return origin ? getSiteMeta(origin) : null;
  };
}

/** Keeps the name a site gave for itself. */
export function rememberSiteName(origin: string, name: string | null) {
  const m = getSiteMeta(origin);
  if (!name || m?.name === name) return;
  setSiteMeta(origin, { name, icon: m?.icon ?? null, bleed: m?.bleed ?? false, guessed: m?.guessed ?? true, at: m?.at ?? 0, missed: m?.missed, v: 3 });
}

/**
 * Looks for the site's icon and keeps it, unless that was done recently.
 * `links` are the page's own icon links: given (an empty list too) only
 * while the site's page is open, which may look again after a week, or at
 * once when the page knows better places than the usual two. Without
 * them (a bookmark's tile) only a site never looked for is looked for:
 * nothing is fetched again for a tile, found or not (audit R2-L11).
 * A look in which no site answered at all (offline, no such name, no
 * answer in time) is put back as not made, and may be made again after
 * a wait: from the site's page, which is in touch with it anyway, a
 * minute; from a tile, longer each time the phone was online (RETRY_WAITS). Never throws. `source`: the tab whose page asked, which
 * holds a few of the downloads at most (audit A2-L7).
 */
export function refreshSiteIcon(origin: string, links?: IconLink[], now: number = Date.now(), source?: DownloadSource): Promise<void> {
  const known = getSiteMeta(origin);
  const age = now - (known?.at ?? 0);
  const fromPage = links !== undefined;
  const due = !known?.at || (fromPage && (age > FRESH || (links.length > 0 && known.guessed)));
  if (!due) return Promise.resolve();
  const running = inFlight.get(origin);
  if (running) return running;
  const missed = known?.missed;
  const wait = missed ? RETRY_WAITS[fromPage ? 0 : Math.max(0, Math.min(missed.n, RETRY_WAITS.length) - 1)] : 0;
  if (missed && Math.abs(now - missed.at) < wait) return Promise.resolve();
  const job = (async () => {
    const guessed = !links?.length && (known?.guessed ?? true);
    // Marked as looked for before anything is fetched: a look that brings the app down is not made again at every
    // start, nor every time a tile of the site is drawn (audit R2-L6). The old icon stays when nothing better is found.
    const before = getSiteMeta(origin);
    setSiteMeta(origin, { name: before?.name ?? null, icon: before?.icon ?? null, bleed: before?.bleed ?? false, guessed, at: now, missed: before?.missed, v: 3 });
    let found: { uri: string; bleed: boolean } | null = null;
    let reached = false;
    for (const url of iconCandidates(origin, links)) {
      const got = await downloadImageResult(url, { maxBytes: MAX_ICON_BYTES, source });
      reached ||= !got.unreached;
      found = got.bytes ? describeIcon(got.bytes) : null;
      if (found) break;
    }
    const m = getSiteMeta(origin);
    if (!found && !reached) {
      // No site answered at all (the phone offline, most likely): the look is put back as not made, so the bookmark
      // asks again when next shown. Only now, once every download has come back: a look that brings the app down
      // stays marked (R2-L6).
      const n = before?.missed?.n ?? 0;
      setSiteMeta(origin, { name: m?.name ?? null, icon: m?.icon ?? null, bleed: m?.bleed ?? false, guessed: before?.guessed ?? true, at: before?.at ?? 0, missed: { n, at: now, told: true }, v: 3 });
      // The phone was online after all: it was the site that did not answer, and the next look waits longer (A4-L43).
      if (await phoneOnline()) {
        const back = getSiteMeta(origin);
        if (back?.missed) setSiteMeta(origin, { ...back, missed: { n: n + 1, at: now, told: true } });
      }
      return;
    }
    if (!found) {
      if (m?.missed) setSiteMeta(origin, { ...m, missed: undefined });
      return;
    }
    setSiteMeta(origin, { name: m?.name ?? null, icon: found.uri, bleed: found.bleed, guessed, at: now, v: 3 });
  })()
    .catch(() => {})
    .finally(() => inFlight.delete(origin));
  inFlight.set(origin, job);
  return job;
}
