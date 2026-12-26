/**
 * What a page sends to the app is read only within bounds. Audit A2-L27 (docs/security/AUDIT_2026-12-11.md, PoC
 * G02-03-code/webPageMessages.test.tsx with its expectations turned): a page that was not connected, in a tab at the
 * back, had a `meta` message of millions of characters parsed and worked over whole, and could send them again and
 * again; the wallet's screen stood still meanwhile.
 *
 * The real browser screen (src/app/web.tsx) with react-native-webview stubbed, one stub per tab (props kept per page
 * address), the real injected provider and the real META_SCRIPT run in fake pages.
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
const mockUrl = 'https://evil.example/';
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

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { META_SCRIPT } from '@/core/browser/siteMeta';
// eslint-disable-next-line import/first
import { injectedProvider } from '@/core/provider/injected';
// eslint-disable-next-line import/first
import { resetPageRate } from '@/core/provider/pageRate';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

type Fn = (x: unknown) => unknown;
const EVIL = 'https://evil.example';
const EVIL_PAGE = 'https://evil.example/';
const OTHER_PAGE = 'https://other.example/';
const MiB = 1024 * 1024;
let nextId = 1;
const freshId = () => `0123456789abcdef01234567:${nextId++}`;

/** The page at `uri` sends `data`, from `url`. */
async function post(uri: string, data: string, url = EVIL_PAGE) {
  await act(async () => {
    await (mockPages.get(uri)!.onMessage as Fn)({ nativeEvent: { data, url } });
  });
}
/** What the app told request `id`: 'ok', or the error's code; null when nothing. */
function told(id: string): 'ok' | number | null {
  const q = JSON.stringify(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const { code } of mockInjected) {
    if (new RegExp(`__ethpay\\.resolve\\(${q},`).test(code)) return 'ok';
    const no = code.match(new RegExp(`__ethpay\\.reject\\(${q}, (-?\\d+),`));
    if (no) return Number(no[1]);
  }
  return null;
}
/** A request as the injected provider writes it. */
const request = (id: string, method: string, params: unknown[]) => JSON.stringify({ type: 'request', id, method, params });

/** A document with the real injected provider in it: what it posts, and a way to run what the app injects. */
function providerPage() {
  const raw: string[] = [];
  const win: Record<string, unknown> & { ethereum?: { request(a: unknown): Promise<unknown> } } = {
    ReactNativeWebView: { postMessage: (m: string) => raw.push(m) },
    addEventListener: () => {},
    dispatchEvent: () => true,
  };
  const run = (code: string) => new Function('window', 'CustomEvent', 'Event', code)(win, class {}, class {});
  run(injectedProvider({ chainId: 1, accounts: [] }));
  return { win, raw, run };
}

/** What the real META_SCRIPT posts from a document with this title, site name and icon links. */
function metaFrom(doc: { title: string; siteName?: string; links?: { href: string; rel: string }[] }): string {
  const raw: string[] = [];
  const document = {
    title: doc.title,
    querySelector: (sel: string) => (sel === 'meta[property="og:site_name"]' && doc.siteName !== undefined ? { content: doc.siteName } : null),
    querySelectorAll: () => (doc.links ?? []).map((l) => ({ href: l.href, rel: l.rel, type: '', getAttribute: () => null })),
  };
  new Function('window', 'document', META_SCRIPT)({ ReactNativeWebView: { postMessage: (m: string) => raw.push(m) } }, document);
  expect(raw).toHaveLength(1);
  return raw[0];
}

/** The screen, opened on evil.example; with `back`, the owner then opens another site, and evil.example's tab stays loaded behind it. */
async function open(back: boolean) {
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockPages.has(EVIL_PAGE)).toBe(true);
  if (!back) return;
  await act(async () => void browserTabs.openRoot(OTHER_PAGE));
  await act(async () => {});
  expect(browserTabs.get().tabs.find((t) => t.id === browserTabs.get().current)?.url).toBe(OTHER_PAGE);
  expect(mockPages.has(OTHER_PAGE)).toBe(true);
}

beforeEach(() => {
  browserTabs.clear();
  mockPages.clear();
  getSitesStore().update(() => []); // nothing connected
  mockRemember.mockClear();
  mockIcons.mockClear();
  mockReads.length = 0;
  mockInjected.length = 0;
  resetPageRate();
});
// Spies on JSON.parse and Date.now, put back after each test.
const spies: { mockRestore(): void }[] = [];
afterEach(() => spies.splice(0).forEach((x) => x.mockRestore()));
const spy = <T extends { mockRestore(): void }>(x: T): T => {
  spies.push(x);
  return x;
};

describe('A2-L27: what a page sends is read only within bounds', () => {
  it('a back tab\'s meta message of 8 M characters is dropped before it is parsed; a page\'s own name still comes', async () => {
    await open(true);
    const s = 'ａ'.repeat(4 * MiB);
    const big = JSON.stringify({ type: 'meta', title: s, siteName: s, icons: [{ href: 'https://evil.example/i.png', rel: 'icon', sizes: '', type: '' }] });
    const parse = spy(jest.spyOn(JSON, 'parse'));
    await post(EVIL_PAGE, big);
    expect(parse.mock.calls.filter(([x]) => typeof x === 'string' && x.length > MiB)).toHaveLength(0);
    expect(mockRemember).not.toHaveBeenCalled();
    expect(mockIcons).not.toHaveBeenCalled();
    // What the app's own META_SCRIPT sends from that page is heard as before.
    await post(EVIL_PAGE, metaFrom({ title: 'Evil Example', links: [{ href: 'https://evil.example/i.png', rel: 'icon' }] }), EVIL);
    expect(mockRemember).toHaveBeenCalledWith(EVIL, 'Evil Example');
    expect(mockIcons).toHaveBeenCalledWith(EVIL, [{ href: 'https://evil.example/i.png', rel: 'icon', sizes: '', type: '' }], undefined, expect.stringMatching(/^tab:/));
  }, 60_000);

  it('a request over 1 MiB is told -32600 without being read, so the page does not wait for ever', async () => {
    await open(false);
    const page = providerPage();
    const asked = page.win.ethereum!.request({ method: 'eth_call', params: [{ to: '0x000000000000000000000000000000000000bEEF', data: `0x${'ab'.repeat(MiB / 2)}` }, 'latest'] });
    const parse = spy(jest.spyOn(JSON, 'parse'));
    await post(EVIL_PAGE, page.raw[0]);
    expect(parse.mock.calls.filter(([x]) => typeof x === 'string' && x.length > MiB)).toHaveLength(0);
    expect(mockReads).toHaveLength(0);
    // The page's own request is settled by what the app put into it.
    mockInjected.filter((x) => x.uri === EVIL_PAGE && x.code.includes('__ethpay.reject(')).forEach((x) => page.run(x.code));
    await expect(asked).rejects.toMatchObject({ code: -32600, message: 'Request too large.' });
    // Just under the limit, the same read goes on as before.
    const fits = page.win.ethereum!.request({ method: 'eth_call', params: [{ to: '0x000000000000000000000000000000000000bEEF', data: `0x${'ab'.repeat(MiB / 2 - 200)}` }, 'latest'] });
    expect(page.raw[1].length).toBeLessThanOrEqual(MiB);
    mockInjected.length = 0;
    await post(EVIL_PAGE, page.raw[1]);
    expect(mockReads).toHaveLength(1);
    mockInjected.filter((x) => x.uri === EVIL_PAGE && x.code.includes('__ethpay.resolve(')).forEach((x) => page.run(x.code));
    await expect(fits).resolves.toBe('0x10');
  }, 60_000);

  it('A4-J251: a request that is cut short, or nested too deep to be written out again, is told no too', async () => {
    await open(false);
    getSitesStore().update(() => [{ origin: EVIL, address: ACCOUNT, at: 1 }]);
    for (const broken of [(s: string) => s.slice(0, -1), (s: string) => `${s.slice(0, -1)},}`, (s: string) => `${s}x`]) {
      const id = freshId();
      await post(EVIL_PAGE, broken(request(id, 'eth_blockNumber', [])));
      expect(told(id)).toBe(-32602);
    }
    const id = freshId();
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
    await post(EVIL_PAGE, `{"type":"request","id":"${id}","method":"eth_signTypedData_v4","params":["${ACCOUNT}",${deep}]}`);
    expect(told(id)).toBe(-32602);
    expect(mockReads).toHaveLength(0);
    // What is no request is dropped without a word, as before.
    mockInjected.length = 0;
    await post(EVIL_PAGE, '{"type":"meta","title":');
    expect(mockInjected).toHaveLength(0);
    // The next one is read as ever.
    const next = freshId();
    await post(EVIL_PAGE, request(next, 'eth_blockNumber', []));
    expect(told(next)).toBe('ok');
  }, 60_000);

  it('each tab may send 8 MiB at once and 2 MiB a second; past that, a request is told -32005 unread, and other tabs go on', async () => {
    let now = 1_000_000_000;
    spy(jest.spyOn(Date, 'now')).mockImplementation(() => now);
    await open(true);
    const pad = 'x'.repeat(MiB - 200);
    const ids = Array.from({ length: 9 }, freshId);
    for (const id of ids) await post(EVIL_PAGE, request(id, 'eth_blockNumber', [pad]));
    // The first eight were read: a tab at the back is not answered reads (audit M13). The ninth was not read.
    expect(ids.map(told)).toEqual([...ids.slice(0, 8).map(() => -32603), -32005]);
    // Another tab has its own: the page in front reads as before.
    const front = freshId();
    await post(OTHER_PAGE, request(front, 'eth_blockNumber', []), OTHER_PAGE);
    expect(told(front)).toBe('ok');
    // A second later, 2 MiB more.
    now += 1000;
    const again = [freshId(), freshId(), freshId()];
    for (const id of again) await post(EVIL_PAGE, request(id, 'eth_blockNumber', [pad]));
    expect(again.map(told)).toEqual([-32603, -32603, -32005]);
  }, 60_000);

  it('within one load, only the first two meta messages are heard; the next load starts again with the app\'s own', async () => {
    await open(true);
    for (const title of ['One', 'Two', 'Three', 'Four']) await post(EVIL_PAGE, metaFrom({ title }), EVIL);
    expect(mockRemember.mock.calls).toEqual([
      [EVIL, 'One'],
      [EVIL, 'Two'],
    ]);
    expect(mockIcons).toHaveBeenCalledTimes(2);
    // The page loads again: the app asks for its name (META_SCRIPT), and what that sends is heard.
    mockInjected.length = 0;
    await act(async () => void (mockPages.get(EVIL_PAGE)!.onLoad as Fn)({ nativeEvent: { url: EVIL_PAGE } }));
    expect(mockInjected.filter((x) => x.uri === EVIL_PAGE && x.code === META_SCRIPT)).toHaveLength(1);
    // A page with a big icon in its own address (data:) and a long title: what the app's own script sends stays
    // small, and is heard.
    const own = metaFrom({
      title: `Evil Example ${'!'.repeat(MiB)}`,
      links: [
        { href: `data:image/png;base64,${'A'.repeat(2 * MiB)}`, rel: 'icon' },
        { href: 'https://evil.example/i.png', rel: 'icon' },
      ],
    });
    expect(own.length).toBeLessThan(MiB);
    await post(EVIL_PAGE, own, EVIL);
    expect(mockRemember).toHaveBeenLastCalledWith(EVIL, `Evil Example ${'!'.repeat(26)}…`);
    expect(mockIcons).toHaveBeenLastCalledWith(EVIL, [{ href: 'https://evil.example/i.png', rel: 'icon', sizes: '', type: '' }], undefined, expect.stringMatching(/^tab:/));
  }, 60_000);

  it('a page\'s title is kept in its tab to its first 512 characters, never half of a pair', async () => {
    await open(true);
    const tabOf = () => browserTabs.get().tabs.find((t) => t.url === EVIL_PAGE);
    const nav = (title: string) => act(async () => void (mockPages.get(EVIL_PAGE)!.onNavigationStateChange as Fn)({ url: EVIL_PAGE, title, canGoBack: false, loading: false }));
    await nav('ａ'.repeat(4 * MiB));
    expect(tabOf()?.title).toBe('ａ'.repeat(512));
    await nav(`${'a'.repeat(511)}😀`);
    expect(tabOf()?.title).toBe('a'.repeat(511));
    await nav('Evil Example');
    expect(tabOf()?.title).toBe('Evil Example');
  }, 60_000);
});
