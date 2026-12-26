/**
 * The security review of 2026-12-23 (A4), which network a site's request is for, what it sends and what the sheet says of it, through the real browser screen
 * (as audit4Sheet2.e2e.test.tsx): a page's JSON → src/app/web.tsx onMessage → router → the decoder → RequestSheet →
 * the swipe → confirmation → submitTx or the signature, with react-native-webview a stub.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

// Public development address (Hardhat/Foundry), and made-up ones: no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (c: string) => mockWeb.injected.push(c), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockNav = { url: 'https://evil.example/' };
const mockNet = { id: 'ethereum' };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockNav.url }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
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
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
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
    return { id: 'a4', waits: false, sent: new Promise(() => {}) };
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
import { clockNow } from '@/core/guard/clock';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { markUnlocked } from '@/wallet/unlockClock';

const SITE = 'https://evil.example';
const PAGE = 'https://evil.example/';
testClock();
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
async function open() {
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
async function ask(method: string, params: unknown[], id = freshId()) {
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: PAGE } }));
  return id;
}
/** Lets what was started settle: the chain's answers come by promises, after the request is in line. */
const settle = () => act(async () => new Promise<void>((resolve) => setImmediate(resolve)));
const fee = { gas: 200_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 2n * 10n ** 15n, likelyFee: 10n ** 15n, market: undefined };
const sendTx = async (tx: Record<string, unknown>) => {
  const id = await ask('eth_sendTransaction', [{ from: ME, ...tx }]);
  await settle();
  return id;
};
/** The fee comes (for `gas`), and the owner swipes the sheet's own way. */
async function swipe(label: 'スワイプで実行する' | 'スワイプで許可する', gas = fee.gas) {
  await act(async () => mockQuotes[0].resolve({ ...fee, gas }));
  await swipeToConfirm(label, { armMs: ARM_MS });
}

const openDetails = (label: 'くわしく見る' | 'くわしく見る・上限を決める' = 'くわしく見る') => act(async () => void fireEvent.press(screen.getByText(label)));

beforeEach(() => {
  // Unlocked, as when a site is used: without it every transaction counts as large.
  markUnlocked(clockNow());
  mockNet.id = 'ethereum';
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
  getSitesStore().update((l) => connectSite(l, SITE, ME, Date.now()));
});

/** What a page was told: the last answer sent into it. */
const answer = () => mockWeb.injected.filter((c) => /__ethpay\.(reject|resolve)\(/.test(c)).at(-1) ?? '';
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const SHOP = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const pay = encodeFunctionData({ abi: parseAbi(['function transfer(address to, uint256 amount)']), functionName: 'transfer', args: [SHOP, 1_000n * 10n ** 18n] });

describe('A4-L44: a transaction that names another network', () => {
  const TOLD = 'ネットワークのちがう依頼を、ことわりました';

  it('is refused without a sheet, as a signature is, and the owner is told', async () => {
    await open();
    await sendTx({ to: JPYC, data: pay, chainId: '0x89' });
    expect(screen.queryByText('手数料')).toBeNull();
    expect(mockQuotes).toHaveLength(0);
    expect(mockToast).toHaveBeenCalledWith(TOLD);
    expect(answer()).toContain('does not match the current network');
  });

  it('a signature for another network says the same words', async () => {
    await open();
    await ask('eth_signTypedData_v4', [ME, { domain: { name: 'x', chainId: 137 }, types: { Mail: [{ name: 'body', type: 'string' }] }, primaryType: 'Mail', message: { body: 'hi' } }]);
    expect(mockToast).toHaveBeenCalledWith(TOLD);
  });

  it.each([undefined, null, '0x1', '1', 1])('chainId %p on Ethereum: the sheet of today', async (chainId) => {
    await open();
    await sendTx({ to: JPYC, data: pay, chainId });
    await swipe('スワイプで実行する');
    expect(mockSubmitted).toHaveLength(1);
    expect(mockToast).not.toHaveBeenCalledWith(TOLD);
  });
});

describe('A4-L45: the network of a site\'s transaction is on its sheet', () => {
  it.each([
    ['ethereum', 'Ethereum'],
    ['base', 'Base'],
    ['polygon', 'Polygon'],
  ])('%s: named once, next to the fee, with the details closed and open', async (id, name) => {
    mockNet.id = id;
    mockCode.at = async () => '0x6000';
    await open();
    // (A contract's call: a send of coin to someone new has no details left to open, audit A4-J22.)
    await sendTx({ to: SHOP, value: '0x16345785d8a0000', data: '0x12345678' });
    // (The other 「ネットワーク」 is the label of what the network takes, below 「手数料」: D22.)
    expect(screen.getAllByText('ネットワーク')).toHaveLength(2);
    expect(screen.getAllByText(name)).toHaveLength(1);
    await openDetails();
    expect(screen.getAllByText('ネットワーク')).toHaveLength(2);
    expect(screen.getAllByText(name)).toHaveLength(1);
  });

  it('a signature says it in its details, as before, and not twice', async () => {
    await open();
    await ask('eth_signTypedData_v4', [ME, { domain: { name: 'x', chainId: 1 }, types: { Mail: [{ name: 'body', type: 'string' }] }, primaryType: 'Mail', message: { body: 'hi' } }]);
    await settle();
    expect(screen.queryByText('ネットワーク')).toBeNull();
    await openDetails();
    expect(screen.getAllByText('ネットワーク')).toHaveLength(1);
  });
});

describe('A4-I114: a page\'s ask to open another app', () => {
  const ASKS = /ほかのアプリ（電話）を開こうとしています/;
  const goToPhone = () => (mockWeb.props!.onShouldStartLoadWithRequest as (r: unknown) => boolean)({ url: 'tel:0990000000', isTopFrame: true });
  const phone = () => act(async () => void goToPhone());

  it('comes up over the page alone', async () => {
    await open();
    await phone();
    expect(screen.getByText(ASKS)).toBeTruthy();
  });

  it('not while the PIN or Face ID is asked for a request, nor after it; a new one, then, as before', async () => {
    let yes: (ok: boolean) => void = () => {};
    mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((resolve) => (yes = resolve)));
    await open();
    await sendTx({ to: SHOP, value: '0x1bc16d674ec80000' }); // 2 ETH: over the owner's amount
    await swipe('スワイプで実行する');
    await settle();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    await phone();
    expect(screen.queryByText(ASKS)).toBeNull();
    await act(async () => yes(false));
    await settle();
    expect(screen.queryByText(ASKS)).toBeNull();
    // The sheet's way down has to end before anything of the site's comes up again.
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 600)));
    await phone();
    expect(screen.getByText(ASKS)).toBeTruthy();
  });

  it('not in the same moment as a request, before the screen is drawn again', async () => {
    await open();
    await act(async () => {
      (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id: freshId(), method: 'personal_sign', params: ['hello there', ME] }), url: PAGE } });
      goToPhone();
    });
    expect(screen.getByText('スワイプで署名する')).toBeTruthy();
    expect(screen.queryByText(ASKS)).toBeNull();
  });

  it('not over the address sheet', async () => {
    await open();
    await act(async () => void fireEvent.press(screen.getByRole('button', { name: /^このページのアドレス/ })));
    await phone();
    expect(screen.queryByText(ASKS)).toBeNull();
  });
});

describe('A4-I115: a call written as `input`', () => {
  it('is on the sheet, in the estimate and in what is signed, not left out of a plain send', async () => {
    await open();
    const input = encodeFunctionData({ abi: parseAbi(['function depositFor(address who) payable']), args: [ME] });
    mockCode.at = async () => '0x6000';
    await sendTx({ to: ATTACKER, value: '0xde0b6b3a7640000', input });
    expect(screen.queryByText(/を送りますか？/)).toBeNull();
    expect(mockQuotes[0].tx).toMatchObject({ data: input });
    await swipe('スワイプで実行する');
    await settle();
    expect(JSON.stringify(mockSubmitted[0], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).toContain(input);
  });
});

describe('A4-I116: 「このサイトへのログインです」', () => {
  const signIn = (address: string) =>
    `evil.example wants you to sign in with your Ethereum account:\n${address}\n\nSign in.\n\nURI: https://evil.example\nVersion: 1\nChain ID: 1\nNonce: abcdEFGH1234\nIssued At: 2026-12-12T00:00:00Z`;

  it('is said of a sign-in with the address that signs, and not of one with another\'s', async () => {
    await open();
    await ask('personal_sign', [signIn(ME), ME]);
    await settle();
    expect(screen.getByText('このサイトへのログインです。')).toBeTruthy();
    await screen.unmount();
    await open();
    await ask('personal_sign', [signIn(SHOP), ME]);
    await settle();
    expect(screen.queryByText('このサイトへのログインです。')).toBeNull();
    expect(screen.getByText('この文に署名します。心当たりがなければやめてください。')).toBeTruthy();
  });
});
