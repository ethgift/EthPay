/**
 * What stops a site that keeps asking (M17's pause and block, L25's day-long no to notifying, the line of requests
 * that wait) holds for the name the screen gives it, its registrable domain with a port other than the scheme's own,
 * not only for the exact origin; a request whose page has left its tab is told no, not shown over the next page; and
 * one tab's line has a limit of its own. Audit A2-L14 (docs/security/AUDIT_2026-12-11.md, PoC
 * F03-04-code/originKeys.test.tsx with its expectations turned).
 *
 * The real browser screen (src/app/web.tsx), the real siteAsks / siteNotifyFlow / askThrottle and RequestSheet,
 * react-native-webview replaced by a stub (as in src/test/browserAsks.test.tsx).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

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
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const MAIN_ACCOUNT = { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' };
const mockAccounts = { wallets: [], accounts: [MAIN_ACCOUNT], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
const mockWalletSheet: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/components/browser/WalletSheet', () => ({
  WalletSheet: (props: Record<string, unknown>) => {
    mockWalletSheet.props = props;
    return null;
  },
}));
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
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { resetSiteAsks, siteBlocked, siteMayAsk } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { notifyTurnedDown, resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';
// eslint-disable-next-line import/first
import { getNotifySitesStore } from '@/wallet/siteNotifyState';

async function open(url: string) {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockToast.mockClear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
// The sheet's buttons take a tap only a moment after it is shown (audit L25).
const { later } = testClock();
const tap = async (label: string) => {
  later();
  await act(async () => fireEvent.press(screen.getByText(label)));
};
type Fn = (x: unknown) => void;
const call = async (name: string, arg: unknown) => {
  await act(async () => (mockWeb.props![name] as Fn)(arg));
};
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
/** The page at `from` asks; `id` as the injected provider writes it. */
async function ask(method: string, params: unknown[], from: string, id = freshId()) {
  await act(async () => (mockWeb.props!.onMessage as Fn)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: from } }));
  return id;
}
/** What the page was told for request `id`: 'ok' with the value, or the error's code; null while it waits. */
function told(id: string): { ok: unknown } | { code: number } | null {
  const q = JSON.stringify(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const c of mockWeb.injected) {
    const ok = c.match(new RegExp(`__ethpay\\.resolve\\(${q}, (.*)\\); true;$`));
    if (ok) return { ok: JSON.parse(ok[1]) };
    const no = c.match(new RegExp(`__ethpay\\.reject\\(${q}, (-?\\d+),`));
    if (no) return { code: Number(no[1]) };
  }
  return null;
}
/** A top-frame load the library reports as finished (onNavigationStateChange, then onLoad). */
const loaded = async (url: string) => {
  await call('onNavigationStateChange', { url, loading: true, canGoBack: true, title: '' });
  await call('onLoad', { nativeEvent: { url } });
};
const tabUrl = () => {
  const s = browserTabs.get();
  return s.tabs.find((x) => x.id === s.current)?.url;
};
/** The site names on the sheet now (SiteName: the small part before the registrable domain, and the domain). */
const sheetSite = () => {
  const sub = screen.queryAllByTestId('site-sub').map((x) => String(x.props.children));
  const reg = screen.queryAllByTestId('site-registrable').map((x) => String([].concat(x.props.children)[0]));
  return { sub, reg };
};
const connectAsk = (from: string) => ask('eth_requestAccounts', [], from);

beforeEach(() => {
  mockAccounts.accounts = [MAIN_ACCOUNT];
  mockAccounts.activeId = 'a1';
  getSitesStore().update(() => []);
  getNotifySitesStore().update(() => []);
  resetSiteNotifyFlow();
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A2-L14: what stops a site holds for the name the screen gives it', () => {
  it('blocked as "evil.example" from a.evil.example: b.evil.example and plain http are told no without a sheet, until the block is taken back', async () => {
    await open('https://a.evil.example/');
    for (let i = 0; i < 3; i++) {
      await connectAsk('https://a.evil.example/');
      await tap('やめる');
    }
    expect(screen.getByText('evil.example からの依頼を 1 分止めます')).toBeTruthy();
    await tap('このサイトをブロック');
    expect(mockToast).toHaveBeenCalledWith('evil.example をブロックしました');
    for (const name of ['https://a.evil.example', 'https://b.evil.example', 'http://a.evil.example', 'https://evil.example']) {
      expect(siteBlocked(name)).toBe(true);
      expect(siteMayAsk(name)).toBe(false);
    }
    // Other sites are not touched; nor is someone else's page on a shared host.
    expect(siteMayAsk('https://other.example')).toBe(true);
    expect(siteMayAsk('https://evil.github.io')).toBe(true);

    // The same page moves to another name under the same registrable domain (wildcard DNS and certificate).
    await loaded('https://b.evil.example/');
    expect(tabUrl()).toBe('https://b.evil.example/');
    // The wallet sheet still says the site is blocked.
    expect(mockWalletSheet.props?.blocked).toBe(true);
    const again = await connectAsk('https://b.evil.example/');
    expect(told(again)).toEqual({ code: 4001 });
    expect(screen.queryByText('つなぐ')).toBeNull();
    await loaded('http://evil.example/');
    const plain = await connectAsk('http://evil.example/');
    expect(told(plain)).toEqual({ code: 4001 });
    expect(screen.queryByText('つなぐ')).toBeNull();

    // ブロックをやめる on any page of it takes the block back for the whole name.
    await act(async () => (mockWalletSheet.props!.onUnblock as () => void)());
    expect(mockWalletSheet.props?.blocked).toBe(false);
    await connectAsk('http://evil.example/');
    expect(screen.getByText('つなぐ')).toBeTruthy();
  });

  it('a port other than the default is part of the name on the screen; what stops the site holds for every port (A3-L8)', async () => {
    await open('https://a.evil.example:8443/');
    for (let i = 0; i < 3; i++) {
      await connectAsk('https://a.evil.example:8443/');
      await tap('やめる');
    }
    expect(screen.getByText('evil.example:8443 からの依頼を 1 分止めます')).toBeTruthy();
    await tap('このサイトをブロック');
    expect(mockToast).toHaveBeenCalledWith('evil.example:8443 をブロックしました');
    for (const name of ['https://a.evil.example:8443', 'https://b.evil.example:8443', 'http://evil.example:8443']) expect(siteMayAsk(name)).toBe(false);
    // Audit A3-L8: the screen names the port, but the block holds without it and on any other port too.
    expect(siteMayAsk('https://a.evil.example')).toBe(false);
    expect(siteMayAsk('https://evil.example:8444')).toBe(false);
  });

  it('a page that moves to a new name after each no is stopped after the third, and the pause is shown over it', async () => {
    await open('https://n0.evil.example/');
    let shown = 0;
    for (let i = 0; i < 20; i++) {
      const name = `https://n${i}.evil.example`;
      if (i > 0) await loaded(`${name}/`);
      const id = await connectAsk(`${name}/`);
      if (screen.queryByText('つなぐ')) {
        shown += 1;
        await tap('やめる');
      }
      expect(told(id)).toEqual({ code: 4001 });
    }
    // As M17 meant it (browser-links.md 10, "111000…"): three sheets, then a minute without.
    expect(shown).toBe(3);
    expect(tabUrl()).toBe('https://n19.evil.example/');
    expect(screen.getByText('evil.example からの依頼を 1 分止めます')).toBeTruthy();
  });

  it('one line for the name in a tab: a page that moves on cannot queue more under the next name, and what its old name left is told no', async () => {
    await open('https://a.evil.example/');
    const ids: string[] = [];
    for (const n of ['a', 'b', 'c', 'd']) {
      if (n !== 'a') await loaded(`https://${n}.evil.example/`);
      for (let i = 0; i < 4; i++) ids.push(await connectAsk(`https://${n}.evil.example/`));
    }
    const answers = ids.map(told);
    // a.'s first three wait; everything after them is told so at once.
    expect(answers.slice(0, 3)).toEqual([null, null, null]);
    expect(answers.slice(3)).toEqual(Array(13).fill({ code: -32005 }));
    expect(tabUrl()).toBe('https://d.evil.example/');
    // The sheet that was up before the page moved stays until it is answered; つなぐ on it is refused (approve).
    expect(sheetSite()).toEqual({ sub: ['a.'], reg: ['evil.example'] });
    await tap('つなぐ');
    expect(told(ids[0])).toEqual({ code: 4001 });
    // What a. left waiting is told no, not shown over d.'s page.
    expect(told(ids[1])).toEqual({ code: 4001 });
    expect(told(ids[2])).toEqual({ code: 4001 });
    expect(screen.queryByText('つなぐ')).toBeNull();
    expect(getSitesStore().get()).toEqual([]);
  });

  it('a no to notifying on r1.chat.example holds for r2.chat.example', async () => {
    await open('https://r1.chat.example/');
    const first = await ask('ethpay_requestNotifications', [], 'https://r1.chat.example/');
    expect(screen.getByText('受け取る')).toBeTruthy();
    await tap('やめる');
    expect(told(first)).toEqual({ code: 4001 });
    expect(notifyTurnedDown('https://r1.chat.example')).toBe(true);
    expect(notifyTurnedDown('https://r2.chat.example')).toBe(true);
    await loaded('https://r2.chat.example/');
    const other = await ask('ethpay_requestNotifications', [], 'https://r2.chat.example/');
    expect(told(other)).toEqual({ code: 4001 });
    expect(screen.queryByText('受け取る')).toBeNull();
  });
});

describe('A2-L14: a request whose page has left its tab, and the line of one tab', () => {
  it('what a site has waiting is told no when its turn comes if the tab has moved to another site, and never shown', async () => {
    await open('https://one.example/');
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await connectAsk('https://one.example/'));
    expect(ids.map(told)).toEqual([null, null, null]);
    await loaded('https://two.example/');
    expect(sheetSite()).toEqual({ sub: [], reg: ['one.example'] });
    await tap('やめる');
    expect(ids.map(told)).toEqual([{ code: 4001 }, { code: 4001 }, { code: 4001 }]);
    expect(screen.queryByText('つなぐ')).toBeNull();
  });

  it('one tab has at most 6 requests waiting, of all sites together', async () => {
    await open('https://one.example/');
    const ids: string[] = [];
    for (const site of ['one', 'two', 'three']) {
      if (site !== 'one') await loaded(`https://${site}.example/`);
      for (let i = 0; i < 3; i++) ids.push(await connectAsk(`https://${site}.example/`));
    }
    const answers = ids.map(told);
    expect(answers.slice(0, 6)).toEqual(Array(6).fill(null));
    expect(answers.slice(6)).toEqual(Array(3).fill({ code: -32005 }));
  });

  it("a request from a page whose load the tab has not taken in yet is shown as before, and can be approved once it has loaded", async () => {
    await open('https://a.example/');
    // The tab starts for b.example, which sends it on to c.example without the WebView saying so; c.example's page
    // asks before its load has ended.
    await call('onNavigationStateChange', { url: 'https://b.example/', loading: true, canGoBack: true, title: '' });
    const id = await connectAsk('https://c.example/');
    expect(told(id)).toBeNull();
    expect(sheetSite()).toEqual({ sub: [], reg: ['c.example'] });
    await call('onLoad', { nativeEvent: { url: 'https://c.example/' } });
    await tap('つなぐ');
    expect(told(id)).toEqual({ ok: [ACCOUNT] });
  });
});
