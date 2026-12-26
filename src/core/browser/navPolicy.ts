import { msg } from '@/i18n';

import { parseWebUrl } from './siteUrl';

/**
 * Where a page may go, decided by EthPay for every navigation, top frame or not (audit L6). The WebViews pass
 * originWhitelist ['*'], so the library never hands a URL to Linking on its own; everything that is not loaded is
 * decided here. Android does not say whether a tap led to it, so a tap opens nothing either.
 */
export type NavWhy = 'own-app' | 'other-app' | 'userinfo' | 'bad-url' | 'data-top' | 'blob-top';
export type NavDecision = { load: true } | { load: false; why: NavWhy; scheme: string };

/** The schemes that open EthPay itself (and its dev client). Never from a page. */
const OWN = new Set(['ethpay', 'exp+ethpay', 'exp', 'exps', 'expo']);
/** Never, not even after a question: they can aim at any app component, run script, or read local files. */
const NEVER = new Set(['intent', 'javascript', 'file', 'content', 'android-app', 'vbscript']);

export function decideNav(r: { url: string; isTopFrame?: boolean }): NavDecision {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(r.url)?.[1]?.toLowerCase() ?? '';
  if (scheme === 'http' || scheme === 'https') {
    const p = parseWebUrl(r.url);
    return p.ok ? { load: true } : { load: false, why: p.reason === 'userinfo' ? 'userinfo' : 'bad-url', scheme };
  }
  if (r.url === 'about:blank' || r.url === 'about:srcdoc') return { load: true };
  // Android does not send isTopFrame: taken as the top frame.
  const top = r.isTopFrame !== false;
  if (scheme === 'data') return top ? { load: false, why: 'data-top', scheme } : { load: true };
  if (scheme === 'blob') return top ? { load: false, why: 'blob-top', scheme } : { load: true };
  if (OWN.has(scheme)) return { load: false, why: 'own-app', scheme };
  return { load: false, why: NEVER.has(scheme) ? 'bad-url' : 'other-app', scheme };
}

/** Whether an address may be opened in a tab at all, when it is not a page that goes there: a plain web address (audit L6, M4). */
export function isOpenable(url: string): boolean {
  return /^https?:/i.test(url) && decideNav({ url }).load;
}

const USERINFO_TEXT = msg('ユーザー名の入ったアドレスは開けません');
const UNOPENED_TEXT = msg('このアドレスは開けません');

/**
 * What the owner is told about an address that is not opened (isOpenable). Whatever the reason, something is said for
 * one they asked for: the page from before stays in view, and must not be taken for the one they typed (audit A4-I3).
 */
export function refusalText(url: string): string {
  const d = decideNav({ url });
  return !d.load && d.why === 'userinfo' ? USERINFO_TEXT : UNOPENED_TEXT;
}

/** Another app a page may open after the owner says yes (D61): mail and phone only. */
const ASKABLE_APPS: Record<string, string> = { mailto: msg('メール'), tel: msg('電話') };

/**
 * The name of the app a scheme opens, if a page may ask for it (D61), else null. Its own names only: "constructor"
 * and the other names every object has are no app (audit A3-L12).
 */
export const askableApp = (scheme: string): string | null => (Object.hasOwn(ASKABLE_APPS, scheme) ? ASKABLE_APPS[scheme] : null);
