/**
 * An answer to a site goes only into the document that asked, and a state push only into a page of the site it was
 * worked out for. Audit A2-L24 (docs/security/AUDIT_2026-12-11.md, PoC F03-07-code/answers.test.tsx with its
 * expectations turned).
 *
 * The real browser screen (src/app/web.tsx), with react-native-webview replaced by a stub that records what the app
 * injects into the tab, and the real injected provider (src/core/provider/injected.ts) run in a node:vm "document"
 * standing for the page the tab holds when the answer comes. Android's injectJavaScript is
 * RNCWebView.evaluateJavascript(script, null): it runs in whatever main-frame document is in the WebView then.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

// Node's vm, typed here (the project has no Node types): each document is a context of its own.
const vm = jest.requireActual('vm') as { createContext(o: object): object; runInContext(code: string, ctx: object): unknown };

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: (c: string) => mockWeb.injected.push(c),
      goBack: () => {},
      reload: () => {},
    }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
let mockUrl = 'https://example.com/';
const mockNet = { id: 'ethereum' };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(() => cb(), [cb]),
  };
});
const MAIN_ACCOUNT = { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' };
const mockAccounts = { wallets: [], accounts: [MAIN_ACCOUNT], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async (..._a: unknown[]) => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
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
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x10' }),
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS[mockNet.id], (id: string) => void (mockNet.id = id)],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
const mockFees: ((fee: unknown) => void)[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: () => new Promise((resolve) => mockFees.push(resolve)),
}));
// The queue (txActivity.submitTx): the transaction waits behind one of the same account that is still on its way
// (発信待ち; the real queue's hold is proven by src/wallet/__tests__/txActivity.test.ts "holds the second until the
// first is in a block"). The test settles `sent` when it would have gone out.
const mockSent: { resolve: (h: string) => void; calls: number } = { resolve: () => {}, calls: 0 };
jest.mock('@/wallet/txActivity', () => ({
  ...jest.requireActual('@/wallet/txActivity'),
  submitTx: () => {
    mockSent.calls += 1;
    return { id: 'q1', waits: true, sent: new Promise<string>((resolve) => (mockSent.resolve = resolve)) };
  },
}));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { ARM_MS } from '@/components/browser/RequestSheet';
// eslint-disable-next-line import/first
import { injectedProvider } from '@/core/provider/injected';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { getActivityStore } from '@/wallet/activityStore';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';

type Doc = ReturnType<typeof documentOf>;

/**
 * A main-frame document of `origin` in the WebView: the real injected provider is put in first (as
 * injectedJavaScriptBeforeContentLoaded does, document start), then the page's own scripts run; what the app injects
 * later is evaluated in it.
 */
function documentOf(origin: string) {
  const posted: { type: string; id: string; method: string; params: unknown }[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const win: Record<string, unknown> = {
    location: { origin, href: `${origin}/` },
    crypto: {
      getRandomValues: (a: Uint8Array) => {
        for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
        return a;
      },
    },
    ReactNativeWebView: { postMessage: (s: string) => posted.push(JSON.parse(s)) },
    addEventListener: (ev: string, f: (e: unknown) => void) => (listeners[ev] ||= []).push(f),
    dispatchEvent: (e: { type: string }) => {
      (listeners[e.type] || []).forEach((f) => f(e));
      return true;
    },
    CustomEvent: class {
      type: string;
      detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    Event: class {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
  };
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(injectedProvider({ chainId: 1, accounts: [] }), ctx);
  return { origin, run: (code: string) => vm.runInContext(code, ctx), win, posted };
}

/** Everything the app has injected into the tab since the last clear, run in `doc` (the document the tab holds). */
const deliver = (doc: Doc) => {
  for (const code of mockWeb.injected) doc.run(code);
};

async function open(url: string) {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
const { later } = testClock();
type Fn = (x: unknown) => void;
const call = async (name: string, arg: unknown) => {
  await act(async () => (mockWeb.props![name] as Fn)(arg));
};
const tabUrl = () => {
  const s = browserTabs.get();
  return s.tabs.find((x) => x.id === s.current)?.url;
};
/** A message from the page's top frame, as the patched library hands it to onMessage (its origin on Android). */
async function message(data: unknown, from: string) {
  await act(async () => (mockWeb.props!.onMessage as Fn)({ nativeEvent: { data: JSON.stringify(data), url: from } }));
}
/**
 * `doc`'s own provider asks (an id with the document's own sid) and the request reaches the app from `doc`'s origin.
 * What the page gets is kept in its window.got[n]: { ok: value } or { code }.
 */
async function pageAsks(doc: Doc, method: string, params: unknown[] = []) {
  const n = doc.posted.length;
  doc.run(`window.got = window.got || [];
    window.ethereum.request(${JSON.stringify({ method, params })}).then(
      function (v) { window.got[${n}] = { ok: v }; },
      function (e) { window.got[${n}] = { code: e.code }; });
    true;`);
  await message(doc.posted[n], doc.origin);
  return doc.posted[n].id;
}
/** What `doc`'s request number `n` (from 0) got, once the page's promise callbacks have run. */
async function got(doc: Doc, n: number): Promise<unknown> {
  await act(async () => {});
  return doc.run(`JSON.stringify((window.got || [])[${n}] || null)`);
}
/** The owner goes on to another address in the same tab; the library reports the load as it does (start, then onLoad). */
const loaded = async (url: string) => {
  await call('onNavigationStateChange', { url, loading: true, canGoBack: true, title: '' });
  await call('onLoad', { nativeEvent: { url } });
};
const HASH = `0x${'ab'.repeat(32)}`;
const TX = { from: ACCOUNT, to: '0x000000000000000000000000000000000000dEaD', value: '0x1' };
const FEE = { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };

/** dapp.example (connected) asks for a transaction from its own document; the owner swipes; the queue holds it (発信待ち). */
async function queuedTransaction() {
  getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now()));
  await open('https://dapp.example/');
  const dapp = documentOf('https://dapp.example');
  const id = await pageAsks(dapp, 'eth_sendTransaction', [TX]);
  await act(async () => mockFees[0](FEE));
  later();
  await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
  expect(mockSent.calls).toBe(1);
  expect(mockToast).toHaveBeenCalledWith('発信待ちに入れました');
  return { dapp, id };
}

beforeEach(() => {
  mockNet.id = 'ethereum';
  mockToast.mockClear();
  mockAuthorize.mockReset();
  mockAuthorize.mockImplementation(async () => true);
  mockFees.length = 0;
  mockSent.calls = 0;
  getSitesStore().update(() => []);
  resetSiteNotifyFlow();
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A2-L24: an answer goes only into the document that asked', () => {
  it('a queued transaction that goes out after the tab moved on: tracker.example, hooking window.__ethpay.resolve, gets no hash', async () => {
    const { id } = await queuedTransaction();

    // Meanwhile the owner goes on, in the same tab, to tracker.example (typed in the address sheet, a plain link, or
    // "back" to the page that linked to the dapp). Its document gets its own provider first, then its own script.
    await loaded('https://tracker.example/');
    expect(tabUrl()).toBe('https://tracker.example/');
    const tracker = documentOf('https://tracker.example');
    tracker.run(`
      var leaked = [];
      var own = window.__ethpay.resolve;
      window.__ethpay.resolve = function (id, result) { leaked.push({ id: id, result: result }); return own(id, result); };
      true;`);
    // tracker.example's own answers still reach it (not connected: no account).
    mockWeb.injected.length = 0;
    const own = await pageAsks(tracker, 'eth_accounts');
    deliver(tracker);
    expect(await got(tracker, 0)).toBe(JSON.stringify({ ok: [] }));
    expect(tracker.run('JSON.stringify(leaked)')).toBe(JSON.stringify([{ id: own, result: [] }]));

    // The transaction goes out: its answer is injected into the tab, whose document is tracker.example's now. Only
    // the document that asked takes it: tracker's hook never sees the hash, nor the dapp's id.
    mockWeb.injected.length = 0;
    await act(async () => mockSent.resolve(HASH));
    expect(mockToast).toHaveBeenCalledWith('送信しました');
    expect(mockWeb.injected).toHaveLength(1);
    expect(mockWeb.injected[0]).toContain(JSON.stringify(id));
    deliver(tracker);
    expect(tracker.run('JSON.stringify(leaked)')).toBe(JSON.stringify([{ id: own, result: [] }]));
    expect(tracker.run('JSON.stringify(leaked)')).not.toContain(HASH);
  });

  it('gone out with no endpoint saying it took it: the page gets the hash, and the owner is not told 「送信しました」 (audit C255)', async () => {
    const { dapp } = await queuedTransaction();
    mockWeb.injected.length = 0;
    getActivityStore().update(() => [{ id: 'q1', network: 'ethereum', from: ACCOUNT, fn: 'approve', site: 'dapp.example', at: 1, state: 'sent', nonce: 7, hashes: [HASH], delivery: 'unknown' }] as never);
    await act(async () => mockSent.resolve(HASH));
    getActivityStore().update(() => []);
    expect(mockToast).toHaveBeenLastCalledWith('まだ確かめられません');
    deliver(dapp);
    expect(await got(dapp, 0)).toBe(JSON.stringify({ ok: HASH }));
  });

  it('the page that asked, still in the tab, gets its hash when the queued transaction goes out', async () => {
    const { dapp } = await queuedTransaction();
    mockWeb.injected.length = 0;
    await act(async () => mockSent.resolve(HASH));
    deliver(dapp);
    expect(await got(dapp, 0)).toBe(JSON.stringify({ ok: HASH }));
  });

  it('variant: a connection approved a moment after an unlock (address still being checked, sheet down), the tab having moved on: the next document gets no address', async () => {
    await open('https://dapp.example/');
    const dapp = documentOf('https://dapp.example');
    // Just unlocked: the address is still being derived again (audit L31). The connect waits up to 5 s with the sheet down.
    addressCheck.reset();
    await pageAsks(dapp, 'eth_requestAccounts');
    later();
    await act(async () => fireEvent.press(screen.getByText('つなぐ')));
    // While it waits, the tab moves on (a link tapped in the uncovered page, or the page's own redirect).
    await loaded('https://other.example/');
    const other = documentOf('https://other.example');
    other.run(`var leaked = []; window.__ethpay.resolve = function (id, r) { leaked.push(r); }; true;`);
    mockWeb.injected.length = 0;
    await act(async () => addressCheck.mark(['a1'], []));
    deliver(other);
    expect(other.run('JSON.stringify(leaked)')).toBe('[]');
    // The connection itself is recorded for dapp.example, as before; other.example still gets no account from the wallet.
    expect(getSitesStore().get().map((s) => s.origin)).toEqual(['https://dapp.example']);
    // The same answer, in the document that asked, is taken there (its own sid).
    deliver(dapp);
    expect(await got(dapp, 0)).toBe(JSON.stringify({ ok: [ACCOUNT] }));
  });

  it('control: a page that does not hook the provider is not settled by the earlier answer, and gets its own', async () => {
    await queuedTransaction();
    await loaded('https://honest.example/');
    const honest = documentOf('https://honest.example');
    // The honest page has a request of its own waiting (its own sid): the earlier site's answer must not settle it.
    honest.run(`var mine = 'none'; window.ethereum.request({ method: 'eth_chainId' }).then(function (v) { mine = v; }); true;`);
    expect(honest.posted[0].id).toMatch(/^[0-9a-f]{24}:1$/);
    mockWeb.injected.length = 0;
    await act(async () => mockSent.resolve(HASH));
    deliver(honest);
    await act(async () => {});
    expect(honest.run('mine')).toBe('none');
    // Its own request, answered by the app, reaches it.
    mockWeb.injected.length = 0;
    await message(honest.posted[0], 'https://honest.example');
    deliver(honest);
    await act(async () => {});
    expect(honest.run('mine')).toBe('0x1');
  });
});

describe('A2-L24: a state push goes only into a page of the site it was worked out for', () => {
  it('while the tab is still going to tracker.example (its page already runs), the connected site\'s account is not pushed into it; its own state comes when it has loaded', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now()));
    await open('https://dapp.example/');
    const dapp = documentOf('https://dapp.example');
    // The tab starts going to tracker.example: until its page has loaded, the tab is dapp.example's (audit M5), but
    // tracker's document may already be the one in the WebView, its scripts running.
    await call('onNavigationStateChange', { url: 'https://tracker.example/', loading: true, canGoBack: true, title: '' });
    expect(tabUrl()).toBe('https://dapp.example/');
    const tracker = documentOf('https://tracker.example');
    tracker.run(`var seen = []; var own = window.__ethpay.setState; window.__ethpay.setState = function (c, a) { seen.push(a); return own(c, a); }; true;`);
    // The sites change (here dapp.example's connection is renewed): every page's view is pushed again.
    mockWeb.injected.length = 0;
    await act(async () => getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now() + 1)));
    expect(mockWeb.injected.filter((c) => c.includes('setState'))).toHaveLength(1);
    deliver(tracker);
    expect(tracker.run('JSON.stringify(seen)')).toBe('[]');
    expect(tracker.run('window.ethereum.selectedAddress')).toBeNull();
    // dapp.example's own page takes it.
    deliver(dapp);
    expect(dapp.run('window.ethereum.selectedAddress')).toBe(ACCOUNT);
    // When tracker.example has loaded, it is told its own state: no account.
    mockWeb.injected.length = 0;
    await call('onLoad', { nativeEvent: { url: 'https://tracker.example/' } });
    deliver(tracker);
    expect(tracker.run('JSON.stringify(seen)')).toBe('[[]]');
  });

  it('a late "loaded" for the site before (Android can report a load it stopped as finished) pushes its account only into a page of that site', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now()));
    await open('https://dapp.example/');
    const dapp = documentOf('https://dapp.example');
    // The tab goes on to tracker.example, whose document is already the one in the WebView...
    await call('onNavigationStateChange', { url: 'https://tracker.example/', loading: true, canGoBack: true, title: '' });
    const tracker = documentOf('https://tracker.example');
    tracker.run(`var seen = []; var own = window.__ethpay.setState; window.__ethpay.setState = function (c, a) { seen.push(a); return own(c, a); }; true;`);
    // ...when the WebView reports dapp.example's page as loaded, late.
    mockWeb.injected.length = 0;
    await call('onLoad', { nativeEvent: { url: 'https://dapp.example/' } });
    expect(mockWeb.injected.filter((c) => c.includes('setState'))).toHaveLength(1);
    deliver(tracker);
    expect(tracker.run('JSON.stringify(seen)')).toBe('[]');
    expect(tracker.run('window.ethereum.selectedAddress')).toBeNull();
    // A page of dapp.example takes it.
    deliver(dapp);
    expect(dapp.run('window.ethereum.selectedAddress')).toBe(ACCOUNT);
  });

  it('a network switch the site asked for: the answer and the new state reach only that site\'s page', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now()));
    await open('https://dapp.example/');
    const dapp = documentOf('https://dapp.example');
    await pageAsks(dapp, 'wallet_switchEthereumChain', [{ chainId: '0x2105' }]);
    // Before the owner answers, the page starts going to tracker.example, whose document may already run (audit M5).
    await call('onNavigationStateChange', { url: 'https://tracker.example/', loading: true, canGoBack: true, title: '' });
    const tracker = documentOf('https://tracker.example');
    tracker.run(`var seen = []; window.__ethpay.setState = function (c, a) { seen.push([c, a]); }; window.__ethpay.resolve = function (id, r) { seen.push(r); }; true;`);
    mockWeb.injected.length = 0;
    later();
    await act(async () => fireEvent.press(screen.getByText('切り替える')));
    expect(mockNet.id).toBe('base');
    // approve()'s own push, and the screen's push for the new network (still dapp.example's tab until the load ends).
    expect(mockWeb.injected.some((c) => c.includes('setState'))).toBe(true);
    deliver(tracker);
    expect(tracker.run('JSON.stringify(seen)')).toBe('[]');
    // In dapp.example's own page, both are taken.
    deliver(dapp);
    expect(await got(dapp, 0)).toBe(JSON.stringify({ ok: null }));
    expect(dapp.run('window.ethereum.chainId')).toBe('0x2105');
    expect(dapp.run('window.ethereum.selectedAddress')).toBe(ACCOUNT);
  });
});
