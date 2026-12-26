/**
 * iOS: a page that does not come is said (found on the owner's iPhone, 2026-12-24, on a Wi-Fi that finds no name: the
 * browser stayed empty). The real browser screen with the REAL react-native-webview iOS JS layer, as in
 * browserIosCommits.test.tsx; the events are as WebKit gave them for a name that is not found: a start, then
 * didFailProvisionalNavigation (NSURLErrorDomain -1003), no commit, no address in the web view, no current item.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SAVINGS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const mockNative: { props: Record<string, unknown> | null; injected: string[]; made: number; reloads: number } = { props: null, injected: [], made: 0, reloads: 0 };
jest.mock('react-native-webview/src/RNCWebViewNativeComponent', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Native = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockNative.props = props;
    React.useImperativeHandle(ref, () => ({ native: true }));
    React.useEffect(() => {
      mockNative.made++;
    }, []);
    return React.createElement(View, { testID: 'native-webview' });
  });
  Native.displayName = 'RNCWebView';
  const noop = () => {};
  return {
    __esModule: true,
    default: Native,
    Commands: {
      injectJavaScript: (_ref: unknown, code: string) => mockNative.injected.push(code),
      goBack: noop, goForward: noop, reload: () => mockNative.reloads++, stopLoading: noop, postMessage: noop, loadUrl: noop,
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
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';

testClock();
const UNI = 'https://app.uniswap.org/';
const OTHER = 'https://example.org/';

/** A native event as RNCWebViewClient.createWebViewEvent builds it (url = the callback's argument). */
const ev = (url: string, extra: Record<string, unknown> = {}) => ({
  nativeEvent: { url, loading: false, title: 'Uniswap Interface', canGoBack: true, canGoForward: false, lockIdentifier: 0, ...extra },
  persist: () => {},
});
/** React's own event object: what the screen prevents, the library sees. */
const failure = (url: string, code: number) => {
  let prevented = false;
  return {
    ...ev(url, { domain: 'NSURLErrorDomain', code, description: 'A server with the specified hostname could not be found.' }),
    preventDefault: () => {
      prevented = true;
    },
    isDefaultPrevented: () => prevented,
  };
};
type Fn = (x: unknown) => void;
const fire = async (name: string, arg: unknown) => {
  await act(async () => (mockNative.props![name] as Fn)(arg));
};
const cur = () => {
  const s = browserTabs.get();
  return s.tabs.find((x) => x.id === s.current);
};
const tabUrl = () => cur()?.url;
async function open(url: string) {
  mockUrl = url;
  mockNative.props = null;
  mockNative.injected.length = 0;
  mockNative.made = 0;
  mockNative.reloads = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockNative.props).not.toBeNull();
}
beforeEach(() => {
  getSitesStore().update(() => []);
  getBrowserStore().update((d) => ({ ...d, recent: [] }));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1', 'a2'], []);
  mockToast.mockClear();
});


/** The patched commit event (didCommitNavigation). */
const commit = (url: string) => fire('onLoadingStart', ev(url, { loading: true, title: '', navigationType: 'other', mainDocumentURL: url }));
/** A start of the library's own (decidePolicy). */
const start = (url: string) => fire('onLoadingStart', ev(url, { loading: true, title: '', navigationType: 'other', mainDocumentURL: '' }));
const fail = (url: string, code = -1003) => fire('onLoadingError', failure(url, code));
const SAID = 'ページを開けませんでした';
const again = () => act(async () => fireEvent.press(screen.getByRole('button', { name: 'もう一度' })));
async function wait(ms: number, body: () => Promise<void>) {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  try {
    await body();
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  } finally {
    jest.useRealTimers();
  }
}

describe('a first page that does not come (iOS)', () => {
  it('its failure is said in its place, in the words of the app, once, and the library shows nothing of its own', async () => {
    await open(UNI);
    await start(UNI);
    await fail(UNI);
    expect(screen.getAllByText(SAID)).toHaveLength(1);
    expect(screen.getByTestId('page-missing-page')).toBeTruthy();
    expect(screen.queryByText('Error loading page')).toBeNull();
    expect(screen.queryByTestId('page-cover')).toBeNull();
    expect(mockToast).not.toHaveBeenCalled();
    expect(tabUrl()).toBe(UNI);
  });

  it('「もう一度」 opens it anew (there is no page to load again), and one that comes takes the words away', async () => {
    await open(UNI);
    await start(UNI);
    await fail(UNI);
    expect(mockNative.made).toBe(1);
    await again();
    expect(mockNative.made).toBe(2);
    expect(mockNative.reloads).toBe(0);
    expect((mockNative.props!.newSource as { uri: string }).uri).toBe(UNI);
    expect(screen.queryByText(SAID)).toBeNull();
    expect(screen.queryByTestId('page-cover')).not.toBeNull();
    await start(UNI);
    await commit(UNI);
    await fire('onLoadingFinish', ev(UNI));
    expect(screen.queryByText(SAID)).toBeNull();
    expect(screen.queryByTestId('page-cover')).toBeNull();
  });

  it('with no word of its end for 8 s, a line beside the web view says so: nothing lies on it (the phone\'s own warning may be there)', async () => {
    await open(UNI);
    await wait(8_000, async () => {
      await start(UNI);
      expect(screen.queryByText(SAID)).toBeNull();
    });
    expect(screen.getByTestId('page-missing-line')).toBeTruthy();
    expect(screen.queryByTestId('page-missing-page')).toBeNull();
    // It comes after all: shown as any other.
    await commit(UNI);
    expect(screen.queryByText(SAID)).toBeNull();
  });

  it('another address typed then, and not found either: said once, not also as a passing word', async () => {
    await open(UNI);
    await start(UNI);
    await fail(UNI);
    await start(OTHER);
    expect(screen.queryByText(SAID)).toBeNull();
    await fail(OTHER);
    expect(screen.getAllByText(SAID)).toHaveLength(1);
    expect(mockToast).not.toHaveBeenCalled();
    expect(cur()?.pending).toBeUndefined();
  });
});

describe('a page is there already (iOS)', () => {
  it('another site that cannot be opened: a passing word, and the page before stays in view', async () => {
    await open(UNI);
    await commit(UNI);
    await fire('onLoadingFinish', ev(UNI));
    await start(OTHER);
    await fail(OTHER);
    expect(mockToast).toHaveBeenCalledWith(SAID);
    expect(screen.queryByText(SAID)).toBeNull();
    expect(screen.queryByText('Error loading page')).toBeNull();
    expect(tabUrl()).toBe(UNI);
  });

  it('another page of the same site: said in its place, and 「もう一度」 loads the page held', async () => {
    await open(UNI);
    await commit(UNI);
    await fire('onLoadingFinish', ev(UNI));
    await start(`${UNI}pool`);
    await fail(`${UNI}pool`, -1009);
    expect(screen.getAllByText(SAID)).toHaveLength(1);
    await again();
    expect(mockNative.reloads).toBe(1);
    expect(mockNative.made).toBe(1);
  });

  it('a slow page that has come is not called missing', async () => {
    await open(UNI);
    await wait(8_000, async () => {
      await start(UNI);
      await commit(UNI);
    });
    expect(screen.queryByText(SAID)).toBeNull();
    expect(screen.queryByTestId('page-cover')).toBeNull();
  });
});
