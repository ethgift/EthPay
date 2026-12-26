/**
 * What a site may put in front of the owner, and how: the wallet's browser screen (src/app/web.tsx) with
 * react-native-webview replaced by a stub that records its props, so a page's messages go through the real
 * onMessage. Audit M17, L5, L24, L25, R2-L5, R2-I2 (docs/security, browser-links.md and the round-2 report).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';
import { encodeFunctionData, parseAbi } from 'viem';

import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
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
const mockNet = { id: 'ethereum', full: false };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const SAVINGS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const MAIN_ACCOUNT = { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' };
const SAVINGS_ACCOUNT = { id: 'a2', name: '貯金', address: SAVINGS, icon: 'star', color: 'green' };
const mockAccounts = { wallets: [], accounts: [MAIN_ACCOUNT, SAVINGS_ACCOUNT], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async (..._a: unknown[]) => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
/** What the phone answers about its exact times. */
const mockPhone: { exact: () => Promise<string> } = { exact: async () => 'yes' };
/** Nothing can be written: SQLite's own words. */
const mockFull = () => {
  throw new Error('Error code 13: database or disk is full');
};
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
const mockWalletSheet: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/components/browser/WalletSheet', () => ({
  WalletSheet: (props: Record<string, unknown>) => {
    mockWalletSheet.props = props;
    return null;
  },
}));
const mockTabTree: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/components/browser/TabTreePanel', () => ({
  TabTreePanel: (props: Record<string, unknown>) => {
    mockTabTree.props = props;
    return null;
  },
}));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false,
  exactTimes: () => mockPhone.exact(),
  allowedByPhone: async () => true,
  phoneCanNotify: () => true,
  cancelSiteTimer: async () => {},
  scheduleSiteTimer: async () => 'timer',
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
// What the chain answers the wallet's own reads (a contract's owner, audit L17): nothing, unless a test says.
type MockRead = { address: string; functionName: string };
const mockChain: { reads: MockRead[]; answer: (r: MockRead) => Promise<unknown> } = { reads: [], answer: () => Promise.reject(new Error('revert')) };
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
    useNetwork: () => [NETWORKS[mockNet.id], (id: string) => (mockNet.full ? mockFull() : void (mockNet.id = id))],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [], findAnyToken: () => undefined }));
// Fees come when the test says, in any order.
const mockFees: ((fee: unknown) => void)[] = [];
const mockFeeFails: ((e: Error) => void)[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: () =>
    new Promise((resolve, reject) => {
      mockFees.push(resolve);
      mockFeeFails.push(reject);
    }),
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
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { openSite } from '@/wallet/siteNotice';
// eslint-disable-next-line import/first
import { blockSite, resetSiteAsks, siteBlocked, unblockSite } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { a11yGuard } from '@/wallet/a11yGuard';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { resetSiteNotifyFlow } from '@/wallet/siteNotifyFlow';
// eslint-disable-next-line import/first
import { allowSite, forbidSite, getNotifySitesStore, getSiteTimersStore } from '@/wallet/siteNotifyState';
// eslint-disable-next-line import/first
import { cancelWaiting, getActivityStore, setTxSigner, submitTx } from '@/wallet/txActivity';
// eslint-disable-next-line import/first
import { OWN_SHOP_READ_MS } from '@/wallet/unlistedShop';

async function open(url = 'https://example.com/') {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockToast.mockClear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
  return mockWeb.props!;
}

// The sheet's buttons take a tap only a moment after it is shown (audit L25).
const { later } = testClock();
const tap = async (label: string) => {
  later();
  await act(async () => fireEvent.press(screen.getByText(label)));
};

const tabUrls = () => browserTabs.get().tabs.map((t) => t.url);
const SITE = 'https://example.com';
const PAGE = 'https://example.com/';
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
/** The page asks; `id` as the injected provider writes it. */
async function ask(method: string, params: unknown[], id = freshId(), url = PAGE) {
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url } }));
  return id;
}
/** What the page was told for request `id`: 'ok' with the value, or the error's code. */
function told(id: string): { ok: unknown } | { code: number } | null {
  const q = JSON.stringify(id);
  for (const c of mockWeb.injected) {
    const ok = c.match(new RegExp(`__ethpay\\.resolve\\(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, (.*)\\); true;$`));
    if (ok) return { ok: JSON.parse(ok[1]) };
    const no = c.match(new RegExp(`__ethpay\\.reject\\(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, (-?\\d+),`));
    if (no) return { code: Number(no[1]) };
  }
  return null;
}
const connect = () => getSitesStore().update((l) => connectSite(l, SITE, ACCOUNT, Date.now()));
const sendTx = (value = '0x1') => ask('eth_sendTransaction', [{ from: ACCOUNT, to: '0x000000000000000000000000000000000000dEaD', value }]);
const fee = (likely: bigint) => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: likely, likelyFee: likely });

beforeEach(() => {
  mockNet.id = 'ethereum';
  mockPhone.exact = async () => 'yes';
  mockChain.reads = [];
  mockChain.answer = () => Promise.reject(new Error('revert'));
  mockAccounts.accounts = [MAIN_ACCOUNT, SAVINGS_ACCOUNT];
  mockAccounts.activeId = 'a1';
  mockWallet.withSigningKey.mockClear();
  mockFees.length = 0;
  mockFeeFails.length = 0;
  getSitesStore().update(() => []);
  getNotifySitesStore().update(() => []);
  resetSiteNotifyFlow();
  resetSiteAsks();
  // Both addresses were derived again from the vault since the unlock (audit L31).
  addressCheck.reset();
  addressCheck.mark(['a1', 'a2'], []);
});

describe('L24: a tapped notice of a site no longer allowed opens nothing', () => {
  it('the browser brings a site forward from its notice only while it may notify', async () => {
    await open('https://example.com/');
    await act(async () => openSite({ url: 'https://stopped.example/room' }));
    expect(tabUrls()).not.toContain('https://stopped.example/room');
    allowSite('https://chat.example');
    await act(async () => openSite({ url: 'https://chat.example/room' }));
    expect(tabUrls()).toContain('https://chat.example/room');
    await forbidSite('https://chat.example');
    await act(async () => openSite({ url: 'https://chat.example/other' }));
    expect(tabUrls()).not.toContain('https://chat.example/other');
  });
});

describe('L5: requests are told apart by the app\'s own number', () => {
  it('a second request under the id of one still waiting is refused, and the first stays on the sheet', async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    expect(screen.getByText('hello')).toBeTruthy();
    await ask('personal_sign', ['0x776f726c64', ACCOUNT], id);
    expect(told(id)).toEqual({ code: -32600 });
    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.queryByText('world')).toBeNull();
  });

  it("a late fee goes to its own request, never to the next one that came under the same id", async () => {
    connect();
    await open(PAGE);
    const id = await sendTx();
    expect(screen.getByText('見積もっています')).toBeTruthy();
    await tap('ことわる');
    expect(told(id)).toEqual({ code: 4001 });
    mockWeb.injected.length = 0;
    // The same id again: the first one is answered, so it may come.
    await ask('eth_sendTransaction', [{ from: ACCOUNT, to: '0x000000000000000000000000000000000000dEaD', value: '0x2' }], id);
    expect(told(id)).toBeNull();
    await act(async () => mockFees[0](fee(10n ** 18n)));
    expect(screen.getByText('見積もっています')).toBeTruthy();
    await act(async () => mockFees[1](fee(10n ** 14n)));
    expect(screen.getByText(/約 0\.0001/)).toBeTruthy();
  });
});

describe('L25: a second tap does not land on the next sheet, and a no to notifying holds', () => {
  const notifyAsk = () => ask('ethpay_requestNotifications', []);
  const pressNow = async (label: string) => act(async () => fireEvent.press(screen.getByText(label)));

  it('つなぐ then a quick second tap: the ask to notify that took its place is not answered by it', async () => {
    await open(PAGE);
    const connectId = await ask('eth_requestAccounts', []);
    const notifyId = await notifyAsk();
    await tap('つなぐ');
    expect(told(connectId)).toEqual({ ok: [ACCOUNT] });
    expect(screen.getByText('受け取る')).toBeTruthy();
    await pressNow('受け取る');
    expect(told(notifyId)).toBeNull();
    expect(getNotifySitesStore().get()).toEqual([]);
    await tap('やめる');
    expect(told(notifyId)).toEqual({ code: 4001 });
  });

  it('after a no, the site\'s asks are refused without a sheet, those waiting behind it too', async () => {
    await open(PAGE);
    const first = await notifyAsk();
    const waitingBehind = await notifyAsk();
    await tap('やめる');
    expect(told(first)).toEqual({ code: 4001 });
    expect(told(waitingBehind)).toEqual({ code: 4001 });
    expect(screen.queryByText('受け取る')).toBeNull();
    const again = await notifyAsk();
    expect(told(again)).toEqual({ code: 4001 });
    expect(screen.queryByText('受け取る')).toBeNull();
  });
});

describe('A4-I188: a request that waited behind the same one is not asked again after a yes', () => {
  it('two connections and a permission asked at once: one sheet, and each is told the address', async () => {
    await open(PAGE);
    const ids = [await ask('eth_requestAccounts', []), await ask('eth_requestAccounts', []), await ask('wallet_requestPermissions', [{ eth_accounts: {} }])];
    await tap('つなぐ');
    expect(ids.map(told)).toEqual([{ ok: [ACCOUNT] }, { ok: [ACCOUNT] }, { ok: [ACCOUNT] }]);
    expect(screen.queryByText('つなぐ')).toBeNull();
  });

  it('after a no, the second is asked', async () => {
    await open(PAGE);
    const [first, second] = [await ask('eth_requestAccounts', []), await ask('eth_requestAccounts', [])];
    await tap('やめる');
    expect(told(first)).toEqual({ code: 4001 });
    expect(told(second)).toBeNull();
    await tap('つなぐ');
    expect(told(second)).toEqual({ ok: [ACCOUNT] });
  });

  it('two switches to one network: one sheet; the one to another network behind them is asked', async () => {
    await open(PAGE);
    const to = (chainId: string) => ask('wallet_switchEthereumChain', [{ chainId }]);
    const [first, second, other] = [await to('0x2105'), await to('0x2105'), await to('0x89')];
    expect(screen.getByText(/Base に切り替えますか/)).toBeTruthy();
    await tap('切り替える');
    expect([first, second].map(told)).toEqual([{ ok: null }, { ok: null }]);
    expect(mockNet.id).toBe('base');
    expect(told(other)).toBeNull();
    expect(screen.getByText(/Polygon に切り替えますか/)).toBeTruthy();
    await tap('やめる');
    expect(told(other)).toEqual({ code: 4001 });
  });

  it('a phone with no room: the owner is told why, the site that it did not work, and the next request comes up (audit A4-J183)', async () => {
    const full = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
    await open(PAGE);
    const to = (chainId: string) => ask('wallet_switchEthereumChain', [{ chainId }]);
    const [base, polygon] = [await to('0x2105'), await to('0x89')];
    mockNet.full = true;
    await tap('切り替える');
    mockNet.full = false;
    expect(mockToast.mock.calls).toEqual([[full]]);
    expect(told(base)).toMatchObject({ code: -32603 });
    expect(mockNet.id).toBe('ethereum');
    expect(screen.getByText(/Polygon に切り替えますか/)).toBeTruthy();
    await tap('やめる');
    expect(told(polygon)).toEqual({ code: 4001 });
    const connect = await ask('eth_requestAccounts', []);
    const save = jest.spyOn(getSitesStore(), 'update').mockImplementation(mockFull);
    await tap('つなぐ');
    save.mockRestore();
    expect(told(connect)).toMatchObject({ code: -32603 });
    expect(mockToast.mock.calls).toEqual([[full], [full]]);
    expect(screen.queryByText('つなぐ')).toBeNull();
  });
});

describe('M17: a site that keeps asking after no', () => {
  it('connect: the sheet comes back twice after a no, then the site is told no at once for a minute, and may be blocked', async () => {
    await open(PAGE);
    const shown: number[] = [];
    for (let i = 0; i < 8; i++) {
      const id = await ask('eth_requestAccounts', []);
      const sheet = screen.queryByText('つなぐ');
      shown.push(sheet ? 1 : 0);
      if (sheet) await tap('やめる');
      // The page is told no either way, and asks again at once.
      expect(told(id)).toEqual({ code: 4001 });
    }
    expect(shown.join('')).toBe('11100000');
    expect(screen.getByText('example.com からの依頼を 1 分止めます')).toBeTruthy();

    // A minute later it may ask again; three more noes stop it for two minutes.
    later(60_000);
    for (let i = 0; i < 3; i++) {
      await ask('eth_requestAccounts', []);
      await tap('やめる');
    }
    expect(screen.getByText('example.com からの依頼を 2 分止めます')).toBeTruthy();

    await tap('このサイトをブロック');
    expect(siteBlocked(SITE)).toBe(true);
    expect(mockToast).toHaveBeenCalledWith('example.com をブロックしました');
    expect(screen.queryByText('このサイトをブロック')).toBeNull();
    // Blocked until the app is closed: long after the pause, still no sheet.
    later(60 * 60_000);
    const id = await ask('eth_requestAccounts', []);
    expect(told(id)).toEqual({ code: 4001 });
    expect(screen.queryByText('つなぐ')).toBeNull();
    // The block taken back (the wallet sheet's ブロックをやめる): the site may ask.
    await act(async () => unblockSite(SITE));
    await ask('eth_requestAccounts', []);
    expect(screen.getByText('つなぐ')).toBeTruthy();
  });

  it('a pause tells no to what the site still has waiting', async () => {
    connect();
    await open(PAGE);
    await ask('personal_sign', ['0x61', ACCOUNT]);
    await tap('ことわる');
    await ask('personal_sign', ['0x62', ACCOUNT]);
    await tap('ことわる');
    await ask('personal_sign', ['0x63', ACCOUNT]);
    const behind = await ask('personal_sign', ['0x64', ACCOUNT]);
    expect(told(behind)).toBeNull();
    await tap('ことわる');
    expect(told(behind)).toEqual({ code: 4001 });
    expect(screen.queryByText('ことわる')).toBeNull();
  });

  it('200 requests at once: 3 wait, the other 197 are told so at once', async () => {
    connect();
    await open(PAGE);
    const ids: string[] = [];
    for (let i = 0; i < 200; i++) ids.push(await ask('personal_sign', ['0x48656c6c6f', ACCOUNT]));
    const answers = ids.map(told);
    expect(answers.filter((a) => a === null)).toHaveLength(3);
    expect(answers.filter((a) => a !== null && 'code' in a && a.code === -32005)).toHaveLength(197);
  });

  it('the swipe on a sign sheet takes no finger for 0.7 s after it is on screen', async () => {
    connect();
    await open(PAGE);
    await ask('personal_sign', ['0x48656c6c6f', ACCOUNT]);
    const swipe = () => screen.getByLabelText('スワイプで署名する');
    expect(swipe().props['aria-disabled']).toBe(true);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      await layOutSwipe('スワイプで署名する');
      await act(async () => {
        jest.advanceTimersByTime(600);
      });
      expect(swipe().props['aria-disabled']).toBe(true);
      await act(async () => {
        jest.advanceTimersByTime(100);
      });
      expect(swipe().props['aria-disabled']).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('R2-I2: a request is approved only with the account and network it was checked against', () => {
  const connectTo = (address: string) => getSitesStore().update((l) => connectSite(l, SITE, address as `0x${string}`, Date.now()));
  const sign = () => swipeToConfirm('スワイプで署名する', { armMs: ARM_MS });

  it('signs with the account the site is connected to, not the one in use', async () => {
    mockAccounts.activeId = 'a1';
    connectTo(SAVINGS);
    await open(PAGE);
    const id = await ask('personal_sign', ['0x68656c6c6f', SAVINGS]);
    await sign();
    expect(mockWallet.withSigningKey).toHaveBeenCalledTimes(1);
    expect(mockWallet.withSigningKey.mock.calls[0][0]).toBe('a2');
    expect(told(id)).toEqual({ ok: '0xsig' });
  });

  it("the site's connection moved to another account while the sheet was up: no, and nothing is signed", async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    await act(async () => connectTo(SAVINGS));
    await sign();
    expect(mockWallet.withSigningKey).not.toHaveBeenCalled();
    expect(told(id)).toEqual({ code: 4001 });
  });

  it('the network changed while the sheet was up: no, and nothing is signed', async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    mockNet.id = 'sepolia';
    await act(async () => getSitesStore().update((l) => [...l]));
    await sign();
    expect(mockWallet.withSigningKey).not.toHaveBeenCalled();
    expect(told(id)).toEqual({ code: 4001 });
  });

  it("disconnecting the site tells no to what it has on the sheet and waiting", async () => {
    connect();
    await open(PAGE);
    const shownId = await ask('personal_sign', ['0x61', ACCOUNT]);
    const waitingId = await ask('personal_sign', ['0x62', ACCOUNT]);
    await act(async () => (mockWalletSheet.props!.onDisconnect as () => void)());
    expect(told(shownId)).toEqual({ code: 4001 });
    expect(told(waitingId)).toEqual({ code: 4001 });
    expect(screen.queryByText('ことわる')).toBeNull();
  });

  it('another account picked in the wallet sheet tells no to what the site asked', async () => {
    connect();
    await open(PAGE);
    const shownId = await ask('personal_sign', ['0x61', ACCOUNT]);
    const waitingId = await ask('personal_sign', ['0x62', ACCOUNT]);
    await act(async () => (mockWalletSheet.props!.onSelect as (id: string) => Promise<void>)('a2'));
    expect(told(shownId)).toEqual({ code: 4001 });
    expect(told(waitingId)).toEqual({ code: 4001 });
  });

  it('the connected account removed from the wallet: what the site asked with it is told no', async () => {
    connect();
    await open(PAGE);
    const shownId = await ask('personal_sign', ['0x61', ACCOUNT]);
    const waitingId = await ask('personal_sign', ['0x62', ACCOUNT]);
    mockAccounts.accounts = [SAVINGS_ACCOUNT];
    mockAccounts.activeId = 'a2';
    await act(async () => getSitesStore().update((l) => [...l]));
    expect(told(shownId)).toEqual({ code: 4001 });
    expect(told(waitingId)).toEqual({ code: 4001 });
  });

  it('a connection asked for one account in use is not given to another picked meanwhile', async () => {
    await open(PAGE);
    const id = await ask('eth_requestAccounts', []);
    mockAccounts.activeId = 'a2';
    await act(async () => getSitesStore().update((l) => [...l]));
    await tap('つなぐ');
    expect(told(id)).toEqual({ code: 4001 });
    expect(getSitesStore().get()).toEqual([]);
  });
});

describe('C287: what was approved for a site and still waits (発信待ち) is taken back with it', () => {
  // No signer is set here: what is handed over waits, as behind a transaction that is out.
  const waits = (origin: string, from: string = ACCOUNT) => {
    const tx = submitTx({ from: from as never, networkId: 'ethereum', tx: { from, to: SAVINGS, value: 1n } as never, fee: fee(1n), decoded: undefined, site: origin.replace('https://', ''), origin });
    const page = tx.sent.then(
      () => 'sent',
      (e: { reason: string }) => e.reason,
    );
    return { id: tx.id, page };
  };
  const stateOf = (id: string) => getActivityStore().get().find((x) => x.id === id)?.state;
  const select = (id: string) => act(async () => (mockWalletSheet.props!.onSelect as (id: string) => Promise<void>)(id));
  afterEach(() => getActivityStore().get().forEach((x) => cancelWaiting(x.id)));

  it('外す: only of that origin, and said how many', async () => {
    connect();
    const [a, b, other] = [waits(SITE), waits(SITE), waits('https://app.example.com')];
    await open(PAGE);
    await act(async () => (mockWalletSheet.props!.onDisconnect as () => void)());
    expect(mockToast.mock.calls).toEqual([['接続を外しました\n発信待ちの取引 2 件を取り消しました']]);
    expect(await Promise.all([a.page, b.page])).toEqual(['cancelled', 'cancelled']);
    expect([a, b, other].map((x) => stateOf(x.id))).toEqual(['cancelled', 'cancelled', 'waiting']);
  });

  it('a block: of the whole registrable domain, said with the block', async () => {
    connect();
    const [a, sub, other] = [waits(SITE), waits('https://app.example.com:8443'), waits('https://example.org')];
    await open(PAGE);
    for (let i = 0; i < 3; i++) {
      await ask('personal_sign', ['0x61', ACCOUNT]);
      await tap('ことわる');
    }
    // The pause itself takes nothing back: it only stops the asking.
    expect(stateOf(a.id)).toBe('waiting');
    await tap('このサイトをブロック');
    expect([a, sub, other].map((x) => stateOf(x.id))).toEqual(['cancelled', 'cancelled', 'waiting']);
    expect(mockToast).toHaveBeenLastCalledWith('example.com をブロックしました\n発信待ちの取引 2 件を取り消しました');
  });

  it('another address for the site: taken back, and said', async () => {
    connect();
    const a = waits(SITE);
    await open(PAGE);
    await select('a2');
    expect(await a.page).toBe('cancelled');
    expect(mockToast).toHaveBeenCalledWith('発信待ちの取引 1 件を取り消しました');
    expect(getSitesStore().get()[0].address).toBe(SAVINGS);
  });

  it('nothing waiting: nothing is said', async () => {
    connect();
    await open(PAGE);
    await select('a2');
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe('R2-L5: the sheet and the PIN name the account that signs', () => {
  const unknownTyped = JSON.stringify({
    types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'x', type: 'string' }] },
    primaryType: 'Mail',
    domain: { name: 'X' },
    message: { x: 'y' },
  });

  it('a site connected to 貯金 while メイン is in use: the sheet says so, and the PIN question names 貯金', async () => {
    mockAuthorize.mockClear();
    getSitesStore().update((l) => connectSite(l, SITE, SAVINGS as `0x${string}`, Date.now()));
    await open(PAGE);
    await ask('eth_signTypedData_v4', [SAVINGS, unknownTyped]);
    expect(screen.getByText('この署名は「貯金」でします。使用中の「メイン」ではありません。')).toBeTruthy();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledWith('「貯金」（0x3C44…93BC）で、中身の分からない署名をします。', undefined, { high: true });
    expect(mockWallet.withSigningKey.mock.calls[0][0]).toBe('a2');
  });

  it('the account in use changes while the sheet is up: the word follows it', async () => {
    connect();
    await open(PAGE);
    await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    expect(screen.queryByText(/使用中の/)).toBeNull();
    mockAccounts.activeId = 'a2';
    await act(async () => getSitesStore().update((l) => [...l]));
    expect(screen.getByText('この署名は「メイン」でします。使用中の「貯金」ではありません。')).toBeTruthy();
  });
});

describe('L31: a site is given only an address derived again from the vault since the unlock', () => {
  it('an address the vault did not give is not handed to a site', async () => {
    addressCheck.reset();
    addressCheck.mark([], ['a1']);
    await open(PAGE);
    const id = await ask('eth_requestAccounts', []);
    await tap('つなぐ');
    expect(told(id)).toEqual({ code: 4001 });
    expect(getSitesStore().get()).toEqual([]);
  });

  it('a moment after the unlock, つなぐ waits for the check and then connects', async () => {
    addressCheck.reset();
    await open(PAGE);
    const id = await ask('eth_requestAccounts', []);
    await tap('つなぐ');
    expect(told(id)).toBeNull();
    await act(async () => addressCheck.mark(['a1'], []));
    expect(told(id)).toEqual({ ok: [ACCOUNT] });
  });
});

describe('L17: a call to a shop this account owns, though this phone does not list it', () => {
  const SHOP = '0x1111111111111111111111111111111111111111';
  // setTill(2, 0xbad…bad): any call to a shop of the owner's.
  const SET_TILL = encodeFunctionData({ abi: parseAbi(['function setTill(uint32,address)']), functionName: 'setTill', args: [2, '0xbad0000000000000000000000000000000000bad'] });
  const callShop = (id?: string) => ask('eth_sendTransaction', [{ from: ACCOUNT, to: SHOP, data: SET_TILL }], id);
  const ownedBy = (owner: string) => (r: MockRead) => (r.functionName === 'isShop' ? Promise.resolve(true) : r.functionName === 'owner' ? Promise.resolve(owner) : Promise.reject(new Error('revert')));

  beforeEach(() => {
    mockNet.id = 'local';
    mockAuthorize.mockClear();
  });

  it('is red from the moment its sheet is up, and always asks: what it does with the shop is not read', async () => {
    mockChain.answer = ownedBy(ACCOUNT);
    connect();
    await open(PAGE);
    const id = await callShop();
    expect(mockChain.reads.map((r) => r.functionName)).toEqual(expect.arrayContaining(['isShop', 'owner']));
    expect(screen.getByText('あなたのお店')).toBeTruthy();
    expect(screen.getByText(/あなたのお店のコントラクトへの操作です/)).toBeTruthy();
    await act(async () => mockFees[0](fee(10n ** 14n)));
    // The owner said only large sends ask (getSiteAuthStore 'large'): one that is not read asks all the same.
    mockAuthorize.mockImplementationOnce(async () => false);
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize.mock.calls[0][2]).toEqual({ high: true });
    expect(told(id)).toEqual({ code: 4001 });
  });

  it('no sheet while the chain is asked; what it says is decided before the sheet comes; a second request under its id is refused', async () => {
    let answer: (owner: string) => void = () => {};
    mockChain.answer = (r) => (r.functionName === 'owner' ? new Promise((resolve) => (answer = resolve)) : ownedBy(ACCOUNT)(r));
    connect();
    await open(PAGE);
    const id = await callShop();
    expect(screen.queryByText(/スワイプで/)).toBeNull();
    await callShop(id);
    expect(told(id)).toEqual({ code: -32600 });
    mockWeb.injected.length = 0;
    await act(async () => answer(ACCOUNT));
    expect(screen.getByText(/あなたのお店のコントラクトへの操作です/)).toBeTruthy();
    expect(told(id)).toBeNull();
  });

  it('a shop someone else owns, or a read that fails, is shown as before', async () => {
    mockChain.answer = ownedBy(SAVINGS);
    connect();
    await open(PAGE);
    await callShop();
    expect(screen.getByText('スワイプで実行する')).toBeTruthy();
    expect(screen.queryByText('あなたのお店')).toBeNull();
    await tap('ことわる');
    mockChain.answer = () => Promise.reject(new Error('offline'));
    await callShop();
    expect(screen.getByText('スワイプで実行する')).toBeTruthy();
    expect(screen.queryByText('あなたのお店')).toBeNull();
  });

  it('A4-J202: its page made anew while the shop is asked about: it is not put in line', async () => {
    let answer: (v: unknown) => void = () => {};
    mockChain.answer = (r) => (r.functionName === 'owner' ? new Promise((resolve) => (answer = resolve)) : ownedBy(ACCOUNT)(r));
    connect();
    await open(PAGE);
    const id = await callShop();
    await ask('eth_chainId', [], 'ffffffffffffffffffffffff:1');
    expect(told(id)).toBeNull();
    await act(async () => answer(ACCOUNT));
    expect(told(id)).toEqual({ code: 4001 });
    expect(screen.queryByText(/スワイプで/)).toBeNull();
  });

  it('a read that does not come back is waited for only a moment', async () => {
    mockChain.answer = () => new Promise(() => {});
    connect();
    await open(PAGE);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      await callShop();
      expect(screen.queryByText(/スワイプで/)).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(OWN_SHOP_READ_MS);
      });
      expect(screen.getByText('スワイプで実行する')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('on a chain without a shop factory nothing is asked', async () => {
    mockNet.id = 'ethereum';
    mockChain.answer = ownedBy(ACCOUNT);
    connect();
    await open(PAGE);
    await callShop();
    expect(screen.getByText('スワイプで実行する')).toBeTruthy();
    expect(mockChain.reads.filter((r) => r.functionName === 'owner' || r.functionName === 'isShop')).toEqual([]);
  });
});

describe('A2-L18: a signature a site would be told no to is not read first', () => {
  // A long text under the router's cap that took time in step with its length squared to read (KEY_WORDS). From the
  // PoC docs/security/poc/2026-12-11/tests/G02-01-code/webDecodeFirst.test.tsx.
  const LONG = 'generat'.repeat(8_000);
  const typed = JSON.stringify({
    types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'x', type: 'string' }] },
    primaryType: 'Mail',
    domain: { name: 'X' },
    message: { x: LONG },
  });
  const decode = jest.requireActual('@/core/decode/decode');
  let readMessage: jest.SpyInstance;
  let readTyped: jest.SpyInstance;

  beforeEach(() => {
    readMessage = jest.spyOn(decode, 'decodeMessage');
    readTyped = jest.spyOn(decode, 'decodeTypedData');
  });
  afterEach(() => {
    readMessage.mockRestore();
    readTyped.mockRestore();
  });

  it('a blocked site is told no, as before, without its text or typed data being read', async () => {
    connect();
    await open(PAGE);
    await act(async () => blockSite(SITE));
    const id = await ask('personal_sign', [LONG, ACCOUNT]);
    expect(told(id)).toEqual({ code: 4001 });
    expect(readMessage).not.toHaveBeenCalled();
    const typedId = await ask('eth_signTypedData_v4', [ACCOUNT, typed]);
    expect(told(typedId)).toEqual({ code: 4001 });
    expect(readTyped).not.toHaveBeenCalled();
  });

  it('with three waiting, a fourth is told so, as before, without being read', async () => {
    connect();
    await open(PAGE);
    for (const data of ['0x61', '0x62', '0x63']) expect(told(await ask('personal_sign', [data, ACCOUNT]))).toBeNull();
    expect(readMessage).toHaveBeenCalledTimes(3);
    const id = await ask('personal_sign', [LONG, ACCOUNT]);
    expect(told(id)).toEqual({ code: -32005 });
    expect(readMessage).toHaveBeenCalledTimes(3);
  });
});

// Found 2026-12-17: when a site's transaction could not be estimated, the toast came, and the row went on saying
// 「見積もっています」 for as long as the sheet was up.
describe("a site's transaction whose fee cannot be worked out", () => {
  // Audit A4, C301: no answer is not a no.
  it('an RPC that does not answer: the row says that there is no estimate, and nothing says that it would fail', async () => {
    connect();
    await open(PAGE);
    await sendTx();
    await act(async () => mockFeeFails[0](new Error('HTTP request failed. Status: 503')));
    expect(screen.getByText('見積もれませんでした')).toBeTruthy();
    expect(mockToast).not.toHaveBeenCalled();
    await tap('見積もれませんでした');
    await act(async () => mockFeeFails[1](new Error('execution reverted')));
    expect(screen.getByText('この操作は失敗しそうです')).toBeTruthy();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('A4-J177, A4-J197: of one still in line, why it has no fee stands on its own sheet, not over the one before it', async () => {
    connect();
    await open(PAGE);
    await sendTx();
    await sendTx('0x2');
    await act(async () => mockFees[0](fee(10n ** 14n)));
    await act(async () => mockFeeFails[1](new Error('execution reverted')));
    expect(screen.getByText(/約 0\.0001/)).toBeTruthy();
    expect(mockToast).not.toHaveBeenCalled();
    expect(screen.queryByText('この操作は失敗しそうです')).toBeNull();
    await tap('ことわる');
    expect(screen.getByText('この操作は失敗しそうです')).toBeTruthy();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('A4-J197: an earlier request that fails late is said to be the earlier one while another is on the sheet', async () => {
    setTxSigner({ accountIdOf: () => 'a1', withSigningKey: jest.fn(async () => Promise.reject(new Error('not here'))) } as never);
    try {
      connect();
      await open(PAGE);
      for (const [behind, said] of [[true, '前の依頼は、できませんでした'], [false, 'できませんでした']] as const) {
        mockToast.mockClear();
        mockFees.length = 0;
        const id = await sendTx();
        if (behind) await sendTx('0x2');
        await act(async () => mockFees[0](fee(10n ** 14n)));
        await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
        await act(async () => new Promise<void>((r) => setImmediate(() => r())));
        expect(told(id)).toEqual({ code: -32603 });
        expect(mockToast.mock.calls).toEqual([[said]]);
        if (behind) await tap('ことわる');
      }
    } finally {
      setTxSigner(null);
    }
  });

  it('A4-J197: a signature that fails with another request behind it: the same', async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    await ask('personal_sign', ['0x776f726c64', ACCOUNT]);
    mockWallet.withSigningKey.mockRejectedValueOnce(new Error('no key'));
    await swipeToConfirm('スワイプで署名する', { armMs: ARM_MS });
    await act(async () => {});
    expect(told(id)).toEqual({ code: -32603 });
    expect(mockToast.mock.calls).toEqual([['前の依頼は、できませんでした']]);
    expect(screen.getByText('world')).toBeTruthy();
  });

  it('A4-J175: a sheet left open for minutes: the fee is worked out again before the signature', async () => {
    setTxSigner({ accountIdOf: () => 'a1', withSigningKey: jest.fn(async () => Promise.reject(new Error('not here'))) } as never);
    try {
      connect();
      await open(PAGE);
      const swiped = async (wait: number) => {
        mockFees.length = 0;
        const id = await sendTx();
        await act(async () => mockFees[0](fee(10n ** 14n)));
        later(wait);
        await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
        await act(async () => new Promise<void>((r) => setImmediate(() => r())));
        const asked = mockFees.length;
        // Ended either way: what was asked again has no answer here.
        if (asked > 1) await act(async () => mockFeeFails[mockFeeFails.length - 1](new Error('down')));
        expect(told(id)).toMatchObject({ code: expect.any(Number) });
        return asked;
      };
      expect(await swiped(30_000)).toBe(1);
      expect(await swiped(3 * 60_000)).toBe(2);
    } finally {
      setTxSigner(null);
    }
  });

  it('the row says so, a tap on it asks again, and the fee that comes then is shown', async () => {
    connect();
    await open(PAGE);
    await sendTx();
    expect(screen.getByText('見積もっています')).toBeTruthy();
    await act(async () => mockFeeFails[0](new Error('execution reverted')));
    // Why, in the row itself, and nothing beside it (audit A4-J197).
    expect(mockToast).not.toHaveBeenCalled();
    expect(screen.queryByText('見積もっています')).toBeNull();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
    expect(screen.getByText('この操作は失敗しそうです')).toBeTruthy();
    // Still no fee: the swipe takes no finger.
    expect(screen.getByLabelText('スワイプで実行する').props['aria-disabled']).toBe(true);

    await tap('この操作は失敗しそうです');
    expect(mockFees).toHaveLength(2);
    expect(screen.getByText('見積もっています')).toBeTruthy();
    await act(async () => mockFees[1](fee(10n ** 14n)));
    expect(screen.getByText(/約 0\.0001/)).toBeTruthy();
    expect(screen.queryByText('この操作は失敗しそうです')).toBeNull();
  });

  it('a failure that comes after the request was answered marks no other request', async () => {
    connect();
    await open(PAGE);
    const id = await sendTx();
    await tap('ことわる');
    expect(told(id)).toEqual({ code: 4001 });
    await sendTx('0x2');
    await act(async () => mockFeeFails[0](new Error('late')));
    expect(screen.getByText('見積もっています')).toBeTruthy();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
  });
});

// Audit A4-J202: a page that was loaded anew asked again, and the owner was asked twice for one payment.
describe('A4-J202: a request goes with the document that asked it', () => {
  const NEW = 'ffffffffffffffffffffffff';
  const hello = '0x68656c6c6f';
  const world = '0x776f726c64';

  it('the page made anew asks: what the one before it asked is gone from the sheet and the line, and its own is shown once', async () => {
    connect();
    await open(PAGE);
    const first = await ask('personal_sign', [hello, ACCOUNT]);
    const second = await sendTx();
    const again = await ask('personal_sign', [world, ACCOUNT], `${NEW}:1`);
    expect([told(first), told(second)]).toEqual([{ code: 4001 }, { code: 4001 }]);
    expect(screen.queryByText('hello')).toBeNull();
    expect(screen.getByText('world')).toBeTruthy();
    await tap('ことわる');
    expect(told(again)).toEqual({ code: 4001 });
    expect(screen.queryByText('world')).toBeNull();
    expect(screen.queryByLabelText(/^スワイプで/)).toBeNull();
    // Nobody said no to what went with its page: three such noes would have paused the site (audit M17).
    expect(screen.queryByText(/分止めます/)).toBeNull();
  });

  it('a page made anew that asks nothing is asked which it is, once it is loaded; a move within the page drops nothing', async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', [hello, ACCOUNT]);
    const sid = id.split(':')[0];
    /** The page has loaded; what the app runs in it is run, in a document of that sid. */
    const loaded = async (of: string, url: string) => {
      mockWeb.injected.length = 0;
      await act(async () => (mockWeb.props!.onLoad as (e: unknown) => void)({ nativeEvent: { url, loading: false } }));
      const posted: string[] = [];
      const window = { __ethpay: { sid: of }, ReactNativeWebView: { postMessage: (d: string) => posted.push(d) } };
      for (const c of mockWeb.injected.filter((x) => x.includes('eth_chainId'))) new Function('window', c)(window);
      expect(posted.length).toBeGreaterThan(0);
      for (const data of posted) await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data, url } }));
    };
    await loaded(sid, `${PAGE}step-2`);
    expect(told(id)).toBeNull();
    expect(screen.getByText('hello')).toBeTruthy();
    await loaded(NEW, PAGE);
    expect(told(id)).toEqual({ code: 4001 });
    expect(screen.queryByText('hello')).toBeNull();
    // With nothing waiting, no page is asked.
    mockWeb.injected.length = 0;
    await act(async () => (mockWeb.props!.onLoad as (e: unknown) => void)({ nativeEvent: { url: PAGE, loading: false } }));
    expect(mockWeb.injected.some((x) => x.includes('eth_chainId'))).toBe(false);
  });

  it('a document of another origin in the tab takes nothing away', async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', [hello, ACCOUNT]);
    await ask('eth_chainId', [], `${NEW}:1`, 'https://ads.example/');
    expect(told(id)).toBeNull();
    expect(screen.getByText('hello')).toBeTruthy();
  });

  it('one that was swiped goes on: its page is gone while it is signed, and it is signed as before', async () => {
    connect();
    await open(PAGE);
    const id = await ask('personal_sign', [hello, ACCOUNT]);
    let signed: (v: string) => void = () => {};
    mockWallet.withSigningKey.mockImplementationOnce(() => new Promise((r) => (signed = r)));
    await swipeToConfirm('スワイプで署名する', { armMs: ARM_MS });
    await ask('eth_chainId', [], `${NEW}:1`);
    expect(told(id)).toBeNull();
    await act(async () => signed('0xsig'));
    await act(async () => {});
    expect(mockWallet.withSigningKey).toHaveBeenCalledTimes(1);
    expect(told(id)).toEqual({ ok: '0xsig' });
  });
});

/** A document of its own, by number: the random part of its ids. */
const sidOf = (n: number) => n.toString(16).padStart(24, 'd');

// Audit A4-J207: the sheets of pages made anew one after another were replaced before 「ことわる」 took a tap, for ever.
describe('A4-J207: sheets that keep going with their page stop as after three noes', () => {
  const hello = '0x68656c6c6f';

  it('a site that names its page anew every 0.4 s: its questions stop, and it can be blocked', async () => {
    connect();
    await open(PAGE);
    let sheets = 0;
    for (let i = 0; i < 40; i++) {
      await ask('personal_sign', [hello, ACCOUNT], `${sidOf(i)}:1`);
      if (screen.queryByText('hello')) sheets++;
      for (let k = 0; k < 4; k++) {
        later(100);
        const no = screen.queryByText('ことわる');
        if (no) await act(async () => fireEvent.press(no));
      }
    }
    // Two are free; the third, the fourth and the fifth to go count as a no each.
    expect(sheets).toBe(5);
    expect(screen.queryByText('hello')).toBeNull();
    expect(screen.getByText('example.com からの依頼を 1 分止めます')).toBeTruthy();
    await tap('このサイトをブロック');
    expect(siteBlocked(SITE)).toBe(true);
  });

  it('what waits behind goes too when the pause starts, and counts for nothing itself', async () => {
    connect();
    await open(PAGE);
    // Three asked by each page: only the one on the sheet counts.
    for (let i = 0; i < 4; i++) for (const n of [1, 2, 3]) await ask('personal_sign', [hello, ACCOUNT], `${sidOf(i)}:${n}`);
    await ask('personal_sign', [hello, ACCOUNT], `${sidOf(4)}:1`);
    expect(screen.getByText('hello')).toBeTruthy();
    expect(screen.queryByText(/分止めます/)).toBeNull();
    // Another name of the same registrable domain, in line behind it.
    const other = await ask('eth_requestAccounts', [], undefined, 'https://app.example.com/');
    expect(told(other)).toBeNull();
    const last = await ask('personal_sign', [hello, ACCOUNT], `${sidOf(5)}:1`);
    expect([told(other), told(last)]).toEqual([{ code: 4001 }, { code: 4001 }]);
    expect(screen.getByText('example.com からの依頼を 1 分止めます')).toBeTruthy();
  });

  it('a page loaded anew once or twice a minute: nothing changes, for as long as it goes on', async () => {
    connect();
    await open(PAGE);
    for (let i = 0; i < 10; i++) {
      await ask('personal_sign', [hello, ACCOUNT], `${sidOf(i)}:1`);
      expect(screen.getByText('hello')).toBeTruthy();
      later(30_000);
    }
    expect(screen.queryByText(/分止めます/)).toBeNull();
  });
});

// Audit A4-J208: what the owner saved in the browser on a phone with no room failed with nothing said, or threw.
describe('A4-J208: a phone with no room: every save says why, and leaves nothing half done', () => {
  const full = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
  const sheetProps = () => mockWalletSheet.props as { onDisconnect: () => void; onConnect: () => Promise<boolean>; onSelect: (id: string) => Promise<void>; connected: string | null };
  const saves = { spies: [] as jest.SpyInstance[] };
  const noRoom = (...stores: { update: unknown }[]) => {
    for (const s of stores) saves.spies.push(jest.spyOn(s as { update: () => unknown }, 'update').mockImplementation(mockFull));
  };
  const room = () => saves.spies.splice(0).forEach((s) => s.mockRestore());
  afterEach(async () => {
    room();
    await act(async () => {
      getActivityStore().get().forEach((x) => cancelWaiting(x.id));
      getSiteTimersStore().update(() => []);
    });
  });
  const waits = () =>
    submitTx({ from: ACCOUNT as never, networkId: 'ethereum', tx: { from: ACCOUNT, to: SAVINGS, value: 1n } as never, fee: fee(1n), decoded: undefined, site: 'example.com', origin: SITE }).sent.then(
      () => 'sent',
      (e: { reason: string }) => e.reason,
    );
  const setTimers = () => ask('ethpay_setTimers', [{ timers: [{ at: Date.now() + 3_600_000, title: 'はじまります' }] }]);

  it('外す: what the site has waiting is taken back all the same, and it is not said to be let go', async () => {
    connect();
    const page = waits();
    await open(PAGE);
    const id = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    noRoom(getSitesStore());
    await act(async () => sheetProps().onDisconnect());
    expect(told(id)).toEqual({ code: 4001 });
    expect(await page).toBe('cancelled');
    expect(mockToast.mock.calls).toEqual([[`${full}\n発信待ちの取引 1 件を取り消しました`]]);
    expect(sheetProps().connected).toBe(ACCOUNT);
    room();
    await act(async () => sheetProps().onDisconnect());
    expect(mockToast).toHaveBeenLastCalledWith('接続を外しました');
    expect(sheetProps().connected).toBeNull();
  });

  it('つなぐ in the wallet sheet, and another address picked there', async () => {
    await open(PAGE);
    noRoom(getSitesStore());
    let yes: boolean | null = null;
    await act(async () => void (yes = await sheetProps().onConnect()));
    expect(yes).toBe(false);
    expect(mockToast.mock.calls).toEqual([[full]]);
    room();
    await act(async () => connect());
    mockToast.mockClear();
    noRoom(getSitesStore());
    await act(async () => sheetProps().onSelect('a2'));
    expect(mockToast.mock.calls).toEqual([[full]]);
    expect(getSitesStore().get()[0].address).toBe(ACCOUNT);
  });

  it('the strict guard lets the site go for another address: the same', async () => {
    connect();
    await open(PAGE);
    const strict = jest.spyOn(a11yGuard, 'strict').mockReturnValue(true);
    noRoom(getSitesStore());
    await act(async () => sheetProps().onSelect('a2'));
    strict.mockRestore();
    expect(mockToast.mock.calls).toEqual([[full]]);
  });

  it('受け取る: the site is told that it did not work, and the next request comes up', async () => {
    connect();
    await open(PAGE);
    const id = await ask('ethpay_requestNotifications', []);
    const behind = await ask('personal_sign', ['0x68656c6c6f', ACCOUNT]);
    noRoom(getNotifySitesStore());
    await tap('受け取る');
    expect(told(id)).toEqual({ code: -32603 });
    expect(mockToast.mock.calls).toEqual([[full]]);
    expect(screen.queryByText('受け取る')).toBeNull();
    expect(screen.getByText('hello')).toBeTruthy();
    expect(told(behind)).toBeNull();
  });

  it('the timers of a site: 受け取る says why, and a site allowed before is only told that it did not work', async () => {
    await open(PAGE);
    noRoom(getSiteTimersStore());
    const first = await setTimers();
    await tap('受け取る');
    await act(async () => {});
    expect(told(first)).toEqual({ code: -32603 });
    expect(mockToast.mock.calls).toEqual([[full]]);
    const second = await setTimers();
    await act(async () => {});
    expect(told(second)).toEqual({ code: -32603 });
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('the wallet sheet opens though the old timers cannot be put away', async () => {
    getSiteTimersStore().update(() => [{ id: 'x', origin: SITE, tag: '', url: PAGE, at: 1, title: 'x', body: '', v: 2 }]);
    await open(PAGE);
    noRoom(getSiteTimersStore());
    await act(async () => fireEvent.press(screen.getByLabelText(/^ウォレット。/)));
    expect(mockWalletSheet.props!.visible).toBe(true);
  });

  it('a site whose address has left the wallet: the page is drawn, what it asks is dropped, and it is let go once there is room', async () => {
    const heard: ((s: string) => void)[] = [];
    const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, f: (s: string) => void) => {
      if (type === 'change') heard.push(f);
      return { remove: () => void heard.splice(heard.indexOf(f), 1) };
    }) as never);
    connect();
    const page = waits();
    mockAccounts.accounts = [SAVINGS_ACCOUNT];
    mockAccounts.activeId = 'a2';
    noRoom(getSitesStore());
    await open(PAGE);
    expect(screen.getByTestId('webview')).toBeTruthy();
    expect(await page).toBe('cancelled');
    expect(getSitesStore().get()).toHaveLength(1);
    room();
    // The owner made room in another app, and is back.
    await act(async () => [...heard].forEach((f) => f('active')));
    expect(getSitesStore().get()).toEqual([]);
    listen.mockRestore();
  });

  it('a Web app kept, changed, moved or taken out from the tab tree or the address sheet', async () => {
    await open(PAGE);
    const tree = mockTabTree.props as Record<'onSaveBookmark' | 'onRemoveBookmark' | 'onMoveBookmark', (...a: unknown[]) => void>;
    noRoom(getBrowserStore());
    await act(async () => {
      tree.onSaveBookmark(PAGE, 'x', undefined);
      tree.onRemoveBookmark(PAGE);
      tree.onMoveBookmark(PAGE, 0);
    });
    expect(mockToast.mock.calls).toEqual([[full], [full], [full]]);
  });
});

// Audit A4-J210: the phone's answer about its exact times put the old request over the new page's, which was lost.
describe('A4-J210: the page is made anew while the phone is asked about its exact times', () => {
  it.each(['no', 'yes'])('answer "%s": the new page keeps its sheet and gets its answer; the timers are set as they were allowed', async (says) => {
    connect();
    await open(PAGE);
    let answer: (v: string) => void = () => {};
    mockPhone.exact = () => new Promise((r) => (answer = r));
    await ask('ethpay_setTimers', [{ timers: [{ at: Date.now() + 3_600_000, title: 'はじまります' }] }]);
    await tap('受け取る');
    const id = await ask('personal_sign', ['0x776f726c64', ACCOUNT], `${sidOf(1)}:1`);
    expect(screen.getByText('world')).toBeTruthy();
    await act(async () => answer(says));
    expect(screen.getByText('world')).toBeTruthy();
    expect(screen.queryByText('あとで')).toBeNull();
    expect(getSiteTimersStore().get().map((x) => x.origin)).toEqual([SITE]);
    await tap('ことわる');
    expect(told(id)).toEqual({ code: 4001 });
    await act(async () => void getSiteTimersStore().update(() => []));
  });
});
