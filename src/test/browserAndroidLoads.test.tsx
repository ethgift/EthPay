/**
 * The browser screen on Android (audit A2-M2). The real screen (src/app/web.tsx) with the real react-native-webview
 * JS for Android (WebView.android.tsx, WebViewShared.tsx); only the native view and the TurboModule are stand-ins,
 * and the native events are played as the patched RNCWebViewClient sends them:
 *  - doUpdateVisitedHistory (a commit, also a move within the page) is the only onLoadingStart;
 *  - onPageFinished(url) is an onLoadingFinish with that url, also for a load that never committed: Chromium posts it
 *    for one that ends with ERR_ABORTED (the page stopped it, a 204, or EthPay refused it in shouldOverrideUrlLoading);
 *  - a failed load: onReceivedError sends onLoadingFinish(failing url), then onLoadingError; its error page commits
 *    after (Chromium posts the error when the request fails, the commit later). An HTTP error page and a second tap
 *    Chromium ignored also post their end before the commit.
 * From the audit's proofs of concept docs/security/poc/2026-12-11/tests F03-01-code/android.test.tsx and
 * F03-01-impact/abortedNav.test.tsx, with their expectations turned.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SAVINGS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const mockNative: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('react-native-webview/src/RNCWebViewNativeComponent', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Native = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockNative.props = props;
    React.useImperativeHandle(ref, () => ({ native: true }));
    return React.createElement(View, { testID: 'native-webview' });
  });
  Native.displayName = 'RNCWebView';
  const noop = () => {};
  return {
    __esModule: true,
    default: Native,
    Commands: {
      injectJavaScript: (_ref: unknown, code: string) => mockNative.injected.push(code),
      goBack: noop,
      goForward: noop,
      reload: noop,
      stopLoading: noop,
      postMessage: noop,
      loadUrl: noop,
      requestFocus: noop,
      clearFormData: noop,
      clearCache: noop,
      clearHistory: noop,
    },
  };
});
jest.mock('react-native-webview/src/NativeRNCWebViewModule', () => ({ __esModule: true, default: { shouldStartLoadWithLockIdentifier: () => {} } }));
// web.tsx requires 'react-native-webview'.default: the library's own Android component.
jest.mock('react-native-webview', () => ({ __esModule: true, default: jest.requireActual('react-native-webview/src/WebView.android').default }));

let mockUrl = 'https://example.com/';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(() => cb(), [cb]),
  };
});
const mockAccounts = {
  wallets: [],
  accounts: [
    { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' },
    { id: 'a2', name: '貯金', address: SAVINGS, icon: 'star', color: 'green' },
  ],
  activeId: 'a1',
};
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
// The real Icon, with the names it is drawn with kept (the warning sign).
const mockIcons: string[] = [];
jest.mock('@/components/ui/Icon', () => {
  const real = jest.requireActual('@/components/ui/Icon');
  return { ...real, Icon: (p: { name: string }) => (mockIcons.push(p.name), real.Icon(p)) };
});
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes' }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { getClient: () => ({ request: async () => '0x' }), useNetwork: () => [NETWORKS.ethereum, () => {}] };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { stateScript } from '@/core/provider/injected';
// eslint-disable-next-line import/first
import { connectSite, originOf } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';

const { later } = testClock();
const UNI = 'https://app.uniswap.org/';
const EVIL = 'https://app-uniswap.org.secure-session-verify.com/';

/** A native event as RNCWebViewClient.createWebViewEvent builds it (url = the callback's argument). */
const ev = (url: string, extra: Record<string, unknown> = {}) => ({
  nativeEvent: { url, loading: false, title: 'Page', canGoBack: true, canGoForward: false, lockIdentifier: 0, ...extra },
  persist: () => {},
  isDefaultPrevented: () => false,
  preventDefault: () => {},
});
type Fn = (x: unknown) => unknown;
const fire = async (name: string, arg: unknown) => {
  await act(async () => {
    (mockNative.props![name] as Fn)(arg);
  });
};
const commit = (url: string) => fire('onLoadingStart', ev(url, { loading: true, title: '' }));
const finish = (url: string) => fire('onLoadingFinish', ev(url));
const failed = (url: string) => fire('onLoadingError', ev(url, { code: -2, description: 'net::ERR_NAME_NOT_RESOLVED' }));
const cur = () => {
  const s = browserTabs.get();
  return s.tabs.find((x) => x.id === s.current);
};
const tabUrl = () => cur()?.url;
const addressLabel = () => screen.getByRole('button', { name: /^このページのアドレス/ }).props.accessibilityLabel as string;
const states = () => mockNative.injected.filter((c) => c.includes('__ethpay.setState'));
/**
 * What a page of `origin` is told by the state scripts sent so far: each one run as that page would run it, its site
 * check included (audit A2-L24), as [chain, accounts].
 */
const toldIn = (origin: string) => {
  const told: unknown[][] = [];
  const window = { location: { origin }, __ethpay: { setState: (c: string, a: string[]) => told.push([c, a]) } };
  for (const s of states()) new Function('window', s)(window);
  return told;
};
const UNI_SITE = 'https://app.uniswap.org';
const EVIL_SITE = 'https://app-uniswap.org.secure-session-verify.com';
// By site, not by the whole address: what "recent" keeps of an address may change, a site in it is what counts.
const recentSites = () => getBrowserStore().get().recent.map((r) => originOf(r.url));
async function open(url: string) {
  mockUrl = url;
  mockNative.props = null;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockNative.props).not.toBeNull();
  // The tab's first page: its commit, then its end.
  await commit(url);
  await finish(url);
  mockNative.injected.length = 0;
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  getSitesStore().update(() => []);
  getBrowserStore().update((d) => ({ ...d, recent: [] }));
  resetSiteAsks();
  mockToast.mockClear();
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe('A2-M2: on Android, only the document that committed moves the tab', () => {
  it('the end of a load that never committed (stopped, a 204, refused) moves nothing, names nothing, gives nothing', async () => {
    getSitesStore().update((l) => connectSite(connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()), 'https://opensea.io', SAVINGS, Date.now()));
    await open(EVIL);
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
    // location.href = UNI; window.stop(): no commit; Chromium posts onPageFinished(UNI) for ERR_ABORTED, while the
    // progress may not be at 100 yet (the library's "loading").
    await finish(UNI);
    await fire('onLoadingFinish', ev(UNI, { loading: true }));
    expect(tabUrl()).toBe(EVIL);
    expect(cur()?.pending).toBeUndefined();
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
    expect(screen.getByText(/uniswap\.org に似せたサイトかもしれません/)).toBeTruthy();
    expect(screen.queryByLabelText('ウォレット。このサイトにつないでいます')).toBeNull();
    expect(recentSites()).not.toContain('https://app.uniswap.org');
    // Each such end told the page the address connected to that site before; now nothing is sent.
    await finish('https://opensea.io/');
    await finish('https://app.aave.com/');
    expect(states()).toEqual([]);
    expect(recentSites()).toEqual([originOf(EVIL)]);
    // The address sheet still names the page shown, with the warning sign and the red line, not the lock.
    mockIcons.length = 0;
    await act(async () => fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ })));
    expect(screen.getByTestId('page-address')).toHaveTextContent(EVIL);
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('secure-session-verify.com');
    expect(screen.getAllByText(/uniswap\.org に似せたサイトかもしれません/).length).toBe(2);
    expect(screen.queryByText(/読み込み中：/)).toBeNull();
    expect(mockIcons).toContain('warning');
    expect(mockIcons).not.toContain('lock');
  });

  it("a second load that replaces the first: the first one's end moves nothing, the second moves the tab when it ends", async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await open(EVIL);
    // The first load (to uniswap) is cancelled by the second: ERR_ABORTED, onPageFinished(UNI), no commit.
    await finish(UNI);
    expect(tabUrl()).toBe(EVIL);
    expect(states()).toEqual([]);
    // The second one commits: its page is shown, and the tab names it at once (D115); its account comes at its end.
    await commit('https://example.org/');
    expect(tabUrl()).toBe('https://example.org/');
    expect(cur()?.pending).toBeUndefined();
    expect(states()).toEqual([]);
    await finish('https://example.org/');
    expect(tabUrl()).toBe('https://example.org/');
    expect(cur()?.pending).toBeUndefined();
    expect(states()).toEqual([stateScript(1, [], 'https://example.org')]);
    // The cancelled load's end was for no document: a later page of uniswap waits for its own end.
    mockNative.injected.length = 0;
    await commit(UNI);
    expect(tabUrl()).toBe(UNI);
    expect(cur()?.pending).toBeUndefined();
    expect(states()).toEqual([]);
  });

  it('a page of another site moves the tab at its commit (D115), and gets its account at its end', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await open('https://example.com/');
    await commit(UNI);
    expect(addressLabel()).toBe('このページのアドレス：uniswap.org');
    expect(states()).toEqual([]);
    await finish(UNI);
    expect(tabUrl()).toBe(UNI);
    expect(addressLabel()).toBe('このページのアドレス：uniswap.org');
    expect(screen.getByLabelText('ウォレット。このサイトにつないでいます')).toBeTruthy();
    expect(states()).toEqual([stateScript(1, [ACCOUNT], UNI_SITE)]);
    expect(recentSites()).toContain('https://app.uniswap.org');
    // A move within the site (pushState) follows at once, and its end (a fragment's) is that page's.
    await commit('https://app.uniswap.org/swap');
    expect(tabUrl()).toBe('https://app.uniswap.org/swap');
    await finish('https://app.uniswap.org/swap#x');
    expect(tabUrl()).toBe('https://app.uniswap.org/swap#x');
  });

  it('a load that fails: its end and error come before its error page commits; the tab goes there only at that commit', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://down.example', SAVINGS, Date.now()));
    await open(EVIL);
    await finish('https://down.example/');
    await failed('https://down.example/');
    // The page still there is not told the address connected to the site that failed.
    expect(tabUrl()).toBe(EVIL);
    expect(states()).toEqual([]);
    // The error page commits: the tab names the address that failed, as before, and no toast (as before).
    await commit('https://down.example/');
    expect(tabUrl()).toBe('https://down.example/');
    expect(mockToast).not.toHaveBeenCalledWith('ページを開けませんでした');
  });

  it("a load that fails while another site's page is still loading: no toast, the tab on that page, until its error page commits", async () => {
    getSitesStore().update((l) => connectSite(l, 'https://c.example', SAVINGS, Date.now()));
    await open('https://example.com/');
    await commit('https://b.example/');
    expect(tabUrl()).toBe('https://b.example/');
    expect(cur()?.pending).toBeUndefined();
    // A link in that page (or a hop it makes, or Back while offline) to a site that is down: its end and error come
    // before its error page commits.
    await finish('https://c.example/');
    await failed('https://c.example/');
    expect(mockToast).not.toHaveBeenCalledWith('ページを開けませんでした');
    expect(tabUrl()).toBe('https://b.example/');
    expect(cur()?.pending).toBeUndefined();
    expect(addressLabel()).toBe('このページのアドレス：b.example');
    expect(states()).toEqual([]);
    // The error page commits (after a failure the library reports it as not loading): the tab names the address that
    // failed, as before.
    await fire('onLoadingStart', ev('https://c.example/', { loading: false, title: '' }));
    expect(tabUrl()).toBe('https://c.example/');
    expect(cur()?.pending).toBeUndefined();
    expect(mockToast).not.toHaveBeenCalledWith('ページを開けませんでした');
  });

  it('a load that fails after its commit (the order the PoC assumed) ends where it did before', async () => {
    await open('https://example.com/');
    await commit('https://unreachable.example/');
    await finish('https://unreachable.example/');
    await failed('https://unreachable.example/');
    expect(tabUrl()).toBe('https://unreachable.example/');
    expect(mockToast).not.toHaveBeenCalledWith('ページを開けませんでした');
  });

  it('a second tap Chromium ignored ends before the first one commits: nothing reaches the page before, the tab moves at the commit', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await open('https://example.com/');
    await finish(UNI);
    expect(tabUrl()).toBe('https://example.com/');
    expect(states()).toEqual([]);
    await commit(UNI);
    expect(tabUrl()).toBe(UNI);
    expect(cur()?.pending).toBeUndefined();
    // The first tap's own end comes after: the same page.
    await finish(UNI);
    expect(tabUrl()).toBe(UNI);
    expect(addressLabel()).toBe('このページのアドレス：uniswap.org');
  });

  it('an HTTP error page (ERR_HTTP_RESPONSE_CODE_FAILURE) ends before it commits: the tab moves at the commit', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://gone.example', SAVINGS, Date.now()));
    await open('https://example.com/');
    await finish('https://gone.example/missing');
    expect(tabUrl()).toBe('https://example.com/');
    expect(states()).toEqual([]);
    await commit('https://gone.example/missing');
    expect(tabUrl()).toBe('https://gone.example/missing');
    expect(cur()?.pending).toBeUndefined();
  });
});

describe("D115 (A2-L20): on Android, the name, the warnings and the connection follow the page shown, from its commit", () => {
  // A page of another site that has committed and never ends (it holds a load open). Before D115 the tab waited for
  // its end, showed the site before (its name, lock and connection, no warning), and 15 s later went back to it. From
  // the proofs of concept F03-03-code/android.test.tsx and F03-03-impact/commitNoFinish.test.tsx, expectations turned.
  const connectElsewhere = (site: string) => act(async () => getSitesStore().update((l) => connectSite(l, site, SAVINGS, Date.now())));
  const LOOKALIKE = /uniswap\.org に似せたサイトかもしれません/;
  const CONNECTED = 'ウォレット。このサイトにつないでいます';

  it('a lookalike that commits and never ends is named at once, with its red warning, no lock and no connection', async () => {
    getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
    await open(UNI);
    expect(screen.getByLabelText(CONNECTED)).toBeTruthy();
    // A link in the same tab (or a redirect) to the lookalike: its page commits, and never ends.
    await commit(EVIL);
    expect(tabUrl()).toBe(EVIL);
    expect(cur()?.pending).toBeUndefined();
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
    expect(screen.getByText(LOOKALIKE)).toBeTruthy();
    expect(screen.queryByLabelText(CONNECTED)).toBeNull();
    // The address sheet: the page's own site, the warning sign and the red line, no lock, no 読み込み中.
    mockIcons.length = 0;
    await act(async () => fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ })));
    expect(screen.getByTestId('page-address')).toHaveTextContent(EVIL);
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe('secure-session-verify.com');
    expect(screen.queryByText(/読み込み中：/)).toBeNull();
    expect(mockIcons).toContain('warning');
    expect(mockIcons).not.toContain('lock');
  });

  it("the page committed is sent only its own site's account, never the site before's", async () => {
    getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
    await open(UNI);
    // uniswap's own page is sent uniswap's account when the connections change, as before.
    await connectElsewhere('https://other.example');
    expect(states()).toEqual([stateScript(1, [ACCOUNT], UNI_SITE)]);
    mockNative.injected.length = 0;
    await commit(EVIL);
    // Nothing is sent at the commit: the page gets its own account when its load ends (onLoaded).
    expect(states()).toEqual([]);
    await connectElsewhere('https://another.example');
    expect(states()).toEqual([stateScript(1, [], EVIL_SITE)]);
    expect(toldIn(EVIL_SITE)).toEqual([['0x1', []]]);
  });

  it('a network switch approved meanwhile goes only into a page of the site that asked, with its account (A2-L24): never into the page shown then', async () => {
    getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
    await open(UNI);
    const askForBase = (n: number) => {
      const ask = { type: 'request', id: `a1b2c3d4e5f6a7b8c9d0e1f2:${n}`, method: 'wallet_switchEthereumChain', params: [{ chainId: '0x2105' }] };
      return fire('onMessage', { nativeEvent: { data: JSON.stringify(ask), url: 'https://app.uniswap.org' } });
    };
    const switchIt = async () => {
      later();
      await act(async () => fireEvent.press(screen.getByText('切り替える')));
    };
    // Approved while uniswap's own page is there: it is sent uniswap's account on Base, as before.
    await askForBase(1);
    await switchIt();
    expect(states()).toEqual([stateScript(8453, [ACCOUNT], UNI_SITE)]);
    mockNative.injected.length = 0;
    // uniswap's page asks for Base; while the sheet is up, the page goes on to the lookalike (committed, not ended).
    await askForBase(2);
    await commit(EVIL);
    expect(tabUrl()).toBe(EVIL);
    if (screen.queryByText('切り替える')) await switchIt();
    // Whatever became of the sheet, the lookalike's page runs nothing sent, and never has the account.
    expect(toldIn(EVIL_SITE)).toEqual([]);
    expect(states().filter((x) => x.includes(ACCOUNT) && !x.includes(UNI_SITE))).toEqual([]);
  });

  // Fake timers only for the load and the 15 s, and always put back: they must not reach the other cases.
  it('15 s later the tab still names the page shown: no return to the site before', async () => {
    getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
    await open(UNI);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      await commit(EVIL);
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(tabUrl()).toBe(EVIL);
    expect(cur()?.pending).toBeUndefined();
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
    expect(screen.queryByLabelText(CONNECTED)).toBeNull();
    await connectElsewhere('https://other.example');
    expect(toldIn(EVIL_SITE)).toEqual([['0x1', []]]);
  });

  it('a heavy page of a connected site is that site at once: no 読み込み中, connected', async () => {
    getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
    await open('https://example.com/');
    await commit(UNI);
    expect(addressLabel()).toBe('このページのアドレス：uniswap.org');
    expect(screen.getByLabelText(CONNECTED)).toBeTruthy();
  });
});

describe('A2-M9: on Android, a navigation EthPay refused, or an address it never loads, is never taken as the page', () => {
  // From the proofs of concept F04-03-code/hostScheme.test.tsx and F04-03-impact/hostShapedScheme.test.tsx, with their
  // expectations turned. 'app.uniswap.org:443' is an address whose scheme is 'app.uniswap.org': another app.
  const nav = (url: string) =>
    fire('onShouldStartLoadWithRequest', { nativeEvent: { url, navigationType: 'other', lockIdentifier: 1, isTopFrame: true, mainDocumentURL: url, canGoBack: true, canGoForward: false, loading: false, title: '' } });
  const LOOKALIKE = /uniswap\.org に似せたサイトかもしれません/;
  /** The address sheet: the warning sign and the page's own site, not the lock. */
  const sheetIsThePage = async (registrable: string) => {
    mockIcons.length = 0;
    await act(async () => fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ })));
    expect(mockIcons).toContain('warning');
    expect(mockIcons).not.toContain('lock');
    expect(screen.getByTestId('site-registrable').props.children[0]).toBe(registrable);
  };

  it("'app.uniswap.org:443' refused, then reported as ended: the tab, its warnings and the sheet stay the page's", async () => {
    await open('http://uniswap-claim.com/');
    await nav('app.uniswap.org:443');
    expect(mockToast).not.toHaveBeenCalled();
    await finish('app.uniswap.org:443');
    expect(tabUrl()).toBe('http://uniswap-claim.com/');
    expect(screen.getByText(LOOKALIKE)).toBeTruthy();
    expect(addressLabel()).toBe('このページのアドレス：uniswap-claim.com。注意があります');
    await sheetIsThePage('uniswap-claim.com');
  });

  it('a mail link refused (the owner is asked) and reported as ended: a connected site keeps its account in the page', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now()));
    await open('https://dapp.example/');
    await nav('mailto:help@dapp.example');
    expect(screen.getByText('dapp.example が、ほかのアプリ（メール）を開こうとしています')).toBeTruthy();
    await finish('mailto:help@dapp.example');
    expect(tabUrl()).toBe('https://dapp.example/');
    expect(states()).toEqual([]);
    expect(screen.getByLabelText('ウォレット。このサイトにつないでいます')).toBeTruthy();
  });

  it("a form sent (POST) to 'app.uniswap.org:443', which Android does not ask about: its error page commits there, the tab stays", async () => {
    await open('http://uniswap-claim.com/');
    // net::ERR_UNKNOWN_URL_SCHEME: its end and error, then its error page's commit (not loading after a failure).
    await finish('app.uniswap.org:443');
    await failed('app.uniswap.org:443');
    await fire('onLoadingStart', ev('app.uniswap.org:443', { loading: false, title: '' }));
    expect(tabUrl()).toBe('http://uniswap-claim.com/');
    expect(screen.getByText(LOOKALIKE)).toBeTruthy();
    expect(states()).toEqual([]);
    await sheetIsThePage('uniswap-claim.com');
  });

  it('a form sent (POST) to a data: address may commit a page there: it is never sent the account of the site the tab names', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await open(UNI);
    const DATA = 'data:text/html,<p>claim</p>';
    await commit(DATA);
    await finish(DATA);
    await act(async () => getSitesStore().update((l) => connectSite(l, 'https://other.example', SAVINGS, Date.now())));
    // A data: page has no site (its origin is "null"): what is sent is for no page, and nothing sent carries the account.
    expect(states()).toContain(stateScript(1, [], ''));
    expect(states().filter((x) => x.includes(ACCOUNT))).toEqual([]);
    expect(toldIn('null')).toEqual([]);
  });

  describe('a data: page, or a blob: page of another site, that a form sent (POST) there committed and that ended is the page: never under the site before (cross-lane review)', () => {
    const CONNECTED = 'ウォレット。このサイトにつないでいます';
    /** The address sheet: the warning sign, no lock, 「読めないアドレス」, no site. */
    const sheetIsNoSite = async () => {
      mockIcons.length = 0;
      await act(async () => fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ })));
      expect(mockIcons).toContain('warning');
      expect(mockIcons).not.toContain('lock');
      expect(screen.queryByTestId('site-registrable')).toBeNull();
      expect(screen.getAllByText(/読めないアドレス/).length).toBeGreaterThan(0);
    };

    it.each([
      ['data:', 'data:text/html,<h1>Verify your wallet</h1>', true],
      ['data:, its commit reported as not loading', 'data:text/html,<h1>Verify your wallet</h1>', false],
      ['blob: of another site', 'blob:https://evil.example/5a1d0c3e-0000-4000-8000-000000000000', true],
    ] as const)('%s: the tab goes there, with no site name, lock or connection, also 15 s later', async (_label, url, loading) => {
      getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
      await open(UNI);
      expect(screen.getByLabelText(CONNECTED)).toBeTruthy();
      jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
      try {
        await fire('onLoadingStart', ev(url, { loading, title: '' }));
        await finish(url);
        expect(tabUrl()).toBe(url);
        expect(cur()?.pending).toBeUndefined();
        expect(addressLabel()).not.toMatch(/uniswap/);
        expect(screen.queryByLabelText(CONNECTED)).toBeNull();
        await act(async () => {
          jest.advanceTimersByTime(15_000);
        });
      } finally {
        jest.useRealTimers();
      }
      expect(tabUrl()).toBe(url);
      expect(addressLabel()).not.toMatch(/uniswap/);
      expect(screen.queryByLabelText(CONNECTED)).toBeNull();
      expect(states().filter((x) => x.includes(ACCOUNT))).toEqual([]);
      await sheetIsNoSite();
    });

    it("a blob: page of the tab's own site is that site's document: the tab stays on the site, connected, as before (overlap review)", async () => {
      getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
      await open(UNI);
      const OWN = 'blob:https://app.uniswap.org/5a1d0c3e-0000-4000-8000-000000000000';
      await commit(OWN);
      await finish(OWN);
      expect(tabUrl()).toBe(UNI);
      expect(addressLabel()).toMatch(/uniswap\.org/);
      expect(screen.getByLabelText(CONNECTED)).toBeTruthy();
    });

    it('a mail link from that page is not asked under the site before', async () => {
      getSitesStore().update((l) => connectSite(l, UNI_SITE, ACCOUNT, Date.now()));
      await open(UNI);
      const DATA = 'data:text/html,<a href="mailto:help@evil.example">help</a>';
      await commit(DATA);
      await finish(DATA);
      await nav('mailto:help@evil.example');
      expect(screen.queryByText(/app\.uniswap\.org が、ほかのアプリ/)).toBeNull();
    });
  });

  it('a form sent (POST) to a web address with a user name commits and loads: the tab goes there with its warnings, as before', async () => {
    await open('https://example.com/');
    await commit('https://jpyc.co.jp@evil.example/claim');
    await finish('https://jpyc.co.jp@evil.example/claim');
    expect(tabUrl()).toBe('https://jpyc.co.jp@evil.example/claim');
    expect(screen.getByText(/ユーザー名の入ったアドレスです。開きません/)).toBeTruthy();
    expect(screen.getByText(/jpyc\.co\.jp に似せたサイトかもしれません/)).toBeTruthy();
  });
});

describe("A4-M5 (Android): the phone's side is told whose page is shown, for the windows a page opens by itself", () => {
  it('the library hands it on: the site shown, from its commit on', async () => {
    await open(UNI);
    expect(mockNative.props!.pageDialogs).toEqual({ site: 'uniswap.org', title: 'uniswap.org からのメッセージ', ok: 'OK', cancel: 'キャンセル' });
    await commit(EVIL);
    expect(mockNative.props!.pageDialogs).toMatchObject({ site: 'secure-session-verify.com', title: 'secure-session-verify.com からのメッセージ' });
  });
});
