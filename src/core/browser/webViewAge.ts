/**
 * The notice that the phone's WebView is too old (the owner's decision of 2026-12-17). On Android the browser draws
 * its pages with the phone's own WebView, which is updated apart from the system, from the Play Store. One that has
 * not been updated for years breaks new sites without a word: on the owner's test phone (Android 11, WebView 90 last
 * updated in 2021) X's login is a white page and COINU's board throws "Application error". The notice says why, and
 * its button opens the WebView's page in the Play Store. iOS has nothing of this: WKWebView is part of the system.
 *
 * Everything here is pure; src/wallet/webViewAge.ts asks the phone and keeps when the notice was last shown.
 */

/**
 * Below this major version of Chromium the notice shows. X's login needs 94 at least (class static blocks, ES2022)
 * and uses features up to about 110; 110 (2023-02) is the safe line for today's sites.
 */
export const MIN_WEBVIEW_MAJOR = 110;

/** The notice shows at most once in this long, and only while the WebView is still old. */
export const NOTICE_GAP_MS = 24 * 60 * 60 * 1000;

/** The usual provider: Android System WebView. Opened in the store when the phone does not say which it is. */
export const DEFAULT_WEBVIEW_PACKAGE = 'com.google.android.webview';

/** What the phone says about its WebView (the guard module's webViewInfo); '' for what it could not read. */
export type WebViewInfo = { packageName?: string; versionName?: string; userAgent?: string };

/** The WebView as the notice needs it. */
export type WebViewAge = {
  /** Chromium's major version. */
  major: number;
  /** The version to show, as the WebView gives it ("90.0.4430.210"). */
  version: string;
  /** The package whose store page 「更新する」 opens. */
  packageName: string;
  /** The app's name in the store, as the notice names it. */
  appName: string;
};

/** Google's packages that carry Chromium's own version numbers (a vendor's WebView may number its own way). */
const CHROMIUM_NUMBERED = /^(com\.google\.android\.webview(\.(beta|dev|canary))?|com\.android\.chrome|com\.chrome\.(beta|dev|canary))$/;

/** An Android package name, as the store's address may carry it. */
const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

/** "Chrome/90.0.4430.210" in a user agent: the version, or null. */
export function chromeVersion(userAgent: string | null | undefined): string | null {
  const m = /\bChrome\/(\d+(?:\.\d+)*)/.exec(userAgent ?? '');
  return m ? m[1] : null;
}

/** The major version at the head of a version ("90.0.4430.210" → 90), or null. */
export function majorOf(version: string | null | undefined): number | null {
  const m = /^(\d{1,4})(?:\.|$)/.exec(version ?? '');
  return m ? Number(m[1]) : null;
}

/**
 * The WebView's version and provider, or null when it cannot be told. The version is read first from the user agent
 * the WebView sends ("Chrome/NN"): it is the engine's own, whoever made the package, and it is what sites see. Only
 * when that cannot be read is the package's version name used, and only for Google's packages, whose numbers are
 * Chromium's.
 */
export function readWebView(info: WebViewInfo | null | undefined): WebViewAge | null {
  if (!info) return null;
  const pkg = info.packageName && PACKAGE.test(info.packageName) && info.packageName.length <= 255 ? info.packageName : DEFAULT_WEBVIEW_PACKAGE;
  let version = chromeVersion(info.userAgent);
  if (!version && info.versionName && CHROMIUM_NUMBERED.test(pkg)) version = info.versionName.trim();
  const major = majorOf(version);
  if (!version || major === null || major < 1) return null;
  return { major, version, packageName: pkg, appName: storeName(pkg) };
}

/** The name the store shows for the package: Chrome when Chrome provides the WebView, else Android System WebView. */
export function storeName(pkg: string): string {
  return /^com\.(android\.chrome|chrome\.)/.test(pkg) ? 'Chrome' : 'Android System WebView';
}

/** Too old for today's sites. */
export function isWebViewOld(age: WebViewAge | null): age is WebViewAge {
  return !!age && age.major < MIN_WEBVIEW_MAJOR;
}

/** What is kept on the phone: when the notice was last shown (0: never). */
export type OldNoticeState = { shownAt: number };

export function parseOldNoticeState(raw: string | null): OldNoticeState {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<OldNoticeState>) : null;
    return { shownAt: v && typeof v.shownAt === 'number' && Number.isFinite(v.shownAt) && v.shownAt > 0 ? v.shownAt : 0 };
  } catch {
    return { shownAt: 0 };
  }
}

/**
 * The notice may be shown again: never shown, or shown a day or more ago. A clock set back by more than a day counts
 * as a day gone, so that a time kept from the future does not hide it for good.
 */
export function noticeDue(state: OldNoticeState, now: number): boolean {
  return !state.shownAt || Math.abs(now - state.shownAt) >= NOTICE_GAP_MS;
}

/** Where 「更新する」 goes: the Play Store app, and its web page when no app takes the first. */
export function storeLinks(pkg: string): { app: string; web: string } {
  const id = PACKAGE.test(pkg) && pkg.length <= 255 ? pkg : DEFAULT_WEBVIEW_PACKAGE;
  return { app: `market://details?id=${id}`, web: `https://play.google.com/store/apps/details?id=${id}` };
}
