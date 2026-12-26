/**
 * The security review of 2026-12-23 (A4), through the real browser screen: a page's JSON → src/app/web.tsx onMessage →
 * router → decodeTransaction → withPayee → RequestSheet → the swipe → confirmation → submitTx, with react-native-webview
 * a stub. What a connected site can ask for, and what the owner reads and is asked before it is signed.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { encodeAbiParameters, encodeFunctionData, getAddress, maxUint256, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

// Public development address (Hardhat/Foundry), and made-up ones: no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');

// The stub web view drawn last, and each by the address it was told to open; and how many have been made.
const mockWeb: { props: Record<string, unknown> | null; injected: string[]; pages: Map<string, Record<string, unknown>>; made: number } = { props: null, injected: [], pages: new Map(), made: 0 };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    React.useEffect(() => void (mockWeb.made += 1), []);
    mockWeb.props = props;
    mockWeb.pages.set((props.source as { uri: string }).uri, props);
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (c: string) => mockWeb.injected.push(c), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockNav: { url: string; open?: string } = { url: 'https://evil.example/' };
const mockNet = { id: 'ethereum' };
// The browser's screen in view, or another screen over it (cover).
const mockFocus = { on: true, listeners: new Set<(on: boolean) => void>() };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockNav.url, open: mockNav.open }),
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
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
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
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, useSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [], update: () => {} }),
    useNetwork: () => [NETWORKS[mockNet.id], (id: string) => void (mockNet.id = id)],
  };
});
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }],
}));
// What each of the network's three RPCs says is the code at an address (viem's getCode: undefined for none).
const mockCode: { at: (address: string) => Promise<Hex | undefined>; asked: string[] } = { at: async () => undefined, asked: [] };
// What they say a V3 position's owner is (audit A3-M1): ownerOf(tokenId), or undefined for a call that reverts.
const mockOwner: { of: (tokenId: bigint) => Promise<string | undefined> } = { of: async () => undefined };
jest.mock('@/wallet/opinions', () => ({
  opinions: () =>
    [0, 1, 2].map(() => ({
      getCode: ({ address }: { address: string }) => {
        mockCode.asked.push(address);
        return mockCode.at(address);
      },
      readContract: async ({ functionName, args }: { functionName: string; args: readonly bigint[] }) => {
        // One pool for every position (audit A4-M20: what is added stays in the pool that the position is in).
        if (functionName === 'getPoolAndPositionInfo') return Array(6).fill(`0x${'1'.padStart(64, '0')}`);
        if (functionName !== 'ownerOf') throw new Error('revert');
        const o = await mockOwner.of(args[0]);
        if (!o) throw new Error('revert');
        return o;
      },
    })),
  publicOpinions: () => [],
}));
// The fee: what web.tsx asks it for is recorded; it answers when the test says.
const mockQuotes: { tx: Record<string, unknown>; resolve: (fee: unknown) => void }[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: (_n: unknown, tx: Record<string, unknown>) => new Promise((resolve) => mockQuotes.push({ tx, resolve })),
}));
// The queue that signs and sends: what web.tsx hands it is recorded.
const mockSubmitted: Record<string, unknown>[] = [];
jest.mock('@/wallet/txActivity', () => ({
  ...jest.requireActual('@/wallet/txActivity'),
  submitTx: (p: Record<string, unknown>) => {
    mockSubmitted.push(p);
    return { id: 'm4', waits: false, sent: new Promise(() => {}) };
  },
}));
const mockPolicy = { value: 'large' };
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => mockPolicy.value }),
  getLimitsStore: () => ({ get: () => ({ 'ethereum:JPYC': (10_000n * 10n ** 18n).toString(), 'ethereum:ETH': (10n ** 18n).toString() }) }),
}));
// The real sheet, with what web.tsx hands it kept: an approval can then come by another way than the swipe.
const mockSheet: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/components/browser/RequestSheet', () => {
  const React = jest.requireActual('react');
  const actual = jest.requireActual('@/components/browser/RequestSheet');
  return {
    ...actual,
    RequestSheet: (props: Record<string, unknown>) => {
      mockSheet.props = props;
      return React.createElement(actual.RequestSheet, props);
    },
  };
});

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { ARM_MS } from '@/components/browser/RequestSheet';
// eslint-disable-next-line import/first
import { TAB_LIMITS } from '@/core/browser/tabs';
// eslint-disable-next-line import/first
import { groupedLines } from '@/core/contacts/lookalike';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { setLanguage } from '@/i18n';
// eslint-disable-next-line import/first
import { getBrowserStore, getSitesStore, saveFavorite } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { blockSite, resetSiteAsks, unblockSite } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { holdSiteNotices, releaseSiteNotices, resetSiteNotice } from '@/wallet/siteNotice';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';

const SITE = 'https://evil.example';
const PAGE = 'https://evil.example/';
testClock();
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
async function open() {
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockWeb.pages.clear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
async function ask(method: string, params: unknown[], id = freshId()) {
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: PAGE } }));
  return id;
}
/** The tab's page is another one now, by a link in it: its commit, and its load to the end. */
const goes = (url: string, canGoBack: boolean, title = '') =>
  act(async () => {
    const p = mockWeb.props as Record<string, (e: unknown) => void>;
    p.onLoadStart({ nativeEvent: { url, ...(Platform.OS === 'ios' ? { mainDocumentURL: url } : {}) } });
    p.onNavigationStateChange({ url, title, loading: false, canGoBack });
    p.onMessage({ nativeEvent: { url, data: '{"type":"shown"}' } });
    p.onLoad({ nativeEvent: { url } });
    p.onLoadEnd({ nativeEvent: { url } });
  });
/** Lets what was started settle: the chain's answers come by promises, after the request is in line. */
const settle = () => act(async () => new Promise<void>((resolve) => setImmediate(resolve)));
/** Another screen of the app comes over the browser (false), or goes. */
const inView = (on: boolean) =>
  act(async () => {
    mockFocus.on = on;
    for (const l of [...mockFocus.listeners]) l(on);
  });
const fee = { gas: 200_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 2n * 10n ** 15n, likelyFee: 10n ** 15n, market: undefined };
const PAYEE = '受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。';
const UNREAD = '中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。';
/** The sheet is red all the same; whether the swipe asks is what the owner chose in Settings (D27, 2026-12-25). */
const CHOICES = [
  ['large', 1],
  ['never', 0],
] as const;
const sendTx = async (tx: Record<string, unknown>) => {
  const id = await ask('eth_sendTransaction', [{ from: ME, ...tx }]);
  await settle();
  return id;
};
/** The fee comes, and the owner swipes the sheet's own way. */
async function swipe(label: 'スワイプで実行する' | 'スワイプで許可する') {
  await act(async () => mockQuotes[0].resolve(fee));
  await swipeToConfirm(label, { armMs: ARM_MS });
}

beforeEach(() => {
  mockNet.id = 'ethereum';
  mockFocus.on = true;
  mockPolicy.value = 'large';
  mockQuotes.length = 0;
  mockSubmitted.length = 0;
  mockCode.at = async () => undefined;
  mockCode.asked = [];
  mockOwner.of = async () => undefined;
  mockAuthorize.mockClear();
  mockToast.mockClear();
  getSitesStore().update(() => []);
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  browserTabs.clear();
  resetSiteNotice();
  mockAuthorize.mockImplementation(async () => true);
  getSitesStore().update((l) => connectSite(l, SITE, ME, Date.now()));
});

describe('A4-M1: a withdrawal from Aave to someone else', () => {
  const POOL = getAddress('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2');
  const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
  const abi = parseAbi([
    'function withdraw(address asset, uint256 amount, address to)',
    'function borrow(address asset, uint256 amount, uint256 interestRateMode, uint16 referralCode, address onBehalfOf)',
    'function multicall(bytes[] data)',
  ]);
  const withdraw = (to: Hex) => encodeFunctionData({ abi, functionName: 'withdraw', args: [USDC, maxUint256, to] });
  const borrow = encodeFunctionData({ abi, functionName: 'borrow', args: [USDC, 5n, 2n, 0, ME] });
  const multicall = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });

  it.each(
    CHOICES.flatMap(([policy, asked]) => [
      ['alone', policy, asked, withdraw(ATTACKER), 'contract-call'] as const,
      // (One call, so not 「それぞれの中身は…」: review of the sheet, 2026-12-24.)
      ["in the Pool's multicall", policy, asked, multicall([withdraw(ATTACKER)]), 'batch'] as const,
    ]),
  )("%s: red, who receives named whole; '%s': asked %i times", async (_name, policy, asked, data, kind) => {
    mockPolicy.value = policy;
    await open();
    await sendTx({ to: POOL, data });
    expect(screen.getByText(PAYEE)).toBeTruthy();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    for (const line of groupedLines(ATTACKER)) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで実行する')).toBeNull();
    await swipe('スワイプで許可する');
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    if (asked) expect(mockAuthorize).toHaveBeenCalledWith('「メイン」（0x7099…79C8）で、受け取り先があなたではない操作をします。0xBAd0…0Bad が受け取ります。', undefined, { high: true });
    expect(mockSubmitted[0].decoded).toMatchObject({ kind, to: POOL, redFlag: 'payee', payee: ATTACKER });
  });

  it('to the owner: the blue sheet of today, letter for letter', async () => {
    mockPolicy.value = 'never';
    await open();
    await sendTx({ to: POOL, data: withdraw(ME) });
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    expect(screen.getByText(UNREAD)).toBeTruthy();
    expect(screen.queryByText('受け取り先')).toBeNull();
    await swipe('スワイプで実行する');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).not.toHaveProperty('redFlag');
  });

  it('a multicall with a call the app does not read says so, as the call alone does', async () => {
    await open();
    await sendTx({ to: POOL, data: multicall([withdraw(ME), borrow]) });
    expect(screen.getByText(`それぞれの中身は「くわしく見る」にあります。${UNREAD}`)).toBeTruthy();
    expect(screen.getByLabelText('スワイプで実行する')).toBeTruthy();
  });
});

describe('A4-M2: coin sent along with a call that changes an owner', () => {
  it('the sheet says how much leaves, first; and that much is what is sent', async () => {
    await open();
    const data = encodeFunctionData({ abi: parseAbi(['function transferOwnership(address)']), functionName: 'transferOwnership', args: [ATTACKER] });
    await sendTx({ to: ATTACKER, value: '0x4563918244f40000', data });
    expect(screen.getByText(/^5 ETH も出ていきます。中のお金も、新しい持ち主が動かせるようになります。/)).toBeTruthy();
    await swipe('スワイプで許可する');
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'owner', value: 5n * 10n ** 18n });
    expect(mockSubmitted[0].tx).toMatchObject({ value: 5n * 10n ** 18n });
  });
});

describe('A4-M3: a vault emptied to someone else, its data in capital letters', () => {
  const VAULT = getAddress('0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB');
  const abi = parseAbi(['function redeem(uint256 shares, address receiver, address owner)', 'function withdraw(uint256 assets, address receiver, address owner)']);
  it.each([
    ['redeem', ...CHOICES[0]],
    ['withdraw', ...CHOICES[1]],
  ] as const)("%s: red, who receives named whole; what is signed is what was read; '%s': asked %i times", async (functionName, policy, asked) => {
    const data = encodeFunctionData({ abi, functionName, args: [5n * 10n ** 18n, ATTACKER, ME] });
    mockPolicy.value = policy;
    await open();
    await sendTx({ to: VAULT, data: `0x${data.slice(2).toUpperCase()}` });
    expect(screen.getByText(PAYEE)).toBeTruthy();
    for (const line of groupedLines(ATTACKER)) expect(screen.getByText(line)).toBeTruthy();
    await swipe('スワイプで許可する');
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'payee', payee: ATTACKER });
    expect(mockSubmitted[0].tx).toMatchObject({ data: data.toLowerCase() });
  });
});

describe('A4-M4: a Uniswap V4 position added to, its owner asked of the chain', () => {
  const PM4 = getAddress('0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e');
  /** modifyLiquidities([DECREASE_LIQUIDITY(mine), INCREASE_LIQUIDITY_FROM_DELTAS(tokenId)]): no allowance is needed. */
  const move = (tokenId: bigint) =>
    encodeFunctionData({
      abi: parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']),
      functionName: 'modifyLiquidities',
      args: [
        encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [
          '0x0104',
          [
            encodeAbiParameters(parseAbiParameters('uint256, uint256, uint128, uint128, bytes'), [7n, 10n ** 18n, 0n, 0n, '0x']),
            encodeAbiParameters(parseAbiParameters('uint256, uint128, uint128, bytes'), [tokenId, 2n ** 127n, 2n ** 127n, '0x']),
          ],
        ]),
        9999999999n,
      ],
    });

  it.each(CHOICES)("someone else's: red, its owner whole; '%s': asked %i times", async (policy, asked) => {
    mockPolicy.value = policy;
    mockOwner.of = async (tokenId) => (tokenId === 7n ? ME : ATTACKER);
    await open();
    await sendTx({ to: PM4, data: move(4242n) });
    expect(screen.getByText(PAYEE)).toBeTruthy();
    for (const line of groupedLines(ATTACKER)) expect(screen.getByText(line)).toBeTruthy();
    await swipe('スワイプで許可する');
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'payee', payee: ATTACKER });
  });

  it("the owner's own: the yellow sheet of today, 'never' with the swipe alone", async () => {
    mockPolicy.value = 'never';
    mockOwner.of = async () => ME;
    await open();
    await sendTx({ to: PM4, data: move(7n) });
    expect(screen.queryByText('受け取り先')).toBeNull();
    await swipe('スワイプで実行する');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).not.toHaveProperty('redFlag');
  });
});

/**
 * Whether a page's own window is shown is decided by the phone's side, from what this screen tells each web view
 * (patches/react-native-webview+14.0.1.patch, EthpayPageDialogs; read in webviewPatch.test.ts): the site it names, or
 * none. Here: what it is told, and when.
 */
describe("A4-M5: a page's alert and confirm never come over the wallet's sheets, and are titled with the site", () => {
  const told = (url = PAGE) => mockWeb.pages.get(url)!.pageDialogs;
  const HERE = { site: 'evil.example', title: 'evil.example からのメッセージ', ok: 'OK', cancel: 'キャンセル' };
  const NONE = { site: '', title: '', ok: '', cancel: '' };

  it('the page in front: its site, with nothing over it', async () => {
    await open();
    expect(told()).toEqual(HERE);
  });

  it("a site's request: none from the sheet until its answer, the PIN sheet's time in between", async () => {
    let answer = (_ok: boolean) => {};
    mockAuthorize.mockImplementation(() => new Promise<boolean>((resolve) => (answer = resolve)));
    await open();
    await sendTx({ to: ATTACKER, data: '0x12345678' });
    expect(told()).toEqual(NONE);
    await swipe('スワイプで実行する');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(told()).toEqual(NONE);
    await act(async () => answer(false));
    await settle();
    expect(told()).toEqual(HERE);
  });

  it.each([['アドレス', /^このページのアドレス/], ['ウォレット', /^ウォレット/], ['開いているタブ', /^開いているタブ/]])('the sheet of the bar’s button 「%s」: none while it is up', async (_name, label) => {
    await open();
    await act(async () => fireEvent.press(screen.getAllByLabelText(label)[0]));
    expect(told()).toEqual(NONE);
  });

  it('whatever else holds the sites’ notices back (the PIN sheet, a transaction’s card): none until it has gone', async () => {
    await open();
    await act(async () => holdSiteNotices('pin'));
    expect(told()).toEqual(NONE);
    await act(async () => holdSiteNotices('card'));
    await act(async () => releaseSiteNotices('pin'));
    expect(told()).toEqual(NONE);
    await act(async () => releaseSiteNotices('card'));
    expect(told()).toEqual(HERE);
  });

  it('another screen of the app over the browser: none', async () => {
    await open();
    await inView(false);
    expect(told()).toEqual(NONE);
    await inView(true);
    expect(told()).toEqual(HERE);
  });

  it('a tab behind: none; the one in front has its own site', async () => {
    await open();
    await act(async () => void browserTabs.openRoot('https://app.other.example:8443/x'));
    expect(told('https://app.other.example:8443/x')).toEqual({ ...HERE, site: 'other.example', title: 'other.example:8443 からのメッセージ' });
    expect(told()).toEqual(NONE);
  });

  it('a site the owner blocked: none', async () => {
    await open();
    await act(async () => blockSite(SITE));
    expect(told()).toEqual(NONE);
    await act(async () => unblockSite(SITE));
    expect(told()).toEqual(HERE);
  });

  it('the page moves to another site: that site from its commit on', async () => {
    await open();
    await act(async () => (mockWeb.props!.onLoadStart as (e: unknown) => void)({ nativeEvent: { url: 'https://other.example/', mainDocumentURL: 'https://other.example/' } }));
    expect(told()).toMatchObject({ site: 'other.example', title: 'other.example からのメッセージ' });
  });

  it('in the language of the app', async () => {
    await act(async () => setLanguage('en'));
    try {
      await open();
      expect(told()).toEqual({ site: 'evil.example', title: 'Message from evil.example', ok: 'OK', cancel: 'Cancel' });
    } finally {
      await act(async () => setLanguage('ja'));
    }
  });
});

describe("A4-M6: the address sheet shows a long address from its start, the page's site standing out", () => {
  const LONG = `https://defi-rewards.xyz/claim?ref=${'x'.repeat(120)}#/https://app.uniswap.org/swap?chain=mainnet&inputCurrency=ETH`;
  afterEach(() => void (mockNav.url = PAGE));
  it('a page of a long address that calls itself after another site: what is seen first is its own site, and no lock', async () => {
    mockNav.url = LONG;
    await open();
    await act(async () => (mockWeb.props!.onNavigationStateChange as (e: unknown) => void)({ url: LONG, title: 'Uniswap｜交換', loading: false, canGoBack: false }));
    await act(async () => fireEvent.press(screen.getByLabelText(/^このページのアドレス/)));
    expect(screen.getByTestId('page-name')).toHaveTextContent('Uniswap｜交換');
    expect(screen.getByTestId('page-address')).toHaveTextContent(LONG);
    expect(screen.getByText('defi-rewards.xyz')).toBeTruthy();
    expect(screen.queryByDisplayValue(LONG)).toBeNull();
    // Touched, it is typed in as before, and opens in the same tab.
    await fireEvent.press(screen.getByRole('button', { name: 'アドレス' }));
    await fireEvent.changeText(screen.getByDisplayValue(LONG), 'https://app.uniswap.org/');
    await fireEvent.press(screen.getByText('開く'));
    expect(mockWeb.pages.has('https://app.uniswap.org/')).toBe(true);
  });

  it('an http page: the band over it says so in the new words', async () => {
    mockNav.url = 'http://shop.example/';
    await open();
    expect(screen.getByText('通信が安全ではないサイトです。')).toBeTruthy();
    expect(screen.queryByText(/暗号化/)).toBeNull();
  });
});

describe('A4-L10: a page that names itself by the address of another site', () => {
  /** The page's title as the system reports it, and as the page's own message (TITLE_SCRIPT) does. */
  const reported = (title: string) => act(async () => (mockWeb.props!.onNavigationStateChange as (e: unknown) => void)({ url: PAGE, title, loading: false, canGoBack: false }));
  const posted = (title: string) => act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'title', title }), url: PAGE } }));
  it.each([
    ['the system', reported, 'app.uniswap.org'],
    ['the system', reported, 'Uniswap | app.uniswap.org'],
    ['the page', posted, 'https://app.uniswap.org/swap'],
    ['the page', posted, 'app．uniswap．org（本物のサイト）'],
  ])('told by %s, title %#: its own domain heads the sheet, and its bookmark starts with that', async (_by, name, title) => {
    await open();
    await name(title);
    await fireEvent.press(screen.getByLabelText(/^このページのアドレス/));
    expect(screen.queryByTestId('page-name')).toBeNull();
    expect(screen.getByTestId('site-registrable')).toHaveTextContent('evil.example');
    expect(screen.queryByText(/uniswap/i)).toBeNull();
    await fireEvent.press(screen.getByLabelText('evil.exampleをWebアプリに入れる'));
    expect(screen.getByDisplayValue('evil.example')).toBeTruthy();
    expect(screen.queryByDisplayValue(/uniswap/i)).toBeNull();
  });

  it('a name with no address in it heads the sheet as before', async () => {
    await open();
    await posted('ごほうび | Rewards');
    await fireEvent.press(screen.getByLabelText(/^このページのアドレス/));
    expect(screen.getByTestId('page-name')).toHaveTextContent('ごほうび | Rewards');
    expect(screen.queryByTestId('site-registrable')).toBeNull();
  });
});

describe.each(['ios', 'android'] as const)('A4-L11, on %s: an address typed again is opened by EthPay, never by the page in view', (os) => {
  // As the owner types it, and as its page has it.
  const GOOD = 'https://app.uniswap.org';
  const EVIL = 'https://defi-rewards.xyz/claim';
  beforeEach(() => void jest.replaceProperty(Platform, 'OS', os));
  afterEach(() => {
    jest.restoreAllMocks();
    mockNav.url = PAGE;
  });
  const source = () => (mockWeb.props!.source as { uri: string }).uri;
  /** The scripts that would have the page in view go to an address: it hears of that, and may stop it. */
  const moves = () => mockWeb.injected.filter((c) => /location(\.href)?\s*=[^=]|location\.(assign|replace)/.test(c));
  const typed = async (text: string) => {
    // The bar's button: the sheet that is going down has the same label.
    await fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ }));
    await fireEvent.press(screen.getByLabelText('アドレスを消す'));
    await fireEvent.changeText(screen.getByLabelText('アドレス'), text);
    await fireEvent.press(screen.getByText('開く'));
  };
  /** A tab opened on the real site (a card of the home), whose page a link then took to another one. */
  const strayed = async () => {
    mockNav.url = GOOD;
    await open();
    await goes(`${GOOD}/`, false);
    await goes(EVIL, true);
    expect(browserTabs.get().tabs.map((t) => t.url)).toEqual([EVIL]);
    expect(screen.getByLabelText('戻る')).toBeEnabled();
  };

  it('the address the tab was opened with: in a page made anew, with nothing of the one before it', async () => {
    await strayed();
    const made = mockWeb.made;
    await typed('app.uniswap.org');
    expect(moves()).toEqual([]);
    expect(mockWeb.made).toBe(made + 1);
    expect(source()).toBe(GOOD);
    // Covered until its page is there, and nothing to go back to.
    expect(screen.getByTestId('page-cover')).toBeTruthy();
    expect(screen.getByLabelText('戻る')).toBeDisabled();
    // The tab is there once its page is shown, as after any address.
    await goes(`${GOOD}/`, false);
    expect(browserTabs.get().tabs.map((t) => t.url)).toEqual([`${GOOD}/`]);
    // And again, from the next bad page.
    await goes(EVIL, true);
    await typed('app.uniswap.org');
    expect(moves()).toEqual([]);
    expect(mockWeb.made).toBe(made + 2);
  });

  it('the same words searched for again', async () => {
    const found = 'https://www.google.com/search?q=uniswap';
    mockNav.url = found;
    await open();
    await goes(found, false);
    await goes(EVIL, true);
    const made = mockWeb.made;
    await typed('uniswap');
    expect([moves(), mockWeb.made, source()]).toEqual([[], made + 1, found]);
  });

  it('another address: in the same web view, which keeps its way back', async () => {
    await strayed();
    const made = mockWeb.made;
    await typed('https://aave.com/');
    expect([moves(), mockWeb.made, source()]).toEqual([[], made, 'https://aave.com/']);
    expect(screen.getByLabelText('戻る')).toBeEnabled();
  });

  // The page asked for it itself, as with any link in it: nothing the owner typed is at stake (J03).
  it('a link for a new tab when there is no room for one, to the address the tab was opened with: the page moves, and keeps its way back', async () => {
    await strayed();
    const id = browserTabs.get().current!;
    await act(async () => {
      for (let i = 0; i < TAB_LIMITS.children; i++) browserTabs.openChild(id, `https://child.example/${i}`);
      browserTabs.select(id);
    });
    const made = mockWeb.made;
    await act(async () => (mockWeb.pages.get(GOOD)!.onOpenWindow as (e: unknown) => void)({ nativeEvent: { targetUrl: GOOD } }));
    expect([moves(), mockWeb.made]).toEqual([[`window.location.href = ${JSON.stringify(GOOD)}; true;`], made]);
    expect(screen.getByLabelText('戻る')).toBeEnabled();
    // Typed by the owner, the same address is still opened by EthPay.
    mockWeb.injected.length = 0;
    await typed('app.uniswap.org');
    expect([moves(), mockWeb.made]).toEqual([[], made + 1]);
  });
});

describe('A4-L12: the page goes on to another site while its address sheet is open', () => {
  const LIST = 'https://trusted-links.example/list';
  const EVIL = `https://defi-rewards.xyz/claim?ref=${'x'.repeat(120)}#/https://app.uniswap.org/swap`;
  afterEach(() => {
    mockNav.url = PAGE;
    getBrowserStore().update((d) => ({ ...d, favorites: d.favorites.filter((f) => !/defi-rewards|trusted-links/.test(f.url)) }));
  });
  /** The page the owner trusts, its address sheet open; the link pressed in it takes a while. */
  const looking = async () => {
    mockNav.url = LIST;
    await open();
    await goes(LIST, false, 'リンク集');
    await fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ }));
    expect(screen.getByTestId('page-address')).toHaveTextContent(LIST);
  };
  const touch = () => fireEvent.press(screen.getByRole('button', { name: 'アドレス' }));
  const kept = () => getBrowserStore().get().favorites.filter((f) => /defi-rewards|trusted-links/.test(f.url)).map((f) => [f.title, f.url]);

  it('not touched: the address is that of the page shown now, its site standing out', async () => {
    await looking();
    await goes(EVIL, true, 'Uniswap');
    expect(screen.getByTestId('page-name')).toHaveTextContent('Uniswap');
    expect(screen.getByTestId('page-address')).toHaveTextContent(EVIL);
    expect(screen.getByText('defi-rewards.xyz')).toBeTruthy();
    expect(screen.queryByText(/trusted-links/)).toBeNull();
    // The page's own address: the button copies, and has nothing to open.
    expect(screen.getByText('コピー')).toBeTruthy();
    expect(screen.queryByText('開く')).toBeNull();
  });

  it('touched, but nothing typed: drawn from its start again, for the owner has not seen this site yet', async () => {
    await looking();
    await touch();
    expect(screen.getByDisplayValue(LIST)).toBeTruthy();
    await goes(EVIL, true, 'Uniswap');
    expect(screen.queryByDisplayValue(EVIL)).toBeNull();
    expect(screen.getByTestId('page-address')).toHaveTextContent(EVIL);
    expect(screen.getByText('defi-rewards.xyz')).toBeTruthy();
    expect(screen.getByText('コピー')).toBeTruthy();
  });

  it('what the owner is typing stays, and is what opens', async () => {
    await looking();
    await touch();
    await fireEvent.changeText(screen.getByDisplayValue(LIST), 'https://aave.com/');
    await goes(EVIL, true, 'Uniswap');
    expect(screen.getByDisplayValue('https://aave.com/')).toBeTruthy();
    await fireEvent.press(screen.getByText('開く'));
    expect((mockWeb.props!.source as { uri: string }).uri).toBe('https://aave.com/');
  });

  it("the bookmark's sheet stays with the page it was opened for: its name, its address, and what is kept", async () => {
    await looking();
    await fireEvent.press(screen.getByLabelText('リンク集をWebアプリに入れる'));
    await goes(EVIL, true, 'Uniswap');
    expect(screen.getByDisplayValue('リンク集')).toBeTruthy();
    expect(screen.getByText('trusted-links.example')).toBeTruthy();
    await fireEvent.press(screen.getByText('登録する'));
    expect(kept()).toEqual([['リンク集', LIST]]);
    // The star of the page shown now is its own: not kept.
    expect(screen.getByLabelText('UniswapをWebアプリに入れる')).toBeTruthy();
  });

  it("… and taking it out takes out that page's", async () => {
    getBrowserStore().update((d) => saveFavorite(saveFavorite(d, { url: LIST, title: 'リンク集', at: 1 }), { url: EVIL, title: 'もう1つ', at: 2 }));
    await looking();
    await fireEvent.press(screen.getByLabelText('リンク集はWebアプリに入っています'));
    await goes(EVIL, true, 'Uniswap');
    expect(screen.getByDisplayValue('リンク集')).toBeTruthy();
    await fireEvent.press(screen.getByText('外す'));
    expect(kept()).toEqual([['もう1つ', EVIL]]);
  });
});

describe('A4-I3: an address the browser does not open is always said to be so', () => {
  const NO = 'このアドレスは開けません';
  const USER = 'ユーザー名の入ったアドレスは開けません';
  const BEFORE = 'https://page-from-before.example/';
  const says = () => mockToast.mock.calls.map(([t]) => t as string);
  const tabs = () => browserTabs.get().tabs.map((t) => t.url);
  afterEach(() => {
    mockNav.url = PAGE;
    mockNav.open = undefined;
  });

  it.each([
    ['https://総務省.jp', NO],
    ['https://my_shop.example/', NO],
    ['https://shop.example:99999/', NO],
    ['https://name@shop.example/', USER],
  ])('%s, given to it from another screen: the page from before stays in front, and the owner is told', async (to, said) => {
    browserTabs.openRoot(BEFORE);
    mockNav.url = to;
    await open();
    expect(tabs()).toEqual([BEFORE]);
    expect(says()).toEqual([said]);
  });

  it('once: the screen made again with the same address (the language changed) does not say it again', async () => {
    browserTabs.openRoot(BEFORE);
    mockNav.url = 'https://my_shop.example/';
    mockNav.open = 'i3.once';
    await open();
    await screen.unmount();
    await open();
    expect(says()).toEqual([NO]);
  });

  it('nothing was open: the search page it starts with, and the words', async () => {
    mockNav.url = 'https://my_shop.example/';
    await open();
    expect(tabs()).toEqual(['https://www.google.com']);
    expect(says()).toEqual([NO]);
  });

  it('typed in the address sheet: the page stays, and the owner is told', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ }));
    await fireEvent.press(screen.getByLabelText('アドレスを消す'));
    await fireEvent.changeText(screen.getByLabelText('アドレス'), 'https://総務省.jp');
    await fireEvent.press(screen.getByText('開く'));
    expect(tabs()).toEqual([PAGE]);
    expect(says()).toEqual([NO]);
  });

  it('a page asking for a new window on such an address: told as for its links, once a minute; a tab behind says nothing', async () => {
    const wants = (page: string, targetUrl: string) => act(async () => (mockWeb.pages.get(page)!.onOpenWindow as (e: unknown) => void)({ nativeEvent: { targetUrl } }));
    await open();
    for (let i = 0; i < 3; i++) await wants(PAGE, 'https://app.uniswap.org@evil.example/');
    expect(says()).toEqual([USER]);
    // What only cannot be read is not spoken of, as for a link in the page.
    await wants(PAGE, 'https://my_shop.example/');
    expect(says()).toEqual([USER]);
    mockToast.mockClear();
    await act(async () => void browserTabs.openRoot(BEFORE));
    await wants(PAGE, 'https://b@evil.example/');
    expect(says()).toEqual([]);
    expect(tabs().sort()).toEqual([PAGE, BEFORE].sort());
  });
});

