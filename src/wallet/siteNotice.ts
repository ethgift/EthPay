import { useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

import { whenLocked } from './lockSignal';
import { registerHeld } from './registerHeld';

/**
 * A site's notices on the app's screen (a chat message from a page that
 * is not the one being looked at), beside the wallet's own (txNotice).
 * Drawn by the same layer, at the top right; tapping one brings the
 * site's page to the front (docs/SITE_NOTIFY.md, docs/SCREENS.md 2-6).
 *
 * This holds only what is on screen now, and what waits for a sheet or a
 * screen to go. While a site's request or the PIN sheet is up (audit L27:
 * a notice could be dressed as part of it), or the lock screen or a screen
 * where the PIN is chosen or changed (A2-L29), nothing of a site is shown
 * over it; nor during Face ID / the fingerprint, until a site's request has
 * its answer, or while a site's ask to open another app is up (audit
 * A2-L44). Each site's newest waits, and comes when the last of these has
 * gone. The notices shown are also kept in siteNoticeLog.
 *
 * When the wallet locks, every site notice on screen or waiting is dropped
 * (audit A2-L29, D109): none comes on the lock screen or after the unlock,
 * where it would look like the unlock's next step. So is what a site's
 * request held when the browser goes with the request still up. Each of
 * them is still in the history (siteNoticeLog, written as it was taken).
 */

export type SiteNotice = {
  key: string;
  origin: string;
  /** The page that sent it, and the tab it is in. */
  url: string;
  tab: string;
  title: string;
  body: string;
};

/** How long a site's notice stays, in ms: there are words to read. */
export const SITE_NOTICE_STAYS = 6000;
/** A site is heard at most this often, in ms; what it sends sooner is not shown. */
export const SITE_NOTICE_EVERY = 1500;
/** At most this many sites' notices at once; the oldest gives way. Each site has one: its newest. */
const MAX_NOTICES = 2;

let notices: SiteNotice[] = [];
/** Held back while anything holds them (holders): each site's newest, at most MAX_NOTICES, oldest first. */
let waiting: SiteNotice[] = [];
/**
 * What holds site notices back now: the sheets and screens up that they must not cover (L27; the lock and PIN screens,
 * A2-L29), and confirmations under way (A2-L44).
 */
const holders = new Set<string>();
/** Told when the first of them comes and when the last has gone (useSiteNoticesHeld). */
const holdListeners = new Set<() => void>();
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const heard = new Map<string, number>();
let seq = 0;

function set(next: SiteNotice[]) {
  notices = next;
  for (const l of [...listeners]) l();
}

function forget(key: string): void {
  const timer = timers.get(key);
  if (timer) clearTimeout(timer);
  timers.delete(key);
}

/** Each site's newest, the last MAX_NOTICES of them, with `n` as the newest. */
const withNewest = (list: SiteNotice[], n: SiteNotice) => [...list.filter((x) => x.origin !== n.origin), n].slice(-MAX_NOTICES);

function show(n: SiteNotice): void {
  const next = withNewest(notices, n);
  for (const gone of notices.filter((x) => !next.includes(x))) forget(gone.key);
  set(next);
  timers.set(
    n.key,
    setTimeout(() => dropSiteNotice(n.key), SITE_NOTICE_STAYS),
  );
}

/**
 * Shows a site's notice, or keeps it until nothing holds notices back; false when the site has just been heard and
 * this one is let go.
 */
export function pushSiteNotice(n: Omit<SiteNotice, 'key'>, now: number = Date.now()): boolean {
  // Either way round: a clock set back would keep the site unheard until it catches up (audit A4-I197).
  if (Math.abs(now - (heard.get(n.origin) ?? -Infinity)) < SITE_NOTICE_EVERY) return false;
  heard.set(n.origin, now);
  const notice = { ...n, key: `site-${++seq}` };
  if (holders.size) waiting = withNewest(waiting, notice);
  else show(notice);
  return true;
}

/**
 * A sheet or screen that site notices must not cover is up, or a confirmation is under way: those on screen wait with
 * the rest until it has gone.
 */
export function holdSiteNotices(holder: string): void {
  if (holders.has(holder)) return;
  holders.add(holder);
  if (holders.size === 1) for (const l of [...holdListeners]) l();
  if (!notices.length) return;
  for (const n of notices) {
    forget(n.key);
    waiting = withNewest(waiting, n);
  }
  set([]);
}

/**
 * That sheet or screen has gone, or that confirmation has its answer: when it was the last, what waited is shown, each
 * site's newest. `drop`: what waits is dropped instead, shown neither now nor later (D109).
 */
export function releaseSiteNotices(holder: string, drop = false): void {
  if (!holders.delete(holder)) return;
  if (drop) waiting = [];
  if (holders.size) return;
  for (const l of [...holdListeners]) l();
  const next = waiting;
  waiting = [];
  for (const n of next) show(n);
}

const subscribeHold = (l: () => void) => {
  holdListeners.add(l);
  return () => {
    holdListeners.delete(l);
  };
};
const isHeld = () => holders.size > 0;

/**
 * Whether anything holds site notices back now, asked outside of drawing: on an iPhone, a site's timer comes with no
 * banner either then (audit A4-L66, phoneNotice), and a page's ask to open another app is dropped (audit A4-I114).
 */
export const siteNoticesHeld = (): boolean => isHeld();

/** Whether anything holds site notices back now: no window a page opens by itself is shown then either (audit A4-M5). */
export function useSiteNoticesHeld(): boolean {
  return useSyncExternalStore(subscribeHold, isHeld, isHeld);
}

/**
 * Holds site notices back while `active`: a site's request sheet, the PIN sheet (audit L27); the lock screen, the
 * first-run PIN screen and the change-PIN screen (A2-L29); a site's request until it has its answer, a site's ask to
 * open another app (A2-L44); every sheet of the wallet and the transaction card (D120).
 * `dropAtUnmount`: when the component goes while it holds them (the browser closing with a site's request up), what
 * waits is dropped, not shown (D109). Let go while the component stays, it is shown as usual.
 */
export function useHoldSiteNotices(active: boolean, opts: { dropAtUnmount?: boolean } = {}): void {
  const holder = useId();
  const drop = !!opts.dropAtUnmount;
  // Set as the component goes: this effect is before the holding one, so its clean-up runs first.
  const going = useRef(false);
  useLayoutEffect(() => {
    going.current = false;
    return () => {
      going.current = true;
    };
  }, []);
  // Before the sheet is first drawn, so no notice is ever drawn over it.
  useLayoutEffect(() => {
    if (!active) return;
    holdSiteNotices(holder);
    return () => releaseSiteNotices(holder, drop && going.current);
  }, [active, holder, drop]);
}

export function dropSiteNotice(key: string): void {
  forget(key);
  if (notices.some((n) => n.key === key)) set(notices.filter((n) => n.key !== key));
}

/**
 * Takes away every site's notice on screen and waiting (audit A2-L29, D109): the wallet has locked. They stay in the
 * history (siteNoticeLog). What holds them back stays as it is.
 */
export function dropAllSiteNotices(): void {
  waiting = [];
  for (const n of notices) forget(n.key);
  if (notices.length) set([]);
}
whenLocked(dropAllSiteNotices);

/** Takes away what a site has on screen now, or waiting: its leave to notify was taken back (audit L24). */
export function dropSiteNoticesOf(origin: string): void {
  waiting = waiting.filter((x) => x.origin !== origin);
  for (const n of notices.filter((x) => x.origin === origin)) dropSiteNotice(n.key);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const get = () => notices;

export const currentSiteNotices = (): SiteNotice[] => notices;

export function useSiteNotices(): SiteNotice[] {
  return useSyncExternalStore(subscribe, get, get);
}

/**
 * The way to a site's page: given by the browser while it is up, else by the app's root (which opens the browser).
 * `busy`: it must not be disturbed now (a request is waiting for an answer).
 */
type Where = { url: string; tab?: string };
type Opener = { busy: () => boolean; show: (where: Where) => void };
let browser: Opener | null = null;
let root: Opener | null = null;
export function setSiteOpener(from: 'browser' | 'root', opener: Opener | null): void {
  if (from === 'browser') browser = opener;
  else root = opener;
}

/** Brings a site's page to the front: its tab if it is still open, else a tab of its own. Not at a held register (audit A4-L81). */
export function openSite(where: Where, opts: { closeSheet?: () => void } = {}): void {
  if (registerHeld()) return;
  const go = browser ?? root;
  if (!go || go.busy()) return;
  opts.closeSheet?.();
  go.show(where);
}

/** For tests: nothing on screen, nobody listening. */
export function resetSiteNotice(): void {
  for (const key of [...timers.keys()]) forget(key);
  heard.clear();
  waiting = [];
  holders.clear();
  for (const l of [...holdListeners]) l();
  browser = null;
  root = null;
  set([]);
}
