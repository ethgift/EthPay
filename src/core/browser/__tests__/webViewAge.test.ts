/**
 * The notice that the phone's WebView is too old (core/browser/webViewAge, the owner's decision of 2026-12-17): how
 * its version is read, the line it is held to, the once-a-day rule, and where 「更新する」 goes.
 */
import {
  DEFAULT_WEBVIEW_PACKAGE,
  MIN_WEBVIEW_MAJOR,
  NOTICE_GAP_MS,
  chromeVersion,
  isWebViewOld,
  majorOf,
  noticeDue,
  parseOldNoticeState,
  readWebView,
  storeLinks,
} from '../webViewAge';

/** The owner's test phone (Ulefone Note 6P, Android 11): WebView 90, last updated in 2021. */
const OLD_UA =
  'Mozilla/5.0 (Linux; Android 11; Note 6P Build/RP1A.200720.011; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/90.0.4430.210 Mobile Safari/537.36';
const NEW_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A.240205.004; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36';

describe('reading the version', () => {
  it('takes Chrome/NN from the user agent', () => {
    expect(chromeVersion(OLD_UA)).toBe('90.0.4430.210');
    expect(chromeVersion(NEW_UA)).toBe('131.0.6778.135');
    expect(chromeVersion('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148')).toBeNull();
    expect(chromeVersion('')).toBeNull();
    expect(chromeVersion(undefined)).toBeNull();
    // Not a word that only ends in Chrome.
    expect(chromeVersion('NotChrome/120.0')).toBeNull();
  });

  it('takes the major version from the head', () => {
    expect(majorOf('90.0.4430.210')).toBe(90);
    expect(majorOf('131')).toBe(131);
    expect(majorOf('v90.0')).toBeNull();
    expect(majorOf('')).toBeNull();
    expect(majorOf(null)).toBeNull();
  });

  it('prefers the user agent to the package version name', () => {
    expect(readWebView({ packageName: 'com.google.android.webview', versionName: '131.0.6778.135', userAgent: OLD_UA })).toEqual({
      major: 90,
      version: '90.0.4430.210',
      packageName: 'com.google.android.webview',
      appName: 'Android System WebView',
    });
  });

  it('falls back to the version name only for Google’s packages, whose numbers are Chromium’s', () => {
    expect(readWebView({ packageName: 'com.google.android.webview', versionName: '90.0.4430.210', userAgent: '' })?.major).toBe(90);
    expect(readWebView({ packageName: 'com.android.chrome', versionName: '95.0.4638.74', userAgent: '' })?.major).toBe(95);
    expect(readWebView({ packageName: 'com.google.android.webview.beta', versionName: '100.0.1', userAgent: '' })?.major).toBe(100);
    // A vendor's WebView numbers its own way: its version name says nothing of the engine.
    expect(readWebView({ packageName: 'com.huawei.webview', versionName: '12.0.4.302', userAgent: '' })).toBeNull();
    // …but its user agent does.
    expect(readWebView({ packageName: 'com.huawei.webview', versionName: '12.0.4.302', userAgent: OLD_UA })?.major).toBe(90);
  });

  it('names the provider, and uses the usual WebView when the package cannot be read', () => {
    expect(readWebView({ packageName: 'com.android.chrome', versionName: '', userAgent: OLD_UA })).toMatchObject({ packageName: 'com.android.chrome', appName: 'Chrome' });
    expect(readWebView({ packageName: '', versionName: '', userAgent: OLD_UA })).toMatchObject({ packageName: DEFAULT_WEBVIEW_PACKAGE, appName: 'Android System WebView' });
    expect(readWebView({ packageName: 'com.x&id=evil', versionName: '', userAgent: OLD_UA })?.packageName).toBe(DEFAULT_WEBVIEW_PACKAGE);
  });

  it('tells nothing when nothing can be read', () => {
    expect(readWebView(null)).toBeNull();
    expect(readWebView({ packageName: '', versionName: '', userAgent: '' })).toBeNull();
  });
});

describe('the line', () => {
  it('is 110, kept in one constant', () => {
    expect(MIN_WEBVIEW_MAJOR).toBe(110);
  });

  it('calls a WebView old below 110 only', () => {
    const at = (major: number) => ({ major, version: `${major}.0`, packageName: DEFAULT_WEBVIEW_PACKAGE, appName: 'Android System WebView' });
    expect(isWebViewOld(at(90))).toBe(true);
    expect(isWebViewOld(at(109))).toBe(true);
    expect(isWebViewOld(at(110))).toBe(false);
    expect(isWebViewOld(at(131))).toBe(false);
    expect(isWebViewOld(null)).toBe(false);
  });
});

describe('once a day', () => {
  const now = Date.UTC(2026, 11, 17, 12);

  it('is due when never shown, and again a day after', () => {
    expect(noticeDue({ shownAt: 0 }, now)).toBe(true);
    expect(noticeDue({ shownAt: now }, now)).toBe(false);
    expect(noticeDue({ shownAt: now - NOTICE_GAP_MS + 1 }, now)).toBe(false);
    expect(noticeDue({ shownAt: now - NOTICE_GAP_MS }, now)).toBe(true);
    expect(NOTICE_GAP_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('is not hidden for good by a time kept from the future', () => {
    expect(noticeDue({ shownAt: now + 60_000 }, now)).toBe(false);
    expect(noticeDue({ shownAt: now + NOTICE_GAP_MS }, now)).toBe(true);
  });

  it('reads what is kept, and nothing broken', () => {
    expect(parseOldNoticeState(JSON.stringify({ shownAt: now }))).toEqual({ shownAt: now });
    expect(parseOldNoticeState(null)).toEqual({ shownAt: 0 });
    expect(parseOldNoticeState('{')).toEqual({ shownAt: 0 });
    expect(parseOldNoticeState(JSON.stringify({ shownAt: 'x' }))).toEqual({ shownAt: 0 });
    expect(parseOldNoticeState(JSON.stringify({ shownAt: -5 }))).toEqual({ shownAt: 0 });
  });
});

describe('where 「更新する」 goes', () => {
  it('opens the provider’s page in the Play Store app, with the web page as the fallback', () => {
    expect(storeLinks('com.google.android.webview')).toEqual({
      app: 'market://details?id=com.google.android.webview',
      web: 'https://play.google.com/store/apps/details?id=com.google.android.webview',
    });
    expect(storeLinks('com.android.chrome').app).toBe('market://details?id=com.android.chrome');
  });

  it('never puts anything but a package name in the address', () => {
    expect(storeLinks('a&b=c').app).toBe(`market://details?id=${DEFAULT_WEBVIEW_PACKAGE}`);
    expect(storeLinks('').web).toBe(`https://play.google.com/store/apps/details?id=${DEFAULT_WEBVIEW_PACKAGE}`);
  });
});
