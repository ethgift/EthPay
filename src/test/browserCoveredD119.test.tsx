/**
 * D119 (audit A2-L39): while another wallet screen lies over the browser (a history opened from a transaction's
 * notice), a site's request (connect, switch, sign, send) waits, its sheet not drawn over that screen; it comes once
 * the browser is in view again. A sheet up when another screen comes goes down, and comes back on return. An ask to
 * open another app (mail, phone) is not shown while covered, nor later. Another app in front changes nothing (not a
 * blur of the screen: not modelled here).
 *
 * The browser screen (src/app/web.tsx) with react-native-webview stubbed, as in browserAsks.test.tsx; the screen's
 * focus is driven by the test.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = {
  props: null,
  injected: [],
};
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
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
const mockFocus = { on: true, listeners: new Set<(on: boolean) => void>() };
const mockNet = { id: 'ethereum' };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({
      back: jest.fn(),
      push: jest.fn(),
      dismissTo: jest.fn(),
    }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    // In view until a test lays another screen over the browser (cover) or takes it away (uncover).
    useFocusEffect: (cb: () => void | (() => void)) => {
      const [on, set] = React.useState(mockFocus.on);
      React.useEffect(() => {
        mockFocus.listeners.add(set);
        return () => void mockFocus.listeners.delete(set);
      }, []);
      React.useEffect(() => (on ? cb() : undefined), [cb, on]);
    },
  };
});
const SAVINGS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const MAIN_ACCOUNT = {
  id: 'a1',
  name: 'メイン',
  address: ACCOUNT,
  icon: 'person',
  color: 'blue',
};
const SAVINGS_ACCOUNT = {
  id: 'a2',
  name: '貯金',
  address: SAVINGS,
  icon: 'star',
  color: 'green',
};
const mockAccounts = {
  wallets: [],
  accounts: [MAIN_ACCOUNT, SAVINGS_ACCOUNT],
  activeId: 'a1',
};
const mockWallet = {
  accounts: mockAccounts,
  withSigningKey: jest.fn(async (..._a: unknown[]) => '0xsig'),
  setActiveAccount: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({
  useAuthorize: () => mockAuthorize,
}));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({
  useToast: () => ({ show: mockToast }),
}));
jest.mock('@/wallet/useAccountsStore', () => ({
  useAccountsStore: () => ({ update: jest.fn() }),
}));
const mockWalletSheet: { props: Record<string, unknown> | null } = {
  props: null,
};
jest.mock('@/components/browser/WalletSheet', () => ({
  WalletSheet: (props: Record<string, unknown>) => {
    mockWalletSheet.props = props;
    return null;
  },
}));
jest.mock('@/components/browser/TabTreePanel', () => ({
  TabTreePanel: () => null,
}));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false,
  exactTimes: async () => 'yes',
  allowedByPhone: async () => true,
  phoneCanNotify: () => true,
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));
jest.mock('@/wallet/siteMetaState', () => ({
  getSiteMeta: () => null,
  refreshSiteIcon: async () => {},
  rememberSiteName: () => {},
}));
// What the chain answers the wallet's own reads (a contract's owner, audit L17): nothing, unless a test says.
type MockRead = { address: string; functionName: string };
const mockChain: {
  reads: MockRead[];
  answer: (r: MockRead) => Promise<unknown>;
} = { reads: [], answer: () => Promise.reject(new Error('revert')) };
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({
      request: async () => '0x',
      readContract: (r: MockRead) => {
        mockChain.reads.push(r);
        return mockChain.answer(r);
      },
    }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS[mockNet.id], (id: string) => void (mockNet.id = id)],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
// Fees come when the test says, in any order.
const mockFees: ((fee: unknown) => void)[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: () => new Promise((resolve) => mockFees.push(resolve)),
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
import type { TxRecord } from '@/core/activity/activity';
// eslint-disable-next-line import/first
import { openTx } from '@/wallet/txNotice';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';

async function open(url = 'https://example.com/') {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme((<WebScreen />) as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
  return mockWeb.props!;
}
const focus = async (on: boolean) => {
  mockFocus.on = on;
  await act(async () => mockFocus.listeners.forEach((set) => set(on)));
};
const cover = () => focus(false);
const uncover = () => focus(true);

const { later } = testClock();
const tap = async (label: string) => {
  later();
  await act(async () => fireEvent.press(screen.getByText(label)));
};
const PAGE = 'https://example.com/';
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
async function ask(method: string, params: unknown[], id = freshId(), url = PAGE) {
  await act(async () =>
    (mockWeb.props!.onMessage as (e: unknown) => void)({
      nativeEvent: {
        data: JSON.stringify({ type: 'request', id, method, params }),
        url,
      },
    }),
  );
  return id;
}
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
type Nav = (r: { url: string; isTopFrame?: boolean }) => boolean;
const nav = async (props: Record<string, unknown>, url: string) => {
  let ok = true;
  await act(async () => {
    ok = (props.onShouldStartLoadWithRequest as Nav)({ url, isTopFrame: true });
  });
  return ok;
};
const connectSheet = () => screen.queryByText('つなぐ');

beforeEach(() => {
  mockFocus.on = true;
  mockNet.id = 'ethereum';
  mockAccounts.accounts = [MAIN_ACCOUNT, SAVINGS_ACCOUNT];
  mockAccounts.activeId = 'a1';
  getSitesStore().update(() => []);
  resetSiteNotifyFlow();
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1', 'a2'], []);
});

describe('D119: no site sheet over another wallet screen', () => {
  it('a connect asked while another screen lies over the browser waits, unanswered, and its sheet comes on return', async () => {
    await open(PAGE);
    await cover();
    const id = await ask('eth_requestAccounts', []);
    expect(connectSheet()).toBeNull();
    expect(told(id)).toBeNull();
    await uncover();
    expect(connectSheet()).toBeTruthy();
    await tap('つなぐ');
    expect(told(id)).toEqual({ ok: [ACCOUNT] });
  });

  it('a sheet up when another screen comes goes down, and comes back on return', async () => {
    await open(PAGE);
    const id = await ask('eth_requestAccounts', []);
    expect(connectSheet()).toBeTruthy();
    await cover();
    expect(connectSheet()).toBeNull();
    expect(told(id)).toBeNull();
    await uncover();
    expect(connectSheet()).toBeTruthy();
    await tap('やめる');
    expect(told(id)).toEqual({ code: 4001 });
  });

  it('a network switch and a signature wait the same way', async () => {
    getSitesStore().update((l) => connectSite(l, 'https://example.com', ACCOUNT, Date.now()));
    await open(PAGE);
    await cover();
    const sw = await ask('wallet_switchEthereumChain', [{ chainId: '0x89' }]);
    const sig = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    expect(screen.queryByText(/Polygon/)).toBeNull();
    expect(told(sw)).toBeNull();
    expect(told(sig)).toBeNull();
    await uncover();
    expect(screen.queryAllByText(/Polygon/).length).toBeGreaterThan(0);
  });

  it('an ask to open another app is not shown while covered, nor later', async () => {
    const props = await open('https://shop.example/contact');
    await cover();
    expect(await nav(props, 'mailto:help@shop.example')).toBe(false);
    expect(screen.queryByText(/ほかのアプリ/)).toBeNull();
    await uncover();
    expect(screen.queryByText(/ほかのアプリ/)).toBeNull();
  });

  it('one up when another screen comes goes, and does not come back', async () => {
    const props = await open('https://shop.example/contact');
    expect(await nav(props, 'mailto:help@shop.example')).toBe(false);
    expect(screen.getByText('shop.example が、ほかのアプリ（メール）を開こうとしています')).toBeTruthy();
    await cover();
    await uncover();
    expect(screen.queryByText(/ほかのアプリ/)).toBeNull();
  });

  it('control: in view, the ask to open another app comes at once', async () => {
    const props = await open('https://shop.example/contact');
    expect(await nav(props, 'mailto:help@shop.example')).toBe(false);
    expect(screen.getByText(/ほかのアプリ/)).toBeTruthy();
  });

  it('control: in view, a connect’s sheet comes at once', async () => {
    await open(PAGE);
    await ask('eth_requestAccounts', []);
    expect(connectSheet()).toBeTruthy();
  });
});

it('A4-C318: a transaction’s notice tapped at the PIN of a site’s request does nothing: the sheet stays, the request is not answered no', async () => {
  await open();
  getSitesStore().update((l) => connectSite(l, 'https://example.com', ACCOUNT, Date.now()));
  let answer = (_yes: boolean) => {};
  mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((ok) => (answer = ok)));
  // Bytes that are no words: red, so the PIN is asked.
  const id = await ask('personal_sign', [`0x${'fe'.repeat(32)}`, ACCOUNT]);
  await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
  expect(mockAuthorize).toHaveBeenCalled();
  const record: TxRecord = { id: 't1', network: 'ethereum', from: ACCOUNT, fn: 'approve', site: 'dex.example', at: 1, state: 'done', hashes: [] };
  const closeSheet = jest.fn();
  await act(async () => openTx(record, { closeSheet }));
  expect(closeSheet).not.toHaveBeenCalled();
  expect((mockWalletSheet.props as { visible: boolean }).visible).toBe(false);
  expect(told(id)).toBeNull();
  await act(async () => answer(true));
  expect(told(id)).toEqual({ ok: '0xsig' });
  // Answered: a tapped notice opens as ever.
  await act(async () => openTx(record, { closeSheet }));
  expect(closeSheet).toHaveBeenCalledTimes(1);
  expect((mockWalletSheet.props as { visible: boolean }).visible).toBe(true);
});
