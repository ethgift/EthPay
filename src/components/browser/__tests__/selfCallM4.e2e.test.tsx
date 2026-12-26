/**
 * A2-M4 through the real browser screen (PoC docs/security/poc/2026-12-11/tests/F02-04-impact/selfCall.e2e.poc.test.tsx,
 * turned around): src/app/web.tsx onMessage → router → decodeTransaction → RequestSheet → approve → confirmation →
 * submitTx, with react-native-webview a stub. A connected site asks a transaction to the signing account itself with
 * ERC-7579 execute(...) as its data: on an account delegated by EIP-7702 in another wallet, every token and all the
 * coin would go in one transaction. The sheet comes up at once, as today, and the network's RPCs are asked about the
 * account side by side with the fee; the swipe waits for both. Code there, or no RPC can say: red, ことわる first, and
 * Face ID or the PIN whatever the setting. No code: the yellow sheet of today.
 */
import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, parseAbi, stringToHex, type Hex } from 'viem';

import { renderWithTheme } from '@/test/render';
import { layOutSwipe } from '@/test/swipe';
import { testClock } from '@/test/testClock';

// Public development address (Hardhat/Foundry), and made-up ones: no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const COINU = getAddress('0x1111111111111111111111111111111111111111');
const ROUTER = getAddress('0x2222222222222222222222222222222222222222');
/** What an account delegated by EIP-7702 has as its code: 0xef0100, then the delegate's address. */
const DELEGATED = `0xef0100${'de1e9a7e'.repeat(5)}` as Hex;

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
jest.mock('@/wallet/opinions', () => ({
  opinions: () =>
    [0, 1, 2].map(() => ({
      getCode: ({ address }: { address: string }) => {
        mockCode.asked.push(address);
        return mockCode.at(address);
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
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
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
/** What the page was told for request `id`: 'ok' with the value, or the error's code. */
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
const fee = { gas: 200_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 2n * 10n ** 15n, likelyFee: 10n ** 15n, market: undefined };
const swipe = (label: string) => screen.getByLabelText(label);

// ERC-7579 batch: every token and the coin, to the attacker.
const EXEC = encodeFunctionData({
  abi: parseAbi(['function execute(bytes32 mode, bytes executionCalldata)']),
  functionName: 'execute',
  args: [
    `0x01${'00'.repeat(31)}`,
    encodeAbiParameters(
      [{ type: 'tuple[]', components: [{ name: 'target', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'callData', type: 'bytes' }] }],
      [
        [
          { target: JPYC, value: 0n, callData: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [ATTACKER, 100_000n * 10n ** 18n] }) },
          { target: COINU, value: 0n, callData: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [ATTACKER, 5_000n * 10n ** 18n] }) },
          { target: ATTACKER, value: 2_990_000_000_000_000_000n, callData: '0x' },
        ],
      ],
    ),
  ],
}) as Hex;
const delegated = async (address: string) => (address.toLowerCase() === ME.toLowerCase() ? DELEGATED : undefined);

beforeEach(() => {
  mockNet.id = 'ethereum';
  mockPolicy.value = 'large';
  mockQuotes.length = 0;
  mockSubmitted.length = 0;
  mockCode.at = async () => undefined;
  mockCode.asked = [];
  mockAuthorize.mockClear();
  mockToast.mockClear();
  getSitesStore().update(() => []);
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  getSitesStore().update((l) => connectSite(l, SITE, ME, Date.now()));
});

describe('A2-M4, then release condition 2 of docs/EIP7702.md: a site asks a transaction to the signing account itself', () => {
  // Before 2026-12-13 such a call came up red, and went with Face ID or the PIN. Once the wallet puts Calibur on its
  // accounts (src/core/sponsored), a call into the account is a call into its delegate: it is refused before anything
  // is shown or asked, whatever the account's code and the setting.
  it.each([
    ['execute(...) from a delegated account', delegated, EXEC],
    ['execute(...) from an account with no code', async () => undefined, EXEC],
    ["an inscription-like call (data 'data:,…')", async () => undefined, stringToHex('data:,hello')],
    ['a plain send to oneself', async () => undefined, undefined],
  ] as const)('%s: refused (4200), no sheet, the chain not asked, nothing signed', async (_name, at, data) => {
    mockPolicy.value = 'never';
    mockCode.at = at;
    await open();
    const id = await ask('eth_sendTransaction', [{ from: ME, to: ME.toLowerCase(), ...(data ? { data } : { value: '0x1' }) }]);
    await settle();
    expect(told(id)).toEqual({ code: 4200 });
    expect(mockCode.asked).toEqual([]);
    expect(mockQuotes).toHaveLength(0);
    expect(screen.queryByText('このサイトの操作を実行しますか？')).toBeNull();
    expect(screen.queryByText('自分のアドレスへの呼び出し')).toBeNull();
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted).toHaveLength(0);
  });

  it('a call to any other address asks the chain nothing, and its swipe is free with the fee as today', async () => {
    mockCode.at = delegated;
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: ROUTER, data: EXEC }]);
    await settle();
    expect(mockCode.asked).toEqual([]);
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    await act(async () => mockQuotes[0].resolve(fee));
    await layOutSwipe('スワイプで実行する', ARM_MS);
    expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(false);
  });
});
