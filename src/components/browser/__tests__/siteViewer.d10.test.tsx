/**
 * 「URLを開いて確認する」 (components/browser/SiteViewer; the owner's decision D10 of 2026-12-24, audit A4-L5): a site
 * nobody has trusted yet, to look at only. It never meets the wallet, its bar names the page that has come, only web
 * pages open, and it is put away with ×, with Back, and by the lock.
 *
 * The real SiteViewer with the real react-native-webview JS of both phones; only the native view and the TurboModule
 * are stand-ins, and the native events are played as the patched library sends them (browserAndroidLoads.test.tsx):
 * Android tells of a page once it has come (onLoadingStart), of its end, and of a failed load as an end, an error and
 * then the coming of its own error page; an iPhone as a page is asked for, again with mainDocumentURL once it has come
 * (D115), and of a failed load only as an error: the page before stays.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking, Platform, StyleSheet } from 'react-native';

import { sheetGone, whenSheetsGone } from '@/components/motion/sheetsUp';
import type { TxRecord } from '@/core/activity/activity';
import { COVER_LIMIT } from '@/core/browser/pageShown';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme';
import { appDriver } from '@/wallet/appDriver';
import { tellLocked, tellOpened } from '@/wallet/lockSignal';
import { siteNoticesHeld } from '@/wallet/siteNotice';
import { pushNotice, resetTxNotice, setTxNavigator } from '@/wallet/txNotice';
import { resetWebViewAgeForTests } from '@/wallet/webViewAge';

import { SiteViewer } from '../SiteViewer';

const mockNative: { props: Record<string, unknown> | null; commands: string[] } = { props: null, commands: [] };
jest.mock('react-native-webview/src/RNCWebViewNativeComponent', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Native = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    React.useLayoutEffect(() => {
      mockNative.props = props;
    });
    React.useImperativeHandle(ref, () => ({ native: true }));
    return React.createElement(View, { testID: 'native-webview' });
  });
  Native.displayName = 'RNCWebView';
  const Commands = new Proxy({}, { get: (_t, name: string) => () => void mockNative.commands.push(name) });
  return { __esModule: true, default: Native, Commands };
});
const mockAnswer = jest.fn();
jest.mock('react-native-webview/src/NativeRNCWebViewModule', () => ({ __esModule: true, default: { shouldStartLoadWithLockIdentifier: (ok: boolean, id: number) => mockAnswer(ok, id) } }));
// The library's own component of the phone in use.
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { Platform: P } = jest.requireActual('react-native');
  const Android = jest.requireActual('react-native-webview/src/WebView.android').default;
  const Ios = jest.requireActual('react-native-webview/src/WebView.ios').default;
  const Own = React.forwardRef((props: object, ref: unknown) => React.createElement(P.OS === 'android' ? Android : Ios, { ...props, ref }));
  Own.displayName = 'WebView';
  return { __esModule: true, default: Own };
});
/** Whether the screen it was opened from is the one in front; `tell` says that this has changed. */
const mockPlace = { inFront: true, tell: () => {} };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useIsFocused: () => {
      const [inFront, set] = React.useState(mockPlace.inFront);
      React.useEffect(() => {
        mockPlace.tell = () => set(mockPlace.inFront);
      }, []);
      return inFront;
    },
    useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
  };
});
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
// The real Icon, with the names it is drawn with kept.
const mockIcons: string[] = [];
jest.mock('@/components/ui/Icon', () => {
  const real = jest.requireActual('@/components/ui/Icon');
  return { ...real, Icon: (p: { name: string }) => (mockIcons.push(p.name), real.Icon(p)) };
});
const UA = (major: number) => `Mozilla/5.0 (Linux; Android 11; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/${major}.0.1.2 Mobile Safari/537.36`;
const mockWebViewIs = { version: 140 };
jest.mock('../../../../modules/ethpay-guard', () => ({
  __esModule: true,
  default: { webViewInfo: async () => ({ packageName: 'com.google.android.webview', versionName: `${mockWebViewIs.version}.0.1.2`, userAgent: UA(mockWebViewIs.version) }) },
}));

const ONLY = '見るだけの画面です。ウォレットにはつながりません。';
const PLAIN = '通信が安全ではないサイトです。';
const NOT_OPENED = 'ページを開けませんでした';
const SITE = 'https://token.example/';
const NONE = { site: '', title: '', ok: '', cancel: '' };
// A public development address (Hardhat/Foundry), no real funds.
const TX: TxRecord = { id: 'tx1', network: 'ethereum', from: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', fn: 'approve', site: 'app.example', at: 1, state: 'failed', hashes: [] };

const closed = jest.fn();
const sheetClosed = jest.fn();
const open = async (url = SITE) => {
  await renderWithTheme(<SiteViewer url={url} onClose={closed} closeSheet={sheetClosed} />);
  await act(async () => {});
};
/** With the clock in the test's hands. */
const openTimed = (url = SITE) => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  return open(url);
};
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

type Fn = (x: unknown) => unknown;
const web = () => mockNative.props!;
/** A native event as the library makes it. */
const ev = (url: string, extra: Record<string, unknown> = {}) => {
  let prevented = false;
  return {
    nativeEvent: { url, loading: false, title: '', canGoBack: false, canGoForward: false, lockIdentifier: 0, ...extra },
    persist: () => {},
    isDefaultPrevented: () => prevented,
    preventDefault: () => {
      prevented = true;
    },
  };
};
const fire = (name: string, arg: unknown) => act(async () => void (web()[name] as Fn)(arg));
const android = () => Platform.OS === 'android';
/** iPhone: a page is asked for (a link, a redirect). Nothing has come yet. */
const askedFor = (url: string) => fire('onLoadingStart', ev(url, { loading: true, navigationType: 'click' }));
/** The page at `url` has come. */
const came = async (url: string, extra: Record<string, unknown> = {}) => {
  if (!android()) await askedFor(url);
  await fire('onLoadingStart', ev(url, { loading: true, ...(android() ? {} : { mainDocumentURL: url }), ...extra }));
  await fire('onLoadingFinish', ev(url, extra));
};
/** The load of `url` failed: on Android its error page has come too. `before`: the page an iPhone still shows. */
const failed = async (url: string, before = '') => {
  if (!android()) {
    await askedFor(url);
    return fire('onLoadingError', ev(before, { domain: 'NSURLErrorDomain', code: -1003, description: 'A server with the specified hostname could not be found.' }));
  }
  await fire('onLoadingFinish', ev(url, { canGoBack: !!before }));
  await fire('onLoadingError', ev(url, { code: -2, description: 'net::ERR_NAME_NOT_RESOLVED', canGoBack: !!before }));
  await fire('onLoadingStart', ev(url, { canGoBack: !!before }));
};
/** What the app answers when the page is to go to `url`. */
const mayGo = async (url: string, isTopFrame?: boolean) => {
  mockAnswer.mockClear();
  await fire('onShouldStartLoadWithRequest', ev(url, { lockIdentifier: 7, ...(isTopFrame === undefined ? {} : { isTopFrame }) }));
  expect(mockAnswer).toHaveBeenCalledTimes(1);
  expect(mockAnswer.mock.calls[0][1]).toBe(7);
  return mockAnswer.mock.calls[0][0] as boolean;
};
/** The site the bar names, or null while it names none. (Without the marks, not seen, that keep a line from ending at a hyphen.) */
const named = () =>
  screen.queryByTestId('viewer-site') ? `${screen.queryByTestId('site-sub')?.props.children ?? ''}${screen.getByTestId('site-registrable').props.children[0]}`.replaceAll('\u2060', '') : null;
const red = () => screen.queryByTestId('viewer-red')?.props.children ?? null;
type Json = { props?: Record<string, unknown>; children?: unknown[] | null } | string | null;
/** Android's Back goes to the window on top. */
const pressBack = () => {
  const windows: (() => void)[] = [];
  const walk = (n: Json | Json[]): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n === 'string') return;
    if (n.props?.onRequestClose) windows.push(n.props.onRequestClose as () => void);
    walk((n.children ?? []) as Json[]);
  };
  walk(screen.toJSON() as Json);
  return act(async () => windows.at(-1)!());
};
const pressClose = () => act(async () => void fireEvent.press(screen.getByLabelText('ブラウザを閉じる')));

let toPhone: jest.SpyInstance[];
beforeEach(() => {
  mockNative.props = null;
  mockNative.commands = [];
  mockIcons.length = 0;
  mockPlace.inFront = true;
  mockWebViewIs.version = 140;
  closed.mockClear();
  sheetClosed.mockClear();
  appDriver().set('webViewNotice.v1', JSON.stringify({ shownAt: 0 }));
  resetWebViewAgeForTests();
  toPhone = [jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never), jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(true)];
});
afterEach(() => {
  tellOpened();
  resetTxNotice();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe.each(['android', 'ios'] as const)('on %s', (os) => {
  beforeEach(() => void jest.replaceProperty(Platform, 'OS', os));

  it('nothing of the wallet is put into the page, and nothing it says is listened to', async () => {
    await open();
    const p = web();
    expect(p.newSource).toEqual({ uri: SITE });
    expect(Object.keys(p).filter((k) => /inject/i.test(k) && p[k] !== undefined && !/ForMainFrameOnly$/.test(k))).toEqual([]);
    expect(p.messagingEnabled).toBe(false);
    expect(p.hasOnOpenWindowEvent).toBe(false);
    expect(p.setSupportMultipleWindows).toBe(false);
    expect(p.mediaCapturePermissionGrantType).toBe('deny');
    expect(p.mediaPlaybackRequiresUserAction).toBe(true);
    // A download is only reported, and saved nowhere.
    expect(typeof p.onFileDownload).toBe('function');
    // The back swipe of an iPhone, which has no Back.
    expect(p.allowsBackForwardNavigationGestures).toBe(true);
  });

  it('says that it is for looking only; no lock, and no other sign of approval, before and after the page has come', async () => {
    await open();
    expect(screen.getAllByText(ONLY)).toHaveLength(1);
    await came(SITE);
    expect(screen.getAllByText(ONLY)).toHaveLength(1);
    expect(named()).toBe('token.example');
    expect(red()).toBeNull();
    expect(new Set(mockIcons)).toEqual(new Set(['close']));
  });

  it('names no site before a page has come, and then the one that has, not the one asked for', async () => {
    await open('https://token.example/old');
    expect(screen.getByTestId('viewer-cover').props.accessibilityLabel).toBe('読み込み中');
    expect(screen.queryByTestId('viewer-site')).toBeNull();
    expect(screen.queryByText(/token\.example/)).toBeNull();
    // The server sends it on.
    expect(await mayGo('https://www.elsewhere.example/', true)).toBe(true);
    await came('https://www.elsewhere.example/');
    expect(named()).toBe('www.elsewhere.example');
    expect(screen.queryByText(/token\.example/)).toBeNull();
    expect(screen.queryByTestId('viewer-cover')).toBeNull();
  });

  it('links to other sites are followed in the same view, and the bar says where one is', async () => {
    await open();
    await came(SITE);
    expect(await mayGo('https://chat.example/token', true)).toBe(true);
    // Not named while it is only asked for.
    if (os === 'ios') await askedFor('https://chat.example/token');
    expect(named()).toBe('token.example');
    await came('https://chat.example/token', { canGoBack: true });
    expect(named()).toBe('chat.example');
    expect(toPhone[0]).not.toHaveBeenCalled();
  });

  it('web pages load; an address with a user name and every other kind of address is refused, and never handed to the phone', async () => {
    await open();
    await came(SITE);
    for (const url of ['https://token.example/a?b=c#d', 'http://token.example/', 'https://other.example/', 'about:blank']) expect([url, await mayGo(url, true)]).toEqual([url, true]);
    const refused = [
      'https://token.example@evil.example/',
      'https://token.example\\@evil.example/',
      'intent://scan/#Intent;scheme=zxing;package=com.example;end',
      'market://details?id=com.example.app',
      'metamask://wc?uri=wc:1',
      'wc:7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9@2',
      'ethereum:0x5FbDB2315678afecb367f032d93F642f64180aa3',
      'ethpay://send',
      'mailto:info@token.example',
      'tel:0312345678',
      'javascript:alert(1)',
      'data:text/html,<h1>x</h1>',
      'blob:https://token.example/1',
      'file:///data/data/dev.ethpay.app/databases/x',
      'content://com.example/x',
      '',
    ];
    // Android does not say whether it is the top frame.
    for (const url of refused) expect([url, await mayGo(url, os === 'ios' ? true : undefined)]).toEqual([url, false]);
    expect(toPhone[0]).not.toHaveBeenCalled();
    expect(toPhone[1]).not.toHaveBeenCalled();
    // Without a word: the page is still there, and nothing is said.
    expect(named()).toBe('token.example');
    expect(red()).toBeNull();
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    expect(closed).not.toHaveBeenCalled();
  });

  it('a page over plain http has the one small red line of the wallet’s browser, and an https one after it has none', async () => {
    await open();
    await came('http://token.example/');
    expect(screen.getAllByText(PLAIN)).toHaveLength(1);
    expect(red()).toBe(PLAIN);
    expect(StyleSheet.flatten(screen.getByText(PLAIN).props.style)).toMatchObject({ color: light.danger, fontSize: 14, fontWeight: '700' });
    // Plain http alone does not make the name red, as on the address sheet.
    expect(StyleSheet.flatten(screen.getByTestId('site-registrable').props.style).color).toBe(light.ink);
    await came('https://token.example/');
    expect(screen.queryByText(PLAIN)).toBeNull();
  });

  it('a look-alike of a known site is said to be one, its name in red', async () => {
    await open('https://app-uniswap.org.secure-session-verify.com/');
    await came('https://app-uniswap.org.secure-session-verify.com/');
    // Its registrable domain large, the name it borrows small over it.
    expect(screen.getByTestId('site-sub').props.children).toBe('app-uniswap.org.');
    expect(named()).toBe('app-uniswap.org.secure-session-verify.com');
    expect(StyleSheet.flatten(screen.getByTestId('site-registrable').props.style).color).toBe(light.danger);
    expect(red()).toMatch(/uniswap\.org に似せたサイトかもしれません/);
    expect(new Set(mockIcons)).toEqual(new Set(['close']));
  });

  it('a long name stands there whole, on as many lines as it takes: its beginning may be what tells it from the real one', async () => {
    const long = 'claim-app-uniswap-org-token-airdrop.com';
    await open(`https://${long}/`);
    await came(`https://${long}/`);
    const name = screen.getByTestId('site-registrable');
    expect(name.props.numberOfLines).toBeUndefined();
    expect(named()).toBe(long);
    // No line of it ends at a hyphen, where the rest would read as a name of its own.
    expect(name.props.children[0].split('-').slice(1).every((x: string) => x.startsWith('\u2060'))).toBe(true);
  });

  it('a page without an address of a site is not named after the one before', async () => {
    await open();
    await came(SITE);
    await came('about:blank');
    expect(screen.queryByText(/token\.example/)).toBeNull();
    expect(screen.getByText('読めないアドレス')).toBeTruthy();
    expect(red()).toBeNull();
  });

  it('the first page does not come: the words of the wallet’s browser in its place, no name, and × still works', async () => {
    await open('https://down.example/');
    await failed('https://down.example/');
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
    expect(red()).toBeNull();
    expect(screen.queryByTestId('viewer-site')).toBeNull();
    expect(screen.queryByTestId('viewer-cover')).toBeNull();
    // Not the library's own page of the error, in English.
    expect(screen.queryByText(/Error loading page|Error Code|Domain:/)).toBeNull();
    await pressClose();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('an address that only leads on to another app or a store: that no page opened is said at once, in its place; nothing is handed to the phone', async () => {
    for (const to of ['tg://resolve?domain=token', 'intent://token#Intent;scheme=token;package=com.example;end', 'market://details?id=com.example.app', 'itms-apps://apps.apple.com/app/id1', 'https://token.example@evil.example/']) {
      await open();
      if (os === 'ios') await askedFor(SITE);
      expect([to, await mayGo(to, os === 'ios' ? true : undefined)]).toEqual([to, false]);
      // All that is told of a load broken off: its end, on Android. An iPhone tells nothing.
      if (os === 'android') await fire('onLoadingFinish', ev(to));
      expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
      expect(red()).toBeNull();
      expect(screen.queryByTestId('viewer-cover')).toBeNull();
      expect(screen.queryByTestId('viewer-site')).toBeNull();
      await screen.unmount();
    }
    expect(toPhone[0]).not.toHaveBeenCalled();
  });

  it('a page that comes and turns to its app at once (an invitation to a chat) is there to look at, and named', async () => {
    const chat = 'https://chat.example/token';
    const app = 'tg://resolve?domain=token';
    const there = () => {
      expect(named()).toBe('chat.example');
      expect(screen.queryByText(NOT_OPENED)).toBeNull();
    };
    await open(chat);
    // The handler the library has may still be the one made before the page came.
    const before = web().onShouldStartLoadWithRequest as Fn;
    await came(chat);
    expect(await mayGo(app, os === 'ios' ? true : undefined)).toBe(false);
    there();
    await act(async () => void before(ev(app, { lockIdentifier: 8 })));
    there();
    if (os === 'ios') return;
    // Android asks where a page may go by a shorter way than it tells that the page has come: told of after it, the
    // page, under the very address that was opened, is not taken for the phone's error page.
    await screen.unmount();
    await open(chat);
    expect(await mayGo(app)).toBe(false);
    await came(chat);
    there();
  });

  it('a first load that never tells how it ends: the cover goes after the browser’s 8 seconds; what is said stands in the line above, and nothing lies on the web view', async () => {
    // A server that does not answer, or answers with nothing. And an iPhone's own warning of a fraudulent site: WebKit
    // draws it in the web view, and goes on only once it is answered.
    await openTimed();
    if (os === 'ios') await askedFor(SITE);
    // What lies under the cover, unseen, takes no touch: that warning has buttons.
    expect(screen.getByTestId('viewer-cover').props.pointerEvents).toBeUndefined();
    await pass(COVER_LIMIT - 1);
    expect(screen.getByTestId('viewer-cover')).toBeTruthy();
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    await pass(1);
    expect(screen.queryByTestId('viewer-cover')).toBeNull();
    expect(red()).toBe(NOT_OPENED);
    // Once, in the line above; the web view is in view, for a screen reader too.
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
    expect(screen.getByTestId('native-webview')).toBeTruthy();
    expect(screen.queryByTestId('viewer-site')).toBeNull();
    // The page comes after all (a slow server; a warning the owner went past): shown and named as any other.
    await came(SITE);
    expect(named()).toBe('token.example');
    expect(red()).toBeNull();
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
  });

  it('the phone gives up on such a load later: said once, now in the page’s place', async () => {
    await openTimed();
    await pass(COVER_LIMIT);
    expect(red()).toBe(NOT_OPENED);
    await failed(SITE);
    expect(red()).toBeNull();
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
  });

  it('a page that has come in time is not said to be missing later', async () => {
    await openTimed();
    await pass(COVER_LIMIT - 1);
    await came(SITE);
    await pass(COVER_LIMIT * 2);
    expect(named()).toBe('token.example');
    expect(red()).toBeNull();
  });

  it('a file to save is refused: with no page to show, that is said; from a page, nothing is', async () => {
    await open('https://token.example/paper.zip');
    await fire('onFileDownload', { nativeEvent: { downloadUrl: 'https://token.example/paper.zip' } });
    expect(screen.getByText(NOT_OPENED)).toBeTruthy();
    await screen.unmount();
    await open();
    await came(SITE);
    await fire('onFileDownload', { nativeEvent: { downloadUrl: 'https://token.example/paper.zip' } });
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    expect(named()).toBe('token.example');
    expect(toPhone[0]).not.toHaveBeenCalled();
  });

  it('the page’s process ended: the words, no name, the web view that is of no more use taken out, and Back closes', async () => {
    await open();
    await came(SITE, { canGoBack: true });
    await fire(os === 'android' ? 'onRenderProcessGone' : 'onContentProcessDidTerminate', ev(SITE, { canGoBack: true, didCrash: true }));
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
    expect(screen.queryByTestId('viewer-site')).toBeNull();
    expect(screen.queryByTestId('native-webview', { includeHiddenElements: true })).toBeNull();
    await pressBack();
    expect(mockNative.commands).toEqual([]);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('× closes at once, also with pages to go back to; the sheet it was opened from stays', async () => {
    await open();
    await came('https://token.example/2', { canGoBack: true });
    await pressClose();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(sheetClosed).not.toHaveBeenCalled();
    expect(mockNative.commands).toEqual([]);
  });

  it('a page opens no window of its own (alert, confirm, prompt): one after another would keep × out of reach', async () => {
    await open();
    expect(web().pageDialogs).toEqual(NONE);
    await came(SITE);
    expect(web().pageDialogs).toEqual(NONE);
    await came('https://chat.example/', { canGoBack: true });
    expect(web().pageDialogs).toEqual(NONE);
  });

  it('a transaction that ends meanwhile is told of in this window; tapped, its notice puts away the view and the sheet it was opened from, and leads to the history', async () => {
    const history = jest.fn();
    setTxNavigator(history);
    await open();
    await came(SITE);
    await act(async () => pushNotice(TX));
    // (Beside what is said to be a dialog, as in every sheet: hidden from a screen reader, which has it read aloud.)
    const notice = screen.getByTestId('notice-tx1', { includeHiddenElements: true });
    expect(closed).not.toHaveBeenCalled();
    await act(async () => void fireEvent.press(notice));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(sheetClosed).toHaveBeenCalledTimes(1);
    expect(history).toHaveBeenCalledWith(TX);
  });

  it('goes when the wallet locks, and when another screen of the wallet comes', async () => {
    await open();
    await came(SITE);
    await act(async () => tellLocked());
    expect(closed).toHaveBeenCalledTimes(1);
    await screen.unmount();
    closed.mockClear();
    // A payment link opened from another app, say: its screen comes up under this window.
    await open();
    expect(closed).not.toHaveBeenCalled();
    mockPlace.inFront = false;
    await act(async () => mockPlace.tell());
    expect(closed).toHaveBeenCalledTimes(1);
    // Gone, it does not hear of a lock any more.
    await screen.unmount();
    closed.mockClear();
    await act(async () => tellLocked());
    expect(closed).not.toHaveBeenCalled();
  });

  it('an address the app does not open is not given to the web view: it is said', async () => {
    await open('https://token.example:99999/');
    expect(mockNative.props).toBeNull();
    expect(screen.getByText('このアドレスは開けません')).toBeTruthy();
    expect(screen.queryByTestId('viewer-cover')).toBeNull();
    await pressBack();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('the sites the owner is signed in to in the wallet’s browser stay signed in', () => {
  it('Android: the app’s one cookie store is left as it is, not emptied by incognito; what other companies put into the page gets no cookies', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await open();
    expect(web().incognito).toBe(false);
    expect(web().thirdPartyCookiesEnabled).toBe(false);
  });

  it('iPhone: a store of its own that keeps nothing, apart from the browser’s', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await open();
    expect(web().incognito).toBe(true);
  });
});

describe('Android’s Back', () => {
  beforeEach(() => void jest.replaceProperty(Platform, 'OS', 'android'));

  it('goes one page back while there is one, else closes', async () => {
    await open();
    // Nothing has come yet: a page that never does is left with Back too.
    await pressBack();
    expect(closed).toHaveBeenCalledTimes(1);
    closed.mockClear();
    await came(SITE);
    await came('https://token.example/2', { canGoBack: true });
    await pressBack();
    expect(mockNative.commands).toEqual(['goBack']);
    expect(closed).not.toHaveBeenCalled();
    await came(SITE, { canGoBack: false });
    await pressBack();
    expect(mockNative.commands).toEqual(['goBack']);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('a link that leads nowhere: the phone’s error page took the page’s place; Back brings the page and its name', async () => {
    await open();
    await came(SITE);
    await failed('https://down.example/', SITE);
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
    // The site that did not come is not named, nor the one before, which is not there.
    expect(screen.queryByTestId('viewer-site')).toBeNull();
    expect(screen.queryByText(/Error loading page/)).toBeNull();
    await pressBack();
    expect(mockNative.commands).toEqual(['goBack']);
    await came(SITE);
    expect(named()).toBe('token.example');
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    // The same address, which failed before, comes the next time.
    await came('https://down.example/', { canGoBack: true });
    expect(named()).toBe('down.example');
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
  });

  it('a failed load that puts no error page there (a bad certificate) leaves the page before, with its name, and says so', async () => {
    await open();
    await came(SITE);
    await fire('onLoadingFinish', ev('https://bad-cert.example/'));
    expect(named()).toBe('token.example');
    await fire('onLoadingError', ev('https://bad-cert.example/', { code: 3, description: 'SSL error: The certificate authority is not trusted' }));
    expect(named()).toBe('token.example');
    expect(red()).toBe(NOT_OPENED);
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
    await came('https://token.example/2', { canGoBack: true });
    expect(red()).toBeNull();
  });
});

it('iPhone: a link that leads nowhere leaves the page before, with its name; that it did not open is said until the next one is asked for', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await open();
  await came('http://token.example/');
  await failed('https://down.example/', 'http://token.example/');
  expect(named()).toBe('token.example');
  expect(red()).toBe(`${PLAIN}\n${NOT_OPENED}`);
  expect(screen.queryByText(/Error loading page/)).toBeNull();
  await askedFor('https://chat.example/');
  expect(red()).toBe(PLAIN);
});

it('an old WebView is warned of as in the wallet’s browser, and the page opens all the same', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockWebViewIs.version = 90;
  await open();
  expect(screen.getByText('WebView が古くなっています')).toBeTruthy();
  await came(SITE);
  expect(named()).toBe('token.example');
  await act(async () => void fireEvent.press(screen.getByLabelText('あとで')));
  expect(screen.queryByText('WebView が古くなっています')).toBeNull();
});

it('while it is up, sites’ notices wait, and so does a sheet on an iPhone', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  expect(siteNoticesHeld()).toBe(false);
  await open();
  expect(siteNoticesHeld()).toBe(true);
  const comes = jest.fn();
  const callOff = whenSheetsGone('a sheet', comes);
  expect(comes).not.toHaveBeenCalled();
  await screen.unmount();
  expect(comes).toHaveBeenCalledTimes(1);
  expect(siteNoticesHeld()).toBe(false);
  callOff();
  sheetGone('a sheet');
});
