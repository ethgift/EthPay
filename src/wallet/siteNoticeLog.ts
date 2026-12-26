import { MAX_NOTICE_BODY, MAX_NOTICE_TITLE, cleanText, mayNotifyOrigin, noticeSpeaksAsWallet } from '@/core/provider/siteNotify';
import { originOf } from '@/core/provider/sites';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';

/**
 * The notices sites put on the app's screen, kept to look back on (audit L27; 設定 › 通知を許可したサイト ›
 * お知らせの履歴): on this phone only, in the app's database, newest first, at most LOG_MAX of them and none older
 * than LOG_DAYS days. What a site wrote is kept as the notice showed it (plain text, cut to the same lengths), and is
 * checked again when it is read back.
 */
export type LoggedNotice = {
  id: string;
  origin: string;
  /** The page that sent it, and the tab it was in (tapping the row opens it, as tapping the notice did). */
  url: string;
  tab: string;
  title: string;
  body: string;
  at: number;
};

export const LOG_MAX = 200;
export const LOG_DAYS = 30;
const KEEP_MS = LOG_DAYS * 86_400_000;
const MAX_URL = 2048;
const MAX_TAB = 100;

const recent = (at: number, now: number) => at > now - KEEP_MS && at <= now + 60_000;

function parseOne(raw: unknown): LoggedNotice | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Partial<Record<keyof LoggedNotice, unknown>>;
  if (typeof v.id !== 'string' || v.id.length > 64) return null;
  if (typeof v.origin !== 'string' || !mayNotifyOrigin(v.origin)) return null;
  if (typeof v.url !== 'string' || v.url.length > MAX_URL || originOf(v.url) !== v.origin) return null;
  if (typeof v.at !== 'number' || !Number.isFinite(v.at)) return null;
  const title = cleanText(v.title, MAX_NOTICE_TITLE);
  const body = cleanText(v.body, MAX_NOTICE_BODY);
  if (!title || noticeSpeaksAsWallet(title, body)) return null;
  return { id: v.id, origin: v.origin, url: v.url, tab: typeof v.tab === 'string' ? v.tab.slice(0, MAX_TAB) : '', title, body, at: v.at };
}

/** What was kept, as it may be shown: well formed, within the days kept, newest first, no more than LOG_MAX. */
export function parseNoticeLog(raw: string | null, now: number = Date.now()): LoggedNotice[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v
      .map(parseOne)
      .filter((x): x is LoggedNotice => !!x && recent(x.at, now))
      .sort((a, b) => b.at - a.at)
      .slice(0, LOG_MAX);
  } catch {
    return [];
  }
}

/** The list with one more notice, newest first, the old and the too many let go. */
export function withNotice(list: LoggedNotice[], n: LoggedNotice, now: number): LoggedNotice[] {
  return [n, ...list].filter((x) => recent(x.at, now)).slice(0, LOG_MAX);
}

let store: JsonStore<LoggedNotice[]> | null = null;
export function getNoticeLogStore(): JsonStore<LoggedNotice[]> {
  if (!store) store = createJsonStore(appDriver(), 'siteNoticeLog.v1', (raw) => parseNoticeLog(raw));
  return store;
}

let seq = 0;

/** Keeps a notice that was put on the screen (or held to be, while a sheet is up). Never throws. */
export function logSiteNotice(n: Omit<LoggedNotice, 'id' | 'at'>, now: number = Date.now()): void {
  // A page whose address is too long to keep (an iPhone hands it over whole): the notice is kept with the site's front
  // page in its place, or a page could show words that leave no trace here (audit A4-I93).
  const url = n.url.length > MAX_URL && originOf(n.url) === n.origin ? `${n.origin}/` : n.url;
  const entry = parseOne({ ...n, url, id: `${now.toString(36)}-${(++seq).toString(36)}`, at: now });
  if (!entry) return;
  try {
    getNoticeLogStore().update((list) => withNotice(list, entry, now));
  } catch {
    // Not kept: the notice itself was still shown.
  }
}

/** All of it forgotten (［すべて消す］, after the owner said yes). */
export function clearNoticeLog(): void {
  getNoticeLogStore().update(() => []);
}

/** For tests: read again from the database. */
export function resetNoticeLog(): void {
  store = null;
  seq = 0;
}
