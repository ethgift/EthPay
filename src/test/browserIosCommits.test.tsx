/**
 * D115 (audit A2-L20, the owner's decision of 2026-12-13), iOS: the tab names the page shown from its commit, which the
 * patched library reports from didCommitNavigation as a start that carries mainDocumentURL
 * (patches/react-native-webview+14.0.1.patch; its lines are checked in src/core/browser/__tests__/webviewPatch.test.ts).
 * The real browser screen with the REAL react-native-webview iOS JS layer; only the codegen native component and the
 * TurboModule are replaced. From the audit's proof of concept docs/security/poc/2026-12-11/tests/F03-03-code/ios.test.tsx,
 * its expectations turned. The library's own starts come from decidePolicyForNavigationAction, with loading as the web
 * view's (NO for a link from a page that had finished) and mainDocumentURL "" (the new architecture's empty string).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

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
      goBack: noop, goForward: noop, reload: noop, stopLoading: noop, postMessage: noop, loadUrl: noop,
      requestFocus: noop, clearFormData: noop, clearCache: noop, clearHistory: noop,
    },
  };
});
jest.mock('react-native-webview/src/NativeRNCWebViewModule', () => ({ __esModule: true, default: { shouldStartLoadWithLockIdentifier: () => {} } }));
// web.tsx requires 'react-native-webview'.default: the library's own Android component.
jest.mock('react-native-webview', () => ({ __esModule: true, default: jest.requireActual('react-native-webview/src/WebView.ios').default }));

let mockUrl = 'https://example.com/';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(() => cb(), [cb]),
  };
});
const MAIN_ACCOUNT = { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' };
const SAVINGS_ACCOUNT = { id: 'a2', name: '貯金', address: SAVINGS, icon: 'star', color: 'green' };
const mockAccounts = { wallets: [], accounts: [MAIN_ACCOUNT, SAVINGS_ACCOUNT], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false, exactTimes: async () => 'yes', allowedByPhone: async () => true, phoneCanNotify: () => true,
  cancelSiteTimer: async () => {}, dismissSiteTimers: async () => {}, siteTimerTitle: (s: string) => `${s} から`,
}));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x10' }),
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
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
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';

testClock();
const UNI = 'https://app.uniswap.org/';
const EVIL = 'https://app-uniswap.org.secure-session-verify.com/';

/** A native event as RNCWebViewClient.createWebViewEvent builds it (url = the callback's argument). */
const ev = (url: string, extra: Record<string, unknown> = {}) => ({
  nativeEvent: { url, loading: false, title: 'Uniswap Interface', canGoBack: true, canGoForward: false, lockIdentifier: 0, ...extra },
  persist: () => {},
  isDefaultPrevented: () => false,
});
type Fn = (x: unknown) => void;
const fire = async (name: string, arg: unknown) => {
  await act(async () => (mockNative.props![name] as Fn)(arg));
};
const cur = () => {
  const s = browserTabs.get();
  return s.tabs.find((x) => x.id === s.current);
};
const tabUrl = () => cur()?.url;
const addressLabel = () => screen.getByRole('button', { name: /^このページのアドレス/ }).props.accessibilityLabel as string;
async function open(url: string) {
  mockUrl = url;
  mockNative.props = null;
  mockNative.injected.length = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockNative.props).not.toBeNull();
}
/** iOS, the tab's first load (setSource -> loadRequest, so loading is YES at decidePolicy), then didFinishNavigation. */
async function ownLoad(url: string) {
  await fire('onLoadingStart', ev(url, { loading: true, title: '', navigationType: 'other' }));
  await fire('onLoadingFinish', ev(url, { title: 'Uniswap Interface' }));
}

beforeEach(() => {
  getSitesStore().update(() => []);
  getBrowserStore().update((d) => ({ ...d, recent: [] }));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1', 'a2'], []);
  mockToast.mockClear();
});


/** The patched commit event: the address shown, as url and as mainDocumentURL, loading YES, the title WebKit has then. */
const commit = (url: string) => fire('onLoadingStart', ev(url, { loading: true, title: '', navigationType: 'other', mainDocumentURL: url }));
/** A start of the library's own (decidePolicy). */
const start = (url: string, loading = false) => fire('onLoadingStart', ev(url, { loading, title: 'Uniswap Interface', navigationType: 'click', mainDocumentURL: '' }));
const LOOKALIKE = /uniswap\.org に似せたサイトかもしれません/;
const CONNECTED = 'ウォレット。このサイトにつないでいます';

describe('D115 (iOS): the name, the warnings and the connection follow the page shown, from its commit', () => {
  it('a lookalike that commits and never finishes is named at once, with its red warning, no lock and no connection', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await open(UNI);
    await ownLoad(UNI);
    expect(screen.getByLabelText(CONNECTED)).toBeTruthy();
    // A link on uniswap to the lookalike: the library's start (loading NO), then its commit; no didFinishNavigation.
    await start(EVIL);
    expect(tabUrl()).toBe(UNI);
    await commit(EVIL);
    expect(tabUrl()).toBe(EVIL);
    expect(cur()?.pending).toBeUndefined();
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
    expect(screen.getByText(LOOKALIKE)).toBeTruthy();
    expect(screen.queryByLabelText(CONNECTED)).toBeNull();
    // Nothing of uniswap's account goes into the lookalike's page.
    expect(mockNative.injected.filter((c) => c.includes(ACCOUNT) && !c.includes('https://app.uniswap.org'))).toEqual([]);
  });

  it('15 s later the tab still names the page shown', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await open(UNI);
    await ownLoad(UNI);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      await start(EVIL, true);
      await commit(EVIL);
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(tabUrl()).toBe(EVIL);
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
  });

  it('a load that never showed a page still goes back after 15 s (the fall-back is only for it)', async () => {
    await open(UNI);
    await ownLoad(UNI);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      // The tab's own load (loading YES at decidePolicy) of another site, which the page stops: no commit.
      await start('https://example.org/', true);
      expect(cur()?.pending).toBe('https://example.org/');
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
    } finally {
      jest.useRealTimers();
    }
    expect(cur()?.pending).toBeUndefined();
    expect(tabUrl()).toBe(UNI);
  });

  it('the commit counts no load of its own: the cover leaves when the page has finished', async () => {
    await open(UNI);
    await ownLoad(UNI);
    await start('https://example.org/', true);
    expect(screen.queryByTestId('page-cover')).not.toBeNull();
    await commit('https://example.org/');
    await fire('onLoadingFinish', ev('https://example.org/', { title: 'Example' }));
    expect(screen.queryByTestId('page-cover')).toBeNull();
    expect(tabUrl()).toBe('https://example.org/');
  });

  it("what is no page of its own stays under the site, as at the load's end: data: and another site's blob: are taken", async () => {
    await open(UNI);
    await ownLoad(UNI);
    await commit('blob:https://app.uniswap.org/6d1c4f2a');
    expect(tabUrl()).toBe(UNI);
    await commit('app.uniswap.org:443');
    expect(tabUrl()).toBe(UNI);
    await commit('blob:https://evil.example/6d1c4f2a');
    expect(tabUrl()).toBe('blob:https://evil.example/6d1c4f2a');
    await commit('data:text/html,<p>hi</p>');
    expect(tabUrl()).toBe('data:text/html,<p>hi</p>');
    // The address sheet: no site, 「読めないアドレス」.
    await act(async () => fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ })));
    expect(screen.queryByTestId('site-registrable')).toBeNull();
    expect(screen.getAllByText(/読めないアドレス/).length).toBeGreaterThan(0);
  });
});

describe('A4-L42 (iOS): a load that ends is the end of the page shown, whatever address the web view is going to', () => {
  /** The address typed, as the tab's own load starts; the page before ends just then: the library sends webView.URL. */
  async function endsUnderNextAddress() {
    await open(EVIL);
    await commit(EVIL);
    await start(UNI, true);
    expect(cur()?.pending).toBe(UNI);
    mockNative.injected.length = 0;
    await fire('onLoadingFinish', ev(UNI, { loading: true, title: '' }));
  }

  it('the page before keeps its name and its red warning, and the next site is not named', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://app.uniswap.org', ACCOUNT, Date.now()));
    await endsUnderNextAddress();
    expect(tabUrl()).toBe(EVIL);
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。読み込み中');
    expect(screen.getByText(LOOKALIKE)).toBeTruthy();
    expect(screen.queryByLabelText(CONNECTED)).toBeNull();
    // Nor is uniswap's account sent for a page that is not there.
    expect(mockNative.injected.filter((c) => c.includes(ACCOUNT))).toEqual([]);
    expect(getBrowserStore().get().recent.map((r) => r.url)).not.toContain(UNI);
  });

  it('the next site cannot be reached: said, and the name stays', async () => {
    await endsUnderNextAddress();
    await fire('onLoadingError', ev(UNI, { domain: 'NSURLErrorDomain', code: -1004, description: 'Could not connect to the server.' }));
    expect(mockToast).toHaveBeenCalledWith('ページを開けませんでした');
    expect(tabUrl()).toBe(EVIL);
    expect(addressLabel()).toBe('このページのアドレス：secure-session-verify.com。注意があります');
  });

  it('the next site is named once it is shown', async () => {
    await endsUnderNextAddress();
    await commit(UNI);
    await fire('onLoadingFinish', ev(UNI));
    expect(tabUrl()).toBe(UNI);
    expect(screen.queryByText(LOOKALIKE)).toBeNull();
  });
});

describe("A4-M5 (iOS): the phone's side is told whose page is shown, for the windows a page opens by itself", () => {
  it('the library hands it on: the site shown, from its commit on', async () => {
    await open(UNI);
    await ownLoad(UNI);
    expect(mockNative.props!.pageDialogs).toEqual({ site: 'uniswap.org', title: 'uniswap.org からのメッセージ', ok: 'OK', cancel: 'キャンセル' });
    await commit(EVIL);
    expect(mockNative.props!.pageDialogs).toMatchObject({ site: 'secure-session-verify.com', title: 'secure-session-verify.com からのメッセージ' });
  });
});
