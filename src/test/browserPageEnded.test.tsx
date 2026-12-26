/**
 * The process a page runs in ends: the page crashed, or the phone took back its memory. The library only reports it
 * (Android: onRenderProcessGone, and the app is not killed with it; iPhone: onContentProcessDidTerminate). Before, the
 * place of the page stayed white, with nothing said, and what the page had asked stayed on its sheet. The real screen
 * (src/app/web.tsx) with a stand-in for the WebView, on both systems.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { stringToHex } from 'viem';

import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
/** Every WebView made so far, in order: its props as drawn last, and whether it is still there. */
type Made = { props: Record<string, unknown>; there: boolean; did: string[] };
const mockMade: Made[] = [];
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    const [me] = React.useState(() => {
      const made = { props, there: false, did: [] as string[] };
      mockMade.push(made);
      return made;
    });
    React.useEffect(() => {
      me.props = props;
    });
    React.useEffect(() => {
      me.there = true;
      return () => {
        me.there = false;
      };
    }, [me]);
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: (c: string) => me.did.push(c),
      goBack: () => me.did.push('goBack'),
      reload: () => me.did.push('reload'),
    }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
let mockUrl = 'https://example.com/';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
const mockTree: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/components/browser/TabTreePanel', () => ({
  TabTreePanel: (props: Record<string, unknown>) => {
    mockTree.props = props;
    return null;
  },
}));
const mockAddress: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/components/browser/AddressSheet', () => ({
  ...jest.requireActual('@/components/browser/AddressSheet'),
  AddressSheet: (props: Record<string, unknown>) => {
    mockAddress.props = props;
    return null;
  },
}));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes' }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [], findAnyToken: () => undefined }));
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
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';

const { later } = testClock();
const PAGE = 'https://example.com/';
const NOT_OPENED = 'ページを開けませんでした';
/** The button in the page's place, and the one in the bar. */
const AGAIN = 'もう一度';
const RELOAD = '読み込み直す';
/** The document of a page made anew speaks under another name (its ids' first part). */
const sidOf = (n: number) => n.toString(16).padStart(24, 'd');

/** The WebView of the page in front: the last one made that is still there. */
const web = () => mockMade.filter((m) => m.there).at(-1)!;
const uri = (m: Made) => (m.props.source as { uri: string }).uri;
type Fn = (x: unknown) => unknown;
const fire = (m: Made, name: string, nativeEvent: Record<string, unknown>) => act(async () => void (m.props[name] as Fn)({ nativeEvent }));
/** A page is shown there, and has loaded. */
async function shows(m: Made, url: string, canGoBack = false) {
  const at = { url, loading: false, title: 'Page', canGoBack };
  if (Platform.OS === 'ios') await fire(m, 'onLoadStart', { ...at, mainDocumentURL: url });
  else await fire(m, 'onLoadStart', at);
  await act(async () => void (m.props.onNavigationStateChange as Fn)(at));
  await fire(m, 'onLoad', at);
  await fire(m, 'onLoadEnd', at);
}
async function open(url = PAGE) {
  mockUrl = url;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  await shows(web(), url);
}
/** The phone tells that the process of that page has ended. */
const ends = (m: Made) =>
  Platform.OS === 'ios' ? fire(m, 'onContentProcessDidTerminate', { url: '', loading: false, title: '', canGoBack: false }) : fire(m, 'onRenderProcessGone', { didCrash: true });
let nextId = 1;
/** The page in that WebView asks for a signature; `doc`: which document it is. */
async function asks(m: Made, words: string, doc = 0) {
  const params = [stringToHex(words), ACCOUNT];
  await fire(m, 'onMessage', { data: JSON.stringify({ type: 'request', id: `${sidOf(doc)}:${nextId++}`, method: 'personal_sign', params }), url: PAGE });
}
const connect = () => getSitesStore().update((l) => connectSite(l, 'https://example.com', ACCOUNT, Date.now()));
const cover = () => screen.queryByTestId('page-cover', { includeHiddenElements: true });
const current = () => browserTabs.get().current!;
const back = () => screen.getByLabelText('戻る').props.accessibilityState?.disabled === true;

describe.each(['android', 'ios'] as const)('a page whose process has ended (%s)', (os) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
    mockMade.length = 0;
    mockToast.mockClear();
    getSitesStore().update(() => []);
    resetSiteAsks();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const t of browserTabs.get().tabs) browserTabs.close(t.id);
  });

  it('in front: its place says so, once, the web view that is of no more use is taken out, and there is no way back', async () => {
    await open();
    await shows(web(), `${PAGE}pool`, true);
    expect(back()).toBe(false);
    await ends(web());
    expect(screen.getAllByText(NOT_OPENED)).toHaveLength(1);
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockMade.some((m) => m.there)).toBe(false);
    expect(cover()).toBeNull();
    expect(back()).toBe(true);
    // The tab stays where it was.
    expect(browserTabs.get().tabs.map((x) => x.url)).toEqual([`${PAGE}pool`]);
  });

  it.each([
    ['the button in its place', async () => fireEvent.press(screen.getByText(AGAIN))],
    ['the button in the bar', async () => fireEvent.press(screen.getByLabelText(RELOAD))],
  ])('opened again with %s: where the tab was, not where it was opened', async (_how, press) => {
    await open();
    await shows(web(), `${PAGE}pool`, true);
    await ends(web());
    expect(mockMade).toHaveLength(1);
    await act(press);
    expect(mockMade).toHaveLength(2);
    expect(uri(web())).toBe(`${PAGE}pool`);
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    // It loads under the cover, as any other page.
    expect(cover()).toBeTruthy();
    await shows(web(), `${PAGE}pool`);
    expect(cover()).toBeNull();
  });

  it('a page that is there is still loaded anew in place by the bar', async () => {
    await open();
    await act(async () => fireEvent.press(screen.getByLabelText(RELOAD)));
    expect(web().did).toContain('reload');
    expect(mockMade).toHaveLength(1);
  });

  it('an address typed then is opened', async () => {
    await open();
    await ends(web());
    await act(async () => void (mockAddress.props!.onGo as Fn)('https://other.example/a'));
    expect(uri(web())).toBe('https://other.example/a');
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    await shows(web(), 'https://other.example/a');
    expect(browserTabs.get().tabs.map((x) => x.url)).toEqual(['https://other.example/a']);
  });

  it('an address typed right before it ended, whose page had not come: that one is opened, not the site before it', async () => {
    await open();
    await act(async () => void (mockAddress.props!.onGo as Fn)('https://other.example/a'));
    const going = { url: 'https://other.example/a', loading: true, title: '', canGoBack: true };
    if (os === 'ios') await act(async () => void (web().props.onNavigationStateChange as Fn)(going));
    await ends(web());
    // Nothing is on its way any more, until the owner asks again.
    expect(browserTabs.get().tabs.map((x) => x.pending ?? null)).toEqual([null]);
    await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    expect(uri(web())).toBe('https://other.example/a');
    // Ended before it came once more: the same.
    await ends(web());
    await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    expect(uri(web())).toBe('https://other.example/a');
    await shows(web(), 'https://other.example/a');
    await shows(web(), 'https://other.example/b', true);
    // Once a page has come, it is where the tab is again.
    await ends(web());
    await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    expect(uri(web())).toBe('https://other.example/b');
  });

  it('an address typed that could not be loaded is forgotten: the page before it is opened again', async () => {
    await open();
    await act(async () => void (mockAddress.props!.onGo as Fn)('https://other.example/a'));
    await fire(web(), 'onError', { url: 'https://other.example/a', code: -1009, description: '', domain: '' });
    await ends(web());
    await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    expect(uri(web())).toBe(PAGE);
  });

  it('the question whether to open another app goes with the page that asked it', async () => {
    await open();
    await act(async () => void (web().props.onShouldStartLoadWithRequest as Fn)({ url: 'mailto:a@b.example', isTopFrame: true }));
    expect(screen.getByText(/ほかのアプリ（メール）を開こうとしています/)).toBeTruthy();
    await ends(web());
    expect(screen.queryByText(/ほかのアプリ（メール）を開こうとしています/)).toBeNull();
    expect(screen.getByText(NOT_OPENED)).toBeTruthy();
  });

  it('is heard, on the iPhone too, where a live region says nothing', async () => {
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await open();
    said.mockClear();
    await ends(web());
    expect(said.mock.calls).toEqual(os === 'ios' ? [[NOT_OPENED]] : []);
    expect(screen.getByText(NOT_OPENED).props.accessibilityLiveRegion).toBe('polite');
  });

  // Android draws all the pages of an app in one process: they end together, in no set order.
  it.each([
    ['the one in front first', [1, 0]],
    ['the one behind first', [0, 1]],
  ])('all tabs at once, %s: said once, and each is opened again as the owner comes to it', async (_which, order) => {
    connect();
    await open('https://behind.example/');
    const id = current();
    await act(async () => void browserTabs.openRoot(PAGE));
    await shows(web(), PAGE);
    await asks(web(), 'hello');
    const both = mockMade.filter((m) => m.there);
    expect(both).toHaveLength(2);
    for (const i of order) await ends(both[i]);
    expect(mockMade.some((m) => m.there)).toBe(false);
    expect(screen.getAllByText(NOT_OPENED, { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.queryByText('hello')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    expect(uri(web())).toBe(PAGE);
    await act(async () => void (mockTree.props!.onSelect as Fn)(id));
    expect(uri(web())).toBe('https://behind.example/');
    expect(screen.queryByText(NOT_OPENED, { includeHiddenElements: true })).toBeNull();
  });

  it('it ends again: said again, and still not opened by itself', async () => {
    await open();
    for (let i = 1; i <= 3; i++) {
      await ends(web());
      later(60_000);
      expect(mockMade).toHaveLength(i);
      expect(screen.getByText(NOT_OPENED)).toBeTruthy();
      await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    }
    await shows(web(), PAGE);
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
  });

  it('what it asked goes with it, from the sheet and the line; the page made anew asks for itself, and that is shown once', async () => {
    connect();
    await open();
    await asks(web(), 'hello');
    await asks(web(), 'later');
    expect(screen.getByText('hello')).toBeTruthy();
    await ends(web());
    expect(screen.queryByText('hello')).toBeNull();
    expect(screen.queryByText('later')).toBeNull();
    expect(screen.queryByText('ことわる')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText(AGAIN)));
    await shows(web(), PAGE);
    expect(screen.queryByText('ことわる')).toBeNull();
    await asks(web(), 'hello', 1);
    expect(screen.getAllByText('hello')).toHaveLength(1);
    // Nobody said no to what went with its page.
    expect(screen.queryByText(/分止めます/)).toBeNull();
  });

  it('a site whose sheets keep going like that is stopped for a while, as with pages made anew (A4-J207)', async () => {
    connect();
    await open();
    for (let i = 0; i < 5; i++) {
      await asks(web(), 'hello', i);
      expect(screen.getByText('hello')).toBeTruthy();
      await ends(web());
      await act(async () => fireEvent.press(screen.getByText(AGAIN)));
      await shows(web(), PAGE);
    }
    expect(screen.getByText('example.com からの依頼を 1 分止めます')).toBeTruthy();
    await asks(web(), 'hello', 5);
    expect(screen.queryByText('hello')).toBeNull();
  });

  it('a tab behind: nothing is said, what the page in front asked stays, and the page is loaded anew when the owner comes back to it', async () => {
    connect();
    await open('https://behind.example/');
    await shows(web(), 'https://behind.example/list', true);
    const behind = web();
    const id = current();
    await act(async () => void browserTabs.openRoot(PAGE));
    await shows(web(), PAGE);
    await asks(web(), 'hello');
    await ends(behind);
    expect(behind.there).toBe(false);
    expect(screen.queryByText(NOT_OPENED, { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('hello')).toBeTruthy();
    expect(mockMade).toHaveLength(2);
    later();
    await act(async () => fireEvent.press(screen.getByText('ことわる')));
    await act(async () => void (mockTree.props!.onSelect as Fn)(id));
    expect(mockMade).toHaveLength(3);
    expect(uri(web())).toBe('https://behind.example/list');
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    expect(cover()).toBeTruthy();
    // It was let go with its way back.
    expect(back()).toBe(true);
  });

  it('what a web view that was taken out still tells is not of the one there now', async () => {
    connect();
    await open();
    const first = web();
    // The address it was opened with, typed: its WebView is made anew (audit A4-L11).
    await act(async () => void (mockAddress.props!.onGo as Fn)(PAGE));
    expect(first.there).toBe(false);
    await shows(web(), PAGE);
    await asks(web(), 'hello', 1);
    await ends(first);
    expect(screen.queryByText(NOT_OPENED)).toBeNull();
    expect(screen.getByText('hello')).toBeTruthy();
    expect(mockMade.filter((m) => m.there)).toHaveLength(1);
  });
});
