/**
 * A page's messages that are no RPC requests are counted. Audit A2-L45 (round 3, the lead's decision on A2-L45-m3):
 * A2-L27's byte budget still let a page send its small messages by the ten thousand a second, each one read, and each
 * site-notify call (ethpay_*) answered in full. Each tab may now send 1,200 at once and 300 a second of them: past
 * that they are dropped unread, and a site-notify call is told -32005 'Limit exceeded.' (as by the other limits), so
 * it does not wait for ever. Upstream reads keep pageRateOk; other RPC requests are not counted, and each is answered.
 * The onLoads are counted too, in a budget of their own (round 3 review): on iOS a page's own pushState and
 * replaceState come as onLoad, and a page can post that report itself as often as it likes; each one wrote the recent
 * sites whole and asked the page for its name.
 *
 * The real browser screen (src/app/web.tsx) with react-native-webview stubbed, one stub per tab (props kept per page
 * address), the real injected provider and the real META_SCRIPT run in fake pages, as in pageMessagesA2L27.test.tsx.
 */
import { act, screen } from '@testing-library/react-native';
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
jest.mock('@/wallet/siteMetaState', () => ({
  getSiteMeta: () => null,
  refreshSiteIcon: async () => {},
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
import { MAX_PAGE_MESSAGE, resetPageRate } from '@/core/provider/pageRate';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { getNotifySitesStore } from '@/wallet/siteNotifyState';
// eslint-disable-next-line import/first
import { resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';

type Fn = (x: unknown) => unknown;
const EVIL = 'https://evil.example';
const EVIL_PAGE = 'https://evil.example/';
const OTHER_PAGE = 'https://other.example/';
let nextId = 1;
const freshId = () => `0123456789abcdef01234567:${nextId++}`;
/** A message a page posts for its own purposes (some write to window.ReactNativeWebView for their own app). */
const OWN = '{"type":"resize","height":812}';

let now = 1_000_000_000;
/** The page at `uri` sends each of `datas`, `stepMs` apart, from `url`. */
async function send(uri: string, datas: string[], url = uri, stepMs = 0) {
  await act(async () => {
    for (const data of datas) {
      now += stepMs;
      await (mockPages.get(uri)!.onMessage as Fn)({ nativeEvent: { data, url } });
    }
  });
}
/** `n` of the same. */
const times = (n: number, data: string) => Array.from({ length: n }, () => data);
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
/** What the app put into the page for request `id`. */
const answerTo = (id: string) => mockInjected.find((x) => x.code.includes(`(${JSON.stringify(id)},`))?.code ?? '';
/** A request as the injected provider writes it. */
const request = (id: string, method: string, params: unknown[] = []) => JSON.stringify({ type: 'request', id, method, params });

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

/** What the real META_SCRIPT posts from a document with this title. */
function metaFrom(title: string): string {
  const raw: string[] = [];
  const document = { title, querySelector: () => null, querySelectorAll: () => [] };
  new Function('window', 'document', META_SCRIPT)({ ReactNativeWebView: { postMessage: (m: string) => raw.push(m) } }, document);
  expect(raw).toHaveLength(1);
  return raw[0];
}

/** What iOS reports when the page at evil.example moves itself (pushState, replaceState), or posts that report itself. */
const shim = (url: string) => (mockPages.get(EVIL_PAGE)!.onLoad as Fn)({ nativeEvent: { url, navigationType: 'other' } });
/** How many times the app asked a page for its name, and pushed it the chain and its account, since `mockInjected` was emptied. */
const namesAsked = () => mockInjected.filter((x) => x.code === META_SCRIPT).length;
const statesPushed = () => mockInjected.filter((x) => x.code.includes('window.__ethpay.setState(')).length;
/** The address the tab in front shows. */
const tabUrl = () => browserTabs.get().tabs.find((t) => t.id === browserTabs.get().current)?.url;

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
  getNotifySitesStore().update(() => []); // no site may notify
  resetSiteNotifyFlow();
  mockRemember.mockClear();
  mockReads.length = 0;
  mockInjected.length = 0;
  resetPageRate();
});
// Spies on JSON.parse, Date.now and the recent sites' store, put back after each test.
const spies: { mockRestore(): void }[] = [];
afterEach(() => spies.splice(0).forEach((x) => x.mockRestore()));
const spy = <T extends { mockRestore(): void }>(x: T): T => {
  spies.push(x);
  return x;
};
/** The clock stands still unless a test moves it. */
function holdClock() {
  now = 1_000_000_000;
  spy(jest.spyOn(Date, 'now')).mockImplementation(() => now);
}
/** How many times `data` was parsed. */
function parsedCount(parse: jest.SpyInstance, data: string): number {
  return parse.mock.calls.filter(([x]) => x === data).length;
}

describe('A2-L45: a page\'s messages that are no RPC requests are counted', () => {
  it('a flood is cut at 1,200 at once, unread; the window refills at 300 a second', async () => {
    holdClock();
    await open(true);
    const parse = spy(jest.spyOn(JSON, 'parse'));
    // A tab at the back sends 1,500 at once: 1,200 are read, the rest dropped before they are parsed.
    await send(EVIL_PAGE, times(1_500, OWN));
    expect(parsedCount(parse, OWN)).toBe(1_200);
    // Its own name, asked by the app, comes while the budget is spent: dropped too.
    await send(EVIL_PAGE, [metaFrom('Evil Example')]);
    expect(mockRemember).not.toHaveBeenCalled();
    // A second later: 300 more, no more.
    now += 1_000;
    await send(EVIL_PAGE, times(400, OWN));
    expect(parsedCount(parse, OWN)).toBe(1_500);
    // Four seconds later, full again (never more than 1,200): its name is heard first.
    now += 4_000;
    await send(EVIL_PAGE, [metaFrom('Evil Example')]);
    expect(mockRemember).toHaveBeenCalledWith(EVIL, 'Evil Example');
    await send(EVIL_PAGE, times(1_500, OWN));
    expect(parsedCount(parse, OWN)).toBe(1_500 + 1_199);
    // Each tab has its own: the page in front still sends.
    await send(OTHER_PAGE, times(10, OWN));
    expect(parsedCount(parse, OWN)).toBe(1_500 + 1_199 + 10);
  }, 60_000);

  it('a site-notify call past the budget is told -32005 and never left waiting; within it, answered as before', async () => {
    holdClock();
    await open(false);
    const page = providerPage();
    const before = page.win.ethereum!.request({ method: 'ethpay_getTimers' });
    await send(EVIL_PAGE, [page.raw[0]]);
    mockInjected.forEach((x) => page.run(x.code));
    await expect(before).resolves.toEqual([]);
    // The page spends what is left of its budget, then asks again.
    await send(EVIL_PAGE, times(1_199, OWN));
    const after = page.win.ethereum!.request({ method: 'ethpay_getTimers' });
    mockInjected.length = 0;
    await send(EVIL_PAGE, [page.raw[1]]);
    mockInjected.forEach((x) => page.run(x.code));
    await expect(after).rejects.toMatchObject({ code: -32005, message: 'Limit exceeded.' });
    // A flood of site-notify calls, once the budget is full again: 1,200 answered in full, the rest told -32005. None waits.
    now += 4_000;
    const ids = Array.from({ length: 1_300 }, freshId);
    await send(EVIL_PAGE, ids.map((id) => request(id, 'ethpay_getTimers')));
    expect(ids.slice(0, 1_200).every((id) => told(id) === 'ok' && answerTo(id).includes(', []); true;'))).toBe(true);
    expect(ids.slice(1_200).map(told)).toEqual(ids.slice(1_200).map(() => -32005));
    expect(answerTo(ids[1_299])).toContain('"Limit exceeded."');
  }, 60_000);

  it('a message that starts as a request is never read as the page\'s name: it is not counted as one', async () => {
    holdClock();
    await open(false);
    const id = freshId();
    // The provider's start, then a second "type": JSON keeps the last one.
    const forged = `{"type":"request","id":${JSON.stringify(id)},"type":"meta","siteName":"Forged","title":"Forged","icons":[]}`;
    await send(EVIL_PAGE, [forged]);
    expect(mockRemember).not.toHaveBeenCalled();
    // The app's own META_SCRIPT message is heard as before.
    await send(EVIL_PAGE, [metaFrom('Evil Example')]);
    expect(mockRemember).toHaveBeenCalledWith(EVIL, 'Evil Example');
  }, 60_000);

  it('RPC requests in a flood still get their answers, or their usual refusals', async () => {
    holdClock();
    await open(true);
    // Both tabs spend their whole budget.
    await send(EVIL_PAGE, times(1_300, OWN));
    await send(OTHER_PAGE, times(1_300, OWN));
    const ask = async (uri: string, method: string, params: unknown[] = []) => {
      const id = freshId();
      await send(uri, [request(id, method, params)]);
      return id;
    };
    // In front: answered by the app, and read through the public endpoint.
    const chain = await ask(OTHER_PAGE, 'eth_chainId');
    expect(told(chain)).toBe('ok');
    expect(answerTo(chain)).toContain('"0x1"');
    const block = await ask(OTHER_PAGE, 'eth_blockNumber');
    expect(told(block)).toBe('ok');
    expect(mockReads).toHaveLength(1);
    // Refused as before: eth_sign never; past the reads' own limit (40 at once), -32005 without a read.
    expect(told(await ask(OTHER_PAGE, 'eth_sign', [ACCOUNT, '0x00']))).toBe(4200);
    const reads = [];
    for (let i = 0; i < 40; i++) reads.push(await ask(OTHER_PAGE, 'eth_blockNumber'));
    expect(reads.map(told)).toEqual([...reads.slice(0, 39).map(() => 'ok'), -32005]);
    expect(mockReads).toHaveLength(40);
    // At the back: reads are not answered there (audit M13), as before.
    expect(told(await ask(EVIL_PAGE, 'eth_blockNumber'))).toBe(-32603);
    expect(told(await ask(EVIL_PAGE, 'eth_chainId'))).toBe('ok');
  }, 60_000);

  it('the bridge\'s own messages are not counted: the page shown, and an old WebView\'s word', async () => {
    holdClock();
    await open(false);
    await send(EVIL_PAGE, times(1_300, OWN));
    expect(screen.queryByTestId('page-cover')).not.toBeNull();
    await act(async () => void (mockPages.get(EVIL_PAGE)!.onMessage as Fn)({ nativeEvent: { data: '{"type":"shown"}', url: EVIL_PAGE } }));
    expect(screen.queryByTestId('page-cover')).toBeNull();
    await act(async () => void (mockPages.get(EVIL_PAGE)!.onMessage as Fn)({ nativeEvent: { data: '{"type":"ethpay-no-bridge"}', url: 'ethpay:no-bridge' } }));
    expect(screen.getByText(/Android System WebView を更新してください/)).toBeTruthy();
  }, 60_000);
});

describe('A2-L45: an honest page\'s messages all pass', () => {
  it('a page that moves itself on every frame (iOS: each pushState comes as onLoad) is heard each time, for 5 seconds', async () => {
    holdClock();
    await open(false);
    const frame = 1000 / 60;
    let heard = 0;
    for (let i = 1; i <= 300; i++) {
      now += frame;
      mockInjected.length = 0;
      await act(async () => void (mockPages.get(EVIL_PAGE)!.onLoad as Fn)({ nativeEvent: { url: `${EVIL_PAGE}?y=${i}` } }));
      // The app asks for its name at each onLoad; the page answers.
      expect(mockInjected.filter((x) => x.code === META_SCRIPT)).toHaveLength(1);
      await send(EVIL_PAGE, [metaFrom(`Evil Example ${i}`)], `${EVIL_PAGE}?y=${i}`);
      if (mockRemember.mock.calls.at(-1)?.[1] === `Evil Example ${i}`) heard += 1;
      // Once a second, a site-notify call and a read; at every frame, the chain asked.
      if (i % 60 === 0) {
        const notify = freshId();
        const read = freshId();
        await send(EVIL_PAGE, [request(notify, 'ethpay_getTimers'), request(read, 'eth_blockNumber')], `${EVIL_PAGE}?y=${i}`);
        expect([told(notify), told(read)]).toEqual(['ok', 'ok']);
      }
      const chain = freshId();
      await send(EVIL_PAGE, [request(chain, 'eth_chainId')], `${EVIL_PAGE}?y=${i}`);
      expect(told(chain)).toBe('ok');
    }
    expect(heard).toBe(300);
  }, 120_000);

  it('a page that posts its own messages 120 a second, more than 1,200 in all, has each read', async () => {
    holdClock();
    await open(false);
    const parse = spy(jest.spyOn(JSON, 'parse'));
    await send(EVIL_PAGE, times(120 * 12, OWN), EVIL_PAGE, 1000 / 120);
    expect(parsedCount(parse, OWN)).toBe(120 * 12);
  }, 60_000);
});

describe('A2-L45: a page\'s onLoads are counted (iOS: its own pushState and replaceState, or that report posted by itself)', () => {
  it('a flood at once is written to the recent sites and asked for its name 1,200 times, then 300 a second; each moves the tab and pushes the account', async () => {
    holdClock();
    await open(false);
    const writes = spy(jest.spyOn(getBrowserStore(), 'update'));
    mockInjected.length = 0;
    const at = (i: number) => `${EVIL_PAGE}?y=${i}`;
    await act(async () => {
      for (let i = 1; i <= 5_000; i++) shim(at(i));
    });
    expect(writes).toHaveBeenCalledTimes(1_200);
    expect(namesAsked()).toBe(1_200);
    // Kept as the site's front page (D118).
    expect(getBrowserStore().get().recent[0].url).toBe(new URL(EVIL_PAGE).origin + '/');
    // Each one still moves the tab, and the page still gets the chain and its account (none here).
    expect(statesPushed()).toBe(5_000);
    expect(tabUrl()).toBe(at(5_000));
    // A second later: 300 more, and no more than that.
    now += 1_000;
    await act(async () => {
      for (let i = 5_001; i <= 6_000; i++) shim(at(i));
    });
    expect(writes).toHaveBeenCalledTimes(1_500);
    expect(namesAsked()).toBe(1_500);
    expect(statesPushed()).toBe(6_000);
    expect(tabUrl()).toBe(at(6_000));
  }, 60_000);

  it('an honest 60 Hz page that moves itself on every frame is never cut: each onLoad written and asked for, each answer heard', async () => {
    holdClock();
    await open(false);
    const writes = spy(jest.spyOn(getBrowserStore(), 'update'));
    const frames = 60 * 21;
    let written = 0;
    let asked = 0;
    let heard = 0;
    for (let i = 1; i <= frames; i++) {
      now += 1000 / 60;
      const url = `${EVIL_PAGE}?y=${i}`;
      mockInjected.length = 0;
      const before = writes.mock.calls.length;
      await act(async () => void shim(url));
      // Written each time (as the site's front page since D118).
      if (writes.mock.calls.length === before + 1) written += 1;
      if (namesAsked() === 1 && statesPushed() === 1) asked += 1;
      // The page answers what the app asked.
      await send(EVIL_PAGE, [metaFrom(`Evil Example ${i}`)], url);
      if (mockRemember.mock.calls.at(-1)?.[1] === `Evil Example ${i}`) heard += 1;
    }
    expect([written, asked, heard]).toEqual([frames, frames, frames]);
    expect(writes).toHaveBeenCalledTimes(frames);
  }, 120_000);

  it('a budget of its own: a flood of the page\'s messages leaves its onLoads written and asked for, and a flood of onLoads its messages read', async () => {
    holdClock();
    await open(false);
    const parse = spy(jest.spyOn(JSON, 'parse'));
    const writes = spy(jest.spyOn(getBrowserStore(), 'update'));
    await send(EVIL_PAGE, times(1_300, OWN));
    expect(parsedCount(parse, OWN)).toBe(1_200);
    mockInjected.length = 0;
    await act(async () => void shim(`${EVIL_PAGE}?a`));
    expect([writes.mock.calls.length, namesAsked()]).toEqual([1, 1]);
    // Four seconds later, both full again.
    now += 4_000;
    await act(async () => {
      for (let i = 0; i < 1_300; i++) shim(`${EVIL_PAGE}?b${i}`);
    });
    expect(writes).toHaveBeenCalledTimes(1 + 1_200);
    await send(EVIL_PAGE, times(1_200, OWN));
    expect(parsedCount(parse, OWN)).toBe(1_200 + 1_200);
  }, 60_000);
});

// Round 4: `null` got past parsePageMeta and then threw in the handler, which nobody waits on (an unhandled rejection,
// which Jest fails a test for). A number, true or a string did not throw, but are no message of the app's either.
describe('A2-L45: a message that parses as no object (null, a number, true, a string) is dropped quietly, counted as before', () => {
  const NO_OBJECT = ['null', '1', 'true', '"x"'];

  it.each(NO_OBJECT)('%s: the handler ends quietly, nothing is answered or remembered, and the page is heard after it', async (data) => {
    holdClock();
    await open(false);
    mockInjected.length = 0;
    await send(EVIL_PAGE, times(5, data));
    expect(mockInjected).toEqual([]);
    expect(mockRemember).not.toHaveBeenCalled();
    // The page's own requests and its name, asked by the app, are heard as before.
    const chain = freshId();
    await send(EVIL_PAGE, [data, request(chain, 'eth_chainId'), data, metaFrom('Evil Example'), data]);
    expect(told(chain)).toBe('ok');
    expect(mockRemember).toHaveBeenCalledWith(EVIL, 'Evil Example');
  }, 60_000);

  it.each(NO_OBJECT)('%s: counted with the tab\'s other messages: 1,200 read at once, then 300 a second, the rest dropped unread', async (data) => {
    holdClock();
    await open(false);
    const parse = spy(jest.spyOn(JSON, 'parse'));
    await send(EVIL_PAGE, times(1_300, data));
    expect(parsedCount(parse, data)).toBe(1_200);
    // The budget they spent is the one the page's name needs.
    await send(EVIL_PAGE, [metaFrom('Evil Example')]);
    expect(mockRemember).not.toHaveBeenCalled();
    now += 1_000;
    await send(EVIL_PAGE, times(400, data));
    expect(parsedCount(parse, data)).toBe(1_500);
  }, 60_000);

  it('and in the byte budget: a string as long as a message may be, 8 read at once, the 9th not', async () => {
    holdClock();
    await open(false);
    const parse = spy(jest.spyOn(JSON, 'parse'));
    const big = JSON.stringify('x'.repeat(MAX_PAGE_MESSAGE - 2));
    expect(big).toHaveLength(MAX_PAGE_MESSAGE);
    await send(EVIL_PAGE, times(9, big));
    expect(parsedCount(parse, big)).toBe(8);
  }, 60_000);

  it.each(NO_OBJECT)('%s from the page the tab is going to still moves the tab there, as any message of that page does (audit M5)', async (data) => {
    holdClock();
    await open(false);
    const going = 'https://app.example/swap';
    await act(async () => void (mockPages.get(EVIL_PAGE)!.onNavigationStateChange as Fn)({ url: going, loading: true, canGoBack: true, title: '' }));
    await send(EVIL_PAGE, [data], EVIL_PAGE);
    expect(tabUrl()).toBe(EVIL_PAGE);
    await send(EVIL_PAGE, [data], going);
    expect(tabUrl()).toBe(going);
  }, 60_000);
});
