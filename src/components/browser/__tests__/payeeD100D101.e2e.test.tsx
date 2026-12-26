/**
 * D100 (audit A2-M7) and D101 (audit A2-M8), through the real browser screen: src/app/web.tsx onMessage → router →
 * decodeTransaction → withPayee → RequestSheet → approve → confirmation → submitTx, with react-native-webview a stub.
 * A connected site asks Uniswap's Universal Router to sweep a token to someone else (an allowance left from an earlier
 * swap does the rest): red, its recipient whole, Face ID or the PIN as the owner chose in Settings. An ordinary swap to
 * the owner is the yellow sheet of today. A vault's redeem to someone else is red the same way.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, HttpRequestError, parseAbi, parseAbiParameters, stringToHex, zeroAddress, zeroHash, type Hex } from 'viem';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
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
// What they say a V3 position's owner is (audit A3-M1): ownerOf(tokenId), or undefined for a call that reverts.
const mockOwner: { of: (tokenId: bigint) => Promise<string | undefined> } = { of: async () => undefined };
// What they say a contract answers to asset() (audit A4-L46), or undefined for one that has no such function.
const mockAsks: { of: (functionName: string, address: string) => Promise<string | number | boolean | undefined> } = { of: async () => undefined };
jest.mock('@/wallet/opinions', () => ({
  opinions: () =>
    [0, 1, 2].map(() => ({
      getCode: ({ address }: { address: string }) => {
        mockCode.asked.push(address);
        return mockCode.at(address);
      },
      readContract: async ({ address, functionName, args }: { address: string; functionName: string; args: readonly bigint[] }) => {
        const o = functionName === 'ownerOf' ? await mockOwner.of(args[0]) : await mockAsks.of(functionName, address);
        if (!o) throw new Error('revert');
        return o;
      },
    })),
  publicOpinions: () => [],
}));
// The fee: what web.tsx asks it for is recorded; it answers when the test says.
const mockQuotes: { tx: Record<string, unknown>; resolve: (fee: unknown) => void; reject: (e: Error) => void }[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: (_n: unknown, tx: Record<string, unknown>) => new Promise((resolve, reject) => mockQuotes.push({ tx, resolve, reject })),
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
import { groupedLines } from '@/core/contacts/lookalike';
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
const fee = { gas: 200_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 2n * 10n ** 15n, likelyFee: 10n ** 15n, market: undefined };
const UR = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const execute = (commands: Hex, inputs: Hex[]) =>
  encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']), functionName: 'execute', args: [commands, inputs, 9999999999n] });
/** The sheet is red all the same; whether the swipe asks is what the owner chose in Settings (D27, 2026-12-25). */
const CHOICES = [
  ['large', 1],
  ['never', 0],
] as const;
const sweepTo = (to: Hex) => encodeAbiParameters(parseAbiParameters('address, address, uint256'), [USDC, to, 1n]);
void COINU;
void ROUTER;
void DELEGATED;
void stringToHex;
void erc20Abi;

beforeEach(() => {
  mockNet.id = 'ethereum';
  mockPolicy.value = 'large';
  mockQuotes.length = 0;
  mockSubmitted.length = 0;
  mockCode.at = async () => undefined;
  mockCode.asked = [];
  mockOwner.of = async () => undefined;
  mockAsks.of = async () => undefined;
  mockAuthorize.mockClear();
  mockToast.mockClear();
  getSitesStore().update(() => []);
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  getSitesStore().update((l) => connectSite(l, SITE, ME, Date.now()));
});

describe('D100: a Universal Router payout to someone else', () => {
  it.each(CHOICES)("red, 「受け取り先があなたではありません」 and the whole address; '%s': asked %i times", async (policy, asked) => {
    mockPolicy.value = policy;
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: UR, data: execute('0x04', [sweepTo(ATTACKER)]) }]);
    await settle();
    expect(screen.getByText('受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。')).toBeTruthy();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    for (const line of groupedLines(ATTACKER)) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで実行する')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    if (asked) expect(mockAuthorize).toHaveBeenCalledWith('「メイン」（0x7099…79C8）で、受け取り先があなたではない操作をします。0xBAd0…0Bad が受け取ります。', undefined, { high: true });
    expect(mockSubmitted[0].decoded).toMatchObject({ kind: 'contract-call', to: UR, redFlag: 'payee', payee: ATTACKER });
  });

  it("an ordinary sweep to the owner: the yellow sheet of today, 'never' with the swipe alone", async () => {
    mockPolicy.value = 'never';
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: UR, data: execute('0x04', [sweepTo('0x0000000000000000000000000000000000000001')]) }]);
    await settle();
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    expect(screen.queryByText('受け取り先')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).not.toHaveProperty('redFlag');
  });
});

describe("D101: a vault's redeem to someone else", () => {
  it.each(CHOICES)("red, its receiver whole; '%s': asked %i times", async (policy, asked) => {
    mockPolicy.value = policy;
    await open();
    const data = encodeFunctionData({ abi: parseAbi(['function redeem(uint256 shares, address receiver, address owner)']), functionName: 'redeem', args: [5n, ATTACKER, ME] });
    await ask('eth_sendTransaction', [{ from: ME, to: JPYC, data }]);
    await settle();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'payee', payee: ATTACKER, shares: 5n });
  });
});

describe('A4-L46: a deposit into a vault for someone else', () => {
  const abi = parseAbi(['function deposit(uint256 assets, address receiver)', 'function multicall(bytes[] data)']);
  const deposit = (to: Hex) => encodeFunctionData({ abi, functionName: 'deposit', args: [5n, to] });

  it.each(CHOICES)("the contract answers asset(): red, the receiver whole; the swipe waits for the answer; '%s': asked %i times", async (policy, asked) => {
    mockPolicy.value = policy;
    const waiting: ((o: string | undefined) => void)[] = [];
    mockAsks.of = (fn) => (fn === 'asset' ? new Promise((resolve) => void waiting.push(resolve)) : Promise.resolve(undefined));
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: COINU, data: deposit(ATTACKER) }]);
    await settle();
    await act(async () => mockQuotes[0].resolve(fee));
    expect(mockSheet.props).toMatchObject({ request: expect.objectContaining({ reading: true }) });
    // One of the three says so: enough.
    await act(async () => waiting[1](USDC));
    await settle();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    for (const line of groupedLines(ATTACKER)) expect(screen.getByText(line)).toBeTruthy();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'payee', payee: ATTACKER });
    expect(mockSubmitted[0].decoded).not.toHaveProperty('shares');
  });

  it.each([
    ['to the owner', deposit(ME), async () => USDC],
    ['at a contract that is no vault', deposit(ATTACKER), async () => undefined],
  ])('%s: the ordinary call of today', async (_name, data, of) => {
    mockPolicy.value = 'never';
    mockAsks.of = of;
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: COINU, data }]);
    await settle();
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    expect(screen.queryByText('受け取り先')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
  });
});

describe('A3-M1: increaseLiquidity on a V3 position, its owner asked of the chain', () => {
  const NPM = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
  const increase = (tokenId: bigint) =>
    encodeFunctionData({
      abi: parseAbi(['function increaseLiquidity((uint256 tokenId, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)']),
      functionName: 'increaseLiquidity',
      args: [{ tokenId, amount0Desired: 10n ** 24n, amount1Desired: 10n ** 24n, amount0Min: 0n, amount1Min: 0n, deadline: 9999999999n }],
    });

  it("the owner's own position: the yellow sheet of today, 'never' with the swipe alone", async () => {
    mockPolicy.value = 'never';
    mockOwner.of = async () => ME;
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: NPM, data: increase(5n) }]);
    await settle();
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    expect(screen.queryByText('受け取り先')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).not.toHaveProperty('redFlag');
  });

  it.each(CHOICES)("someone else's position: red, its owner whole; '%s': asked %i times", async (policy, asked) => {
    mockPolicy.value = policy;
    mockOwner.of = async () => ATTACKER;
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: NPM, data: increase(123456n) }]);
    await settle();
    expect(screen.getByText('受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。')).toBeTruthy();
    for (const line of groupedLines(ATTACKER)) expect(screen.getByText(line)).toBeTruthy();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(asked);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'payee', payee: ATTACKER });
  });

  it('the swipe waits for the answer; no answer (a position that does not exist): red, and asked under every choice', async () => {
    mockPolicy.value = 'never';
    const waiting: ((o: string | undefined) => void)[] = [];
    mockOwner.of = () => new Promise((resolve) => void waiting.push(resolve));
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: NPM, data: increase(9n) }]);
    await settle();
    await act(async () => mockQuotes[0].resolve(fee));
    // Still asking: the sheet is yellow, but the swipe cannot be made.
    expect(mockSheet.props).toMatchObject({ request: expect.objectContaining({ reading: true }) });
    expect(waiting).toHaveLength(3);
    await act(async () => waiting.forEach((answer) => answer(undefined)));
    await settle();
    expect(mockSheet.props).toMatchObject({ request: expect.objectContaining({ reading: false }) });
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'router' });
  });
});

describe('A4-J110: an NFT market’s order that calls the owner’s collection a token', () => {
  const SEAPORT = getAddress('0x0000000000000068F116a894984e2DB1123eB395');
  const APES = getAddress('0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D');
  const JUNK = getAddress('0x3333333333333333333333333333333333333333');
  const abi = parseAbi([
    'struct O { uint8 k; address t; uint256 i; uint256 a; uint256 b; }',
    'struct C { uint8 k; address t; uint256 i; uint256 a; uint256 b; address to; }',
    'struct P { address offerer; address zone; O[] offer; C[] ask; uint8 form; uint256 f; uint256 u; bytes32 z; uint256 s; bytes32 c; uint256 n; }',
    'struct S { P p; bytes signature; }',
    'function fulfillOrder(S order, bytes32 conduit)',
  ]);
  const thing = (k: number, t: Hex, a: bigint) => ({ k, t, i: 0n, a, b: a });
  /** "5 of JUNK" for "3743 of a token" which is the owner's collection. */
  const data = encodeFunctionData({
    abi,
    args: [
      {
        p: { offerer: ATTACKER, zone: zeroAddress, offer: [thing(1, JUNK, 5n)], ask: [{ ...thing(1, APES, 3743n), to: ATTACKER }], form: 0, f: 0n, u: 2n ** 40n, z: zeroHash, s: 1n, c: zeroHash, n: 1n },
        signature: '0x',
      },
      zeroHash,
    ],
  });
  const chain = async (fn: string, address: string) => (fn === 'supportsInterface' ? address === APES : fn === 'decimals' && address === JUNK ? 18 : undefined);

  it('red as a call that was not read (audit A4-J167), always confirmed; the swipe waits for the chain', async () => {
    mockPolicy.value = 'never';
    const waiting: (() => void)[] = [];
    mockAsks.of = (fn, address) => new Promise((resolve) => void waiting.push(() => void chain(fn, address).then(resolve)));
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: SEAPORT, data }]);
    await settle();
    await act(async () => mockQuotes[0].resolve(fee));
    expect(mockSheet.props).toMatchObject({ request: expect.objectContaining({ reading: true }) });
    await act(async () => waiting.forEach((answer) => answer()));
    await settle();
    expect(screen.queryByText(/^出ていく量/)).toBeNull();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'unreadable' });
  });

  it('two tokens, as the chain says: the ordinary call of today', async () => {
    mockPolicy.value = 'never';
    mockAsks.of = async (fn) => (fn === 'decimals' ? 18 : undefined);
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: SEAPORT, data }]);
    await settle();
    expect(screen.queryByText('受け取り先')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('no RPC reached: red, saying so; the tap on 「見積もれませんでした」 asks them again too, and it is the ordinary call then (A4-J179)', async () => {
    mockPolicy.value = 'never';
    const down = new HttpRequestError({ url: 'https://rpc.example' });
    const why = /^接続先が答えないので、この操作の中身を確かめられません。/;
    mockAsks.of = async () => Promise.reject(down);
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: SEAPORT, data }]);
    await settle();
    expect(screen.getByText(why)).toBeTruthy();
    expect(screen.queryByText(/読み解けない/)).toBeNull();
    await act(async () => mockQuotes[0].reject(down));
    mockAsks.of = async (fn) => (fn === 'decimals' ? 18 : undefined);
    await act(async () => void fireEvent.press(screen.getByText('見積もれませんでした')));
    await settle();
    expect(screen.queryByText(why)).toBeNull();
    await act(async () => mockQuotes[1].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).not.toHaveProperty('redFlag');
  });

  it('nobody answers: red as a call that was not read, and asked under every choice', async () => {
    mockPolicy.value = 'never';
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: SEAPORT, data }]);
    await settle();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSubmitted[0].decoded).toMatchObject({ redFlag: 'unreadable' });
  });
});
