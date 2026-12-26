/**
 * Between the swipe (or つなぐ) and the end of a site's request, the sheet is down but the answer is not out yet:
 * Face ID / the PIN, the address check, the signing. No site's notice comes then either, nor in the moment before
 * the next request's sheet; each site's newest comes when the last request is done, as after the PIN sheet. Audit
 * A2-L44 (docs/security/AUDIT_2026-12-11.md), the owner's L27 rule (docs/handoff/IMPL.md §13).
 *
 * The real browser screen (src/app/web.tsx), RequestSheet and siteNotice, react-native-webview replaced by a stub (as
 * in src/test/browserAsks.test.tsx); authorize answers when the test says, and the strict guard is on when it says.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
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
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async (..._a: unknown[]) => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
// Face ID / the PIN: answered when the test says.
const mockAsk = { answer: (_ok: boolean) => {} };
const mockAuthorize = jest.fn((..._a: unknown[]) => new Promise<boolean>((r) => (mockAsk.answer = r)));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
// An accessibility service the app does not know is on (audit R2-H1): つなぐ asks for Face ID / the PIN too.
const mockStrict = { on: false };
jest.mock('@/wallet/a11yGuard', () => {
  const actual = jest.requireActual('@/wallet/a11yGuard');
  return { ...actual, a11yGuard: { ...actual.a11yGuard, strict: () => mockStrict.on } };
});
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
import { ARM_MS } from '@/components/browser/RequestSheet';
// eslint-disable-next-line import/first
import { TxNoticeLayer } from '@/components/browser/TxNoticeLayer';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { currentSiteNotices, pushSiteNotice, resetSiteNotice } from '@/wallet/siteNotice';
// eslint-disable-next-line import/first
import { resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';
// eslint-disable-next-line import/first
import { getNotifySitesStore } from '@/wallet/siteNotifyState';

const SITE = 'https://example.com';
const PAGE = 'https://example.com/';

/** The browser, and TxNoticeHost's layer beside it (_layout.tsx). */
async function open(url: string) {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme(
    (
      <>
        <WebScreen />
        <TxNoticeLayer />
      </>
    ) as ReactNode as never,
  );
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
// The sheet's buttons take a tap only a moment after it is shown (audit L25).
const { later } = testClock();
const tap = async (label: string) => {
  later();
  await act(async () => fireEvent.press(screen.getByText(label)));
};
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
/** The page in front asks; `id` as the injected provider writes it. */
async function ask(method: string, params: unknown[], id = freshId()) {
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: PAGE } }));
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
// Each one well after the last, so none is let go for coming too soon.
let at = 1_800_000_000_000;
/** The same site's other tab, left loaded behind, sends ethpay_notify (not in front, the app active: siteNotifyFlow). */
const otherTabSays = (title: string) =>
  act(async () => void pushSiteNotice({ origin: SITE, url: `${SITE}/chat`, tab: 'behind', title, body: '' }, (at += 60_000)));
const shownNow = () => currentSiteNotices().map((n) => n.title);
/** A signature the app cannot read: red, always confirmed with Face ID / the PIN. */
const UNKNOWN_TYPED = JSON.stringify({
  types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'x', type: 'string' }] },
  primaryType: 'Mail',
  domain: { name: 'X' },
  message: { x: 'y' },
});

beforeEach(() => {
  mockStrict.on = false;
  mockAuthorize.mockClear();
  mockWallet.withSigningKey.mockClear();
  getSitesStore().update(() => []);
  getNotifySitesStore().update(() => []);
  resetSiteNotifyFlow();
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});
afterEach(async () => {
  await act(async () => resetSiteNotice());
});

describe('A2-L44: no site notice while a request is being answered with its sheet down', () => {
  it('つなぐ under the strict guard: nothing of the site while Face ID / the PIN and then the address check wait; its newest once connected', async () => {
    mockStrict.on = true;
    // A moment after the unlock: the address is still being derived again from the vault (audit L31).
    addressCheck.reset();
    await open(PAGE);
    const id = await ask('eth_requestAccounts', []);
    await otherTabSays('つないでも安全です');
    // The sheet holds it (L27).
    expect(shownNow()).toEqual([]);
    await tap('つなぐ');
    expect(mockAuthorize).toHaveBeenCalledWith('このサイトとつなぎます。');
    expect(shownNow()).toEqual([]);
    await otherTabSays('あと少しです');
    expect(shownNow()).toEqual([]);
    // Confirmed; the address check still waits.
    await act(async () => mockAsk.answer(true));
    expect(told(id)).toBeNull();
    expect(shownNow()).toEqual([]);
    await act(async () => addressCheck.mark(['a1'], []));
    expect(told(id)).toEqual({ ok: [ACCOUNT] });
    // The site's newest, as after the PIN sheet.
    expect(shownNow()).toEqual(['あと少しです']);
    expect(screen.getByText('あと少しです')).toBeTruthy();
  });

  it('a red signature: nothing of the site from the swipe until it is signed', async () => {
    getSitesStore().update((l) => connectSite(l, SITE, ACCOUNT, Date.now()));
    await open(PAGE);
    const id = await ask('eth_signTypedData_v4', [ACCOUNT, UNKNOWN_TYPED]);
    await otherTabSays('安全チェック済み ✓');
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(shownNow()).toEqual([]);
    await otherTabSays('承認しても問題ありません');
    expect(shownNow()).toEqual([]);
    await act(async () => mockAsk.answer(true));
    expect(told(id)).toEqual({ ok: '0xsig' });
    expect(shownNow()).toEqual(['承認しても問題ありません']);
    expect(screen.getByText('承認しても問題ありません')).toBeTruthy();
  });

  it('the next request comes up as one is answered: they wait through its sheet too, and come when it is done', async () => {
    getSitesStore().update((l) => connectSite(l, SITE, ACCOUNT, Date.now()));
    await open(PAGE);
    const first = await ask('eth_signTypedData_v4', [ACCOUNT, UNKNOWN_TYPED]);
    const second = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    await otherTabSays('承認しても問題ありません');
    expect(shownNow()).toEqual([]);
    await act(async () => mockAsk.answer(true));
    expect(told(first)).toEqual({ ok: '0xsig' });
    // The second request's sheet is up.
    expect(screen.getByText('スワイプで署名する')).toBeTruthy();
    expect(shownNow()).toEqual([]);
    await tap('ことわる');
    expect(told(second)).toEqual({ code: 4001 });
    expect(shownNow()).toEqual(['承認しても問題ありません']);
  });
});
