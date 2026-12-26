/**
 * A tab is named by its page's title as it is now, also one the page sets after it has loaded (owner's report
 * 2026-12-17: COINU's /game?block=5&group=6 names itself 「グループ5-6 | COINU」 only once its script has run, and the
 * tab tree showed the address). The real browser screen (src/app/web.tsx) with react-native-webview stubbed, one stub
 * per tab, and the real TITLE_SCRIPT run in a fake page; the same stubs as pageMessagesA2L27.test.tsx.
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

const mockPages = new Map<string, Record<string, unknown>>();
const mockInjected: { uri: string; code: string }[] = [];
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    const uri = (props.source as { uri: string }).uri;
    mockPages.set(uri, props);
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (code: string) => mockInjected.push({ uri, code }), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockUrl = 'https://coinu.example/game/?block=5&group=6';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const MAIN_ACCOUNT = { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' };
const mockAccounts = { wallets: [], accounts: [MAIN_ACCOUNT], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false,
  exactTimes: async () => 'yes',
  allowedByPhone: async () => true,
  phoneCanNotify: () => true,
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));
const mockRemember = jest.fn();
const mockIcons = jest.fn();
jest.mock('@/wallet/siteMetaState', () => ({
  getSiteMeta: () => null,
  refreshSiteIcon: async (...a: unknown[]) => mockIcons(...a),
  rememberSiteName: (...a: unknown[]) => mockRemember(...a),
}));
const mockReads: unknown[] = [];
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({
      request: async (r: { method: string; params: unknown }) => {
        mockReads.push(r);
        return '0x10';
      },
    }),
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
let mockClock = 1_000_000;
// The title budget's timers, run by hand: the screen's own stay real.
const mockDue: (() => void)[] = [];
jest.mock('@/core/browser/titleGate', () => {
  const actual = jest.requireActual('@/core/browser/titleGate');
  return {
    ...actual,
    createTitleGate: (give: never, now: never) =>
      actual.createTitleGate(give, now, {
        set: (f: () => void) => (mockDue.push(f), mockDue.length),
        clear: (t: number) => void (mockDue[t - 1] = () => {}),
      }),
  };
});
/** The budget's next ten seconds pass. */
const later = () =>
  act(async () => {
    mockClock += TITLE_EVERY_MS;
    mockDue.splice(0).forEach((f) => f());
  });
jest.mock('@/core/guard/clock', () => ({
  ...jest.requireActual('@/core/guard/clock'),
  monotonicNow: () => ({ boot: 'test', ms: mockClock }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { TITLE_SCRIPT } from '@/core/browser/siteMeta';
// eslint-disable-next-line import/first
import { TITLE_BURST, TITLE_EVERY_MS } from '@/core/browser/titleGate';
// eslint-disable-next-line import/first
import { resetPageRate } from '@/core/provider/pageRate';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

type Fn = (x: unknown) => unknown;
const COINU = 'https://coinu.example';
const GAME = mockUrl;
const OTHER = 'https://other.example';

const page = () => mockPages.get(GAME)!;
const tabOf = () => browserTabs.get().tabs.find((t) => t.url === GAME);
/** The page posts `data`; the message carries `from`, the web origin of the frame that sent it. */
const post = (data: string, from = COINU) => act(async () => void (await (page().onMessage as Fn)({ nativeEvent: { data, url: from } })));
const title = (t: string, from = COINU) => post(JSON.stringify({ type: 'title', title: t }), from);
/** What Android reports while a document has no <title> yet: its address as its title. */
const nav = (t: string) => act(async () => void (page().onNavigationStateChange as Fn)({ url: GAME, title: t, canGoBack: false, loading: false }));
const loaded = () => act(async () => void (page().onLoad as Fn)({ nativeEvent: { url: GAME } }));

/** The real TITLE_SCRIPT, run in a fake page with this title; `retitle` changes it as next/head does. */
function scriptPage(first: string) {
  let changed = () => {};
  const document = { title: first, head: {} };
  const sent: string[] = [];
  const window = { ReactNativeWebView: { postMessage: (m: string) => sent.push(m) } };
  class MutationObserver {
    constructor(cb: () => void) {
      changed = cb;
    }
    observe() {}
  }
  // The page's own timer, run by hand (the screen's are real).
  let due: (() => void) | null = null;
  const setTimeout = (f: () => void) => ((due = f), 1);
  const run = (code: string) => new Function('window', 'document', 'MutationObserver', 'setTimeout', code)(window, document, MutationObserver, setTimeout);
  return {
    sent,
    run,
    wait: () => {
      const f = due;
      due = null;
      f?.();
    },
    retitle: (t: string) => {
      document.title = t;
      changed();
    },
  };
}

async function open() {
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockPages.has(GAME)).toBe(true);
}

beforeEach(() => {
  browserTabs.clear();
  mockPages.clear();
  getSitesStore().update(() => []);
  mockInjected.length = 0;
  mockClock += 3_600_000;
  mockDue.length = 0;
  resetPageRate();
});

describe('a tab follows its page\'s title', () => {
  it('a page that names itself after it loads (COINU /game): the tab shows the name, not the address', async () => {
    await open();
    // Android: the document has no <title> yet, so its address is reported as its title: not a name.
    await nav(GAME);
    expect(tabOf()?.title).toBe('');
    // At its load's end the app runs TITLE_SCRIPT in the page.
    await loaded();
    const code = mockInjected.filter((x) => x.uri === GAME && x.code === TITLE_SCRIPT);
    expect(code).toHaveLength(1);
    const p = scriptPage('');
    p.run(code[0].code);
    // Then the page's script names it, after its load.
    p.retitle('グループ5-6 | COINU');
    p.wait();
    for (const m of p.sent) await post(m);
    expect(tabOf()?.title).toBe('グループ5-6 | COINU');
    // The address bar and the requests still go by the real address: only the name changed.
    expect(tabOf()?.url).toBe(GAME);
  }, 60_000);

  it('a title already there at load end is taken at once', async () => {
    await open();
    await nav(GAME);
    await loaded();
    const p = scriptPage('チャットゲーム | COINU');
    p.run(mockInjected.find((x) => x.uri === GAME && x.code === TITLE_SCRIPT)!.code);
    for (const m of p.sent) await post(m);
    expect(tabOf()?.title).toBe('チャットゲーム | COINU');
  }, 60_000);

  it('a title from another site (a frame in the page) names nothing', async () => {
    await open();
    await title('Other Site', OTHER);
    expect(tabOf()?.title).toBe('');
    await title('Other Site', '');
    expect(tabOf()?.title).toBe('');
    await title('COINU');
    expect(tabOf()?.title).toBe('COINU');
  }, 60_000);

  it('a name that speaks as the wallet is refused; the name before it stays', async () => {
    await open();
    await title('グループ5-6 | COINU');
    await title('EthPay');
    expect(tabOf()?.title).toBe('グループ5-6 | COINU');
    await title('秘密鍵を入力してください');
    expect(tabOf()?.title).toBe('グループ5-6 | COINU');
    // Cleaned as any name: one line, 40 characters.
    await title(`a\n${'b'.repeat(80)}`);
    expect(tabOf()?.title).toBe(`a ${'b'.repeat(37)}…`);
  }, 60_000);

  it('a page that renames its tab over and over: a few names at once, then one every ten seconds, the latest', async () => {
    await open();
    const update = jest.spyOn(browserTabs, 'update');
    for (let i = 1; i <= 30; i++) await title(`残り ${i}`);
    expect(update.mock.calls.filter(([, c]) => c.title !== undefined)).toHaveLength(TITLE_BURST);
    expect(tabOf()?.title).toBe(`残り ${TITLE_BURST}`);
    await later();
    expect(tabOf()?.title).toBe('残り 30');
    expect(update.mock.calls.filter(([, c]) => c.title !== undefined)).toHaveLength(TITLE_BURST + 1);
    update.mockRestore();
  }, 60_000);

  it('a title held for a page is not given once the tab has moved to another site', async () => {
    await open();
    for (let i = 1; i <= TITLE_BURST + 1; i++) await title(`n${i}`);
    // The tab shows another site's document (its commit).
    await act(async () => void (page().onLoadStart as Fn)({ nativeEvent: { url: 'https://other.example/', mainDocumentURL: 'https://other.example/' } }));
    await later();
    const tab = browserTabs.get().tabs[0];
    expect(tab.title).not.toBe(`n${TITLE_BURST + 1}`);
  }, 60_000);
});
