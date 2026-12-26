/**
 * A2-L22 through the real browser screen (PoCs docs/security/poc/2026-12-11/tests/F05-02-impact/coinWithData.poc.test.tsx
 * and F05-02-code/coinWithDataThroughWeb.poc.test.tsx, turned around): src/app/web.tsx onMessage → router →
 * decodeTransaction → RequestSheet → approve → confirmation → submitTx, with react-native-webview a stub. The owner knows
 * お店 (a contact) at REAL; FAKE has its first 4 and last 4 characters. A connected site asks 1 ETH with 4 bytes of data.
 * The network's RPCs are asked, side by side with the fee, whether the target runs code. With no code there it runs no
 * code and the coin simply goes: the request is the plain send it is, with M16's rows (the whole address, the
 * look-alike line or the first-time note) and D91's ask whatever the amount and the owner's choice (again since D28 of
 * 2026-12-26: for a day 「たしかめない」 let it go with the swipe). A contract there, or no word: as today, except that a
 * contract at a look-alike address is red with the look-alike rows too.
 */
import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';
import { clockNow } from '@/core/guard/clock';
import { forgetPairs } from '@/wallet/lookalikeMemory';
import { markUnlocked } from '@/wallet/unlockClock';

// Public development addresses (Hardhat/Foundry), no real funds; FAKE is made up: お店's first 4 and last 4.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const REAL = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const FAKE = getAddress('0x3C44000000000000000000000000000000c093BC');
const RANDOM = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
/** Some contract's code (what getCode answers at a contract). */
const CONTRACT = '0x6080604052348015600f57600080fd5b50' as Hex;

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
// The owner knows お店, as a saved contact is known (wallet/knownRecipients).
const mockSources = { contacts: [{ address: REAL, name: 'お店' }], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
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
const mockNav = { url: 'https://shop.example/' };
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
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [] }));
// What each of the network's three RPCs (by its place) says is the code at an address (viem's getCode: undefined for none).
const mockCode: { at: (address: string, rpc: number) => Promise<Hex | undefined>; asked: string[] } = { at: async () => undefined, asked: [] };
jest.mock('@/wallet/opinions', () => ({
  opinions: () =>
    [0, 1, 2].map((rpc) => ({
      getCode: ({ address }: { address: string }) => {
        mockCode.asked.push(address);
        return mockCode.at(address, rpc);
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
// The queue that signs and sends: what web.tsx hands it is recorded, and nothing is sent.
const mockSubmitted: Record<string, unknown>[] = [];
jest.mock('@/wallet/txActivity', () => ({
  ...jest.requireActual('@/wallet/txActivity'),
  submitTx: (p: Record<string, unknown>) => {
    mockSubmitted.push(p);
    return { id: 'l22', waits: false, sent: new Promise(() => {}) };
  },
}));
const mockPolicy = { value: 'large' };
// No amount set for any token, as the app ships: any send is over what goes with the swipe alone. A test may set one.
const mockLimits: { value: Record<string, string> } = { value: {} };
const FIVE_ETH = { 'ethereum:ETH': String(5n * 10n ** 18n) };
const mockContacts = [{ id: 'c1', address: REAL, name: 'お店', icon: 'person', color: 'blue', trusted: false, createdAt: 1 }];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => mockPolicy.value }),
  getLimitsStore: () => ({ get: () => mockLimits.value }),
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
import { CODE_READ_MS } from '@/wallet/codeRead';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';

const SITE = 'https://shop.example';
const PAGE = 'https://shop.example/';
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
const fee = { gas: 21_100n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n, market: undefined };
const swipe = (label: string) => screen.getByLabelText(label);
/** Whether `first` comes before `then` on the screen. */
const before = (first: string, then: string) => {
  const drawn = JSON.stringify(screen.toJSON());
  return drawn.includes(first) && drawn.includes(then) && drawn.indexOf(first) < drawn.indexOf(then);
};
type J = { children?: (J | string)[] | null } | string | null;
const walk = (n: J | J[], out: string[]) => {
  if (n === null) return;
  if (Array.isArray(n)) return n.forEach((x) => walk(x, out));
  if (typeof n === 'string') return void out.push(n);
  for (const c of n.children ?? []) walk(c, out);
};
/** The sheet's words, from its title on (past the browser's own). */
const sheetText = () => {
  const out: string[] = [];
  walk(screen.toJSON() as J | J[], out);
  const all = out.join('');
  return all.slice(all.search(/1 ETH を送りますか？|サイトの操作で/));
};

const ONE_ETH = '0xde0b6b3a7640000';
const LIKE = /アドレス帳の「お店」/;
const FIRST = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
const UNREAD = '中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。';
// (Not to whom: the ends of FAKE are お店's.)
const QUESTION = '「メイン」（0x7099…79C8）で、1 ETH を送金します。';
const coinCall = (to: string) => [{ from: ME, to, value: ONE_ETH, data: '0xdeadbeef' }];
/** An RPC's answer when there is a contract at `where` and nothing anywhere else. */
const contractAt = (where: string) => async (address: string) => (address.toLowerCase() === where.toLowerCase() ? CONTRACT : undefined);

beforeEach(() => {
  // Unlocked, the clock untouched since: else every send asks (audit A4-C313).
  markUnlocked(clockNow());
  forgetPairs();
  mockNet.id = 'ethereum';
  mockPolicy.value = 'large';
  mockLimits.value = {};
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

/** Lets the swipe's wait pass on the real clock. */
const armed = () => act(() => new Promise<void>((ok) => setTimeout(ok, ARM_MS + 50)));

describe('A2-L22: a site asks 1 ETH with 4 bytes of data', () => {
  it('to a look-alike with no code: the red send sheet, the look-alike line and the whole address; asked about, though the amount alone would not be', async () => {
    mockLimits.value = FIVE_ETH;
    await open();
    await ask('eth_sendTransaction', coinCall(FAKE));
    await settle();
    // Each of the network's RPCs was asked about the target.
    expect(mockCode.asked).toEqual([FAKE, FAKE, FAKE]);
    expect(screen.getByText('1 ETH を送りますか？')).toBeTruthy();
    expect(screen.queryByText(/サイトの操作で/)).toBeNull();
    expect(screen.queryByText(UNREAD)).toBeNull();
    expect(screen.getByText(LIKE)).toBeTruthy();
    for (const line of groupedLines(FAKE)) expect(screen.getByText(line)).toBeTruthy();
    expect(before('ことわる', 'スワイプで許可する')).toBe(true);
    expect(screen.queryByLabelText('スワイプで実行する')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith(QUESTION, undefined, { high: true });
    // What is signed is the site's transaction as it came, its data too; it is handed on read as the send it is.
    expect(mockSubmitted).toHaveLength(1);
    expect(mockSubmitted[0].tx).toEqual({ from: ME, to: FAKE, value: 10n ** 18n, data: '0xdeadbeef' });
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'send-native', to: FAKE, value: 10n ** 18n });
  });

  it('the sheet is up at once, red for the look-alike before the chain answers; the answer makes it the send sheet before its swipe takes a finger', async () => {
    mockLimits.value = FIVE_ETH;
    let answer: (code: Hex | undefined) => void = () => {};
    const read = new Promise<Hex | undefined>((resolve) => (answer = resolve));
    mockCode.at = () => read;
    await open();
    await ask('eth_sendTransaction', coinCall(FAKE));
    await settle();
    // Nothing waits before the sheet, and the fee is worked out side by side with the read.
    expect(screen.getByText(/サイトの操作で\s*1 ETH 出ていきます/)).toBeTruthy();
    expect(screen.getByText(LIKE)).toBeTruthy();
    expect(mockQuotes).toHaveLength(1);
    await act(async () => mockQuotes[0].resolve(fee));
    await layOutSwipe('スワイプで許可する', ARM_MS);
    expect(swipe('スワイプで許可する').props['aria-disabled']).toBe(true);
    // No code there: the send it is, still red, and its swipe takes a finger once that has been up for the wait (audit A4-C283).
    await act(async () => answer(undefined));
    expect(screen.getByText('1 ETH を送りますか？')).toBeTruthy();
    expect(screen.getByText(LIKE)).toBeTruthy();
    expect(swipe('スワイプで許可する').props['aria-disabled']).toBe(true);
    await armed();
    expect(swipe('スワイプで許可する').props['aria-disabled']).toBe(false);
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize.mock.calls).toEqual([[QUESTION, undefined, { high: true }]]);
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'send-native', to: FAKE, value: 10n ** 18n });
  });

  it("the same under 'never': a look-alike is asked about whatever is chosen (D28 of 2026-12-26)", async () => {
    mockPolicy.value = 'never';
    await open();
    await ask('eth_sendTransaction', coinCall(FAKE));
    await settle();
    expect(screen.getByText(LIKE)).toBeTruthy();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize.mock.calls).toEqual([[QUESTION, undefined, { high: true }]]);
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'send-native', to: FAKE, value: 10n ** 18n });
  });

  it('to an address that looks like nothing, with no code: the yellow send sheet, the first-time note and the whole address; within the amount the swipe alone, as a plain send', async () => {
    mockLimits.value = FIVE_ETH;
    await open();
    await ask('eth_sendTransaction', coinCall(RANDOM));
    await settle();
    expect(mockCode.asked).toEqual([RANDOM, RANDOM, RANDOM]);
    expect(screen.getByText('1 ETH を送りますか？')).toBeTruthy();
    expect(screen.getByText(FIRST)).toBeTruthy();
    for (const line of groupedLines(RANDOM)) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(LIKE)).toBeNull();
    expect(screen.queryByText(UNREAD)).toBeNull();
    expect(screen.queryByLabelText('スワイプで許可する')).toBeNull();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].tx).toEqual({ from: ME, to: RANDOM, value: 10n ** 18n, data: '0xdeadbeef' });
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'send-native', to: RANDOM, value: 10n ** 18n });
  });

  it.each([
    ['a look-alike', FAKE],
    ['an address that looks like nothing', RANDOM],
  ])('to %s with no code: the very sheet the same payment without data gets', async (_name, to) => {
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to, value: ONE_ETH }]);
    await act(async () => mockQuotes[0].resolve(fee));
    const plain = sheetText();
    await act(async () => (mockSheet.props!.onReject as () => void)());
    await ask('eth_sendTransaction', coinCall(to));
    await settle();
    await act(async () => mockQuotes[1].resolve(fee));
    expect(plain).toMatch(/^1 ETH を送りますか？/);
    expect(sheetText()).toBe(plain);
  });

  it('a contract at the look-alike address: red, with the look-alike line and the whole address, and asked about', async () => {
    mockCode.at = contractAt(FAKE);
    await open();
    await ask('eth_sendTransaction', coinCall(FAKE));
    await settle();
    expect(screen.getByText(/サイトの操作で\s*1 ETH 出ていきます/)).toBeTruthy();
    expect(screen.getByText(LIKE)).toBeTruthy();
    for (const line of groupedLines(FAKE)) expect(screen.getByText(line)).toBeTruthy();
    expect(before('ことわる', 'スワイプで許可する')).toBe(true);
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    // (In the words of its title: what the call does with the coin, nobody can say.)
    expect(mockAuthorize.mock.calls).toEqual([['「メイン」（0x7099…79C8）で、1 ETH が出ていく操作をします。', undefined, { high: true }]]);
    expect(mockSubmitted[0].tx).toEqual({ from: ME, to: FAKE, value: 10n ** 18n, data: '0xdeadbeef' });
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'contract-call', to: FAKE, value: 10n ** 18n, selector: '0xdeadbeef' });
  });

  it('a contract anywhere else (a swap, a mint): the yellow sheet of today at once, and its swipe waits for the fee alone', async () => {
    mockPolicy.value = 'never';
    // One RPC says there is code; the other two never answer: the first word of code is enough.
    mockCode.at = (address, rpc) => (rpc === 1 ? contractAt(RANDOM)(address) : new Promise(() => {}));
    await open();
    await ask('eth_sendTransaction', coinCall(RANDOM));
    await settle();
    expect(screen.getByText(/サイトの操作で\s*1 ETH 出ていきます/)).toBeTruthy();
    expect(screen.getByText(UNREAD)).toBeTruthy();
    expect(screen.queryByText('送り先')).toBeNull();
    expect(screen.queryByText(FIRST)).toBeNull();
    expect(screen.queryByText(groupedLines(RANDOM)[0])).toBeNull();
    expect(screen.queryByLabelText('スワイプで許可する')).toBeNull();
    // Laid out and armed, it takes no finger until the fee has come, and the wait is counted from then (audit A4-C283).
    await layOutSwipe('スワイプで実行する', ARM_MS);
    expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(true);
    await act(async () => mockQuotes[0].resolve(fee));
    expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(true);
    await armed();
    expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(false);
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'contract-call', to: RANDOM, value: 10n ** 18n, selector: '0xdeadbeef' });
  });

  it('no RPC answers: the sheet of today at once; its swipe waits CODE_READ_MS at most, and the call goes as it came', async () => {
    mockPolicy.value = 'never';
    mockCode.at = () => new Promise(() => {});
    await open();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      await ask('eth_sendTransaction', coinCall(RANDOM));
      await settle();
      expect(screen.getByText(/サイトの操作で\s*1 ETH 出ていきます/)).toBeTruthy();
      await act(async () => mockQuotes[0].resolve(fee));
      const shown = sheetText();
      // (Laying the swipe out and arming it lets ARM_MS of the wait pass.)
      await layOutSwipe('スワイプで実行する', ARM_MS);
      expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(true);
      // Nor is an approval that comes by another way taken while the chain is asked.
      await act(async () => (mockSheet.props!.onApprove as (o: unknown) => void)({ saw: { told: true, alike: false }, proof: { via: 'swipe' } }));
      expect(mockSubmitted).toHaveLength(0);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(CODE_READ_MS - ARM_MS - 1);
      });
      expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(true);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      await settle();
      expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(true);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ARM_MS);
      });
      expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(false);
      expect(sheetText()).toBe(shown);
      await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
      expect(mockAuthorize).not.toHaveBeenCalled();
      expect(mockSubmitted).toHaveLength(1);
      expect(mockSubmitted[0].tx).toEqual({ from: ME, to: RANDOM, value: 10n ** 18n, data: '0xdeadbeef' });
      expect(mockSubmitted[0].decoded).toEqual({ kind: 'contract-call', to: RANDOM, value: 10n ** 18n, selector: '0xdeadbeef' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('a send with no data, and a call with no coin, ask the chain nothing: as today', async () => {
    await open();
    await ask('eth_sendTransaction', [{ from: ME, to: FAKE, value: ONE_ETH }]);
    await settle();
    expect(screen.getByText(LIKE)).toBeTruthy();
    await act(async () => (mockSheet.props!.onReject as () => void)());
    await ask('eth_sendTransaction', [{ from: ME, to: RANDOM, data: '0xdeadbeef' }]);
    await settle();
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    await act(async () => mockQuotes[1].resolve(fee));
    await layOutSwipe('スワイプで実行する', ARM_MS);
    expect(swipe('スワイプで実行する').props['aria-disabled']).toBe(false);
    expect(mockCode.asked).toEqual([]);
  });
});

describe("A4-M1, follow-up: 1 ETH with data shaped like Aave's withdraw, which names a friend", () => {
  // The coin goes to RANDOM; REAL (お店, a contact) is only named in the data.
  const data = encodeFunctionData({ abi: parseAbi(['function withdraw(address asset, uint256 amount, address to)']), functionName: 'withdraw', args: [FAKE, 1n, REAL] });
  const withdraw = () => ask('eth_sendTransaction', [{ from: ME, to: RANDOM, value: ONE_ETH, data }]);
  const WARNS = /受け取り先があなたではありません。/;

  it('no code at the address called: the plain send, to the address the coin goes to; the friend is not named', async () => {
    await open();
    await withdraw();
    await settle();
    expect(screen.getByText('1 ETH を送りますか？')).toBeTruthy();
    expect(screen.queryByText(WARNS)).toBeNull();
    expect(screen.queryByText('受け取り先')).toBeNull();
    for (const line of groupedLines(RANDOM)) expect(screen.getByText(line)).toBeTruthy();
    await act(async () => mockQuotes[0].resolve(fee));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'send-native', to: RANDOM, value: 10n ** 18n });
  });

  it.each<[string, (address: string, rpc: number) => Promise<Hex | undefined>]>([
    ['a contract there', contractAt(RANDOM)],
    ['one RPC alone saying that there is no code', async (_a, rpc) => (rpc ? Promise.reject(new Error('down')) : undefined)],
  ])('%s: red, and it says that the coin does not go to the one named', async (_name, at) => {
    mockCode.at = at;
    await open();
    await withdraw();
    await settle();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    expect(screen.getByText(/受け取り先のアドレスに届きます。ただし、いっしょに出ていく ETH は、受け取り先ではなく 0x9965 ・・ A4dc に届きます。$/)).toBeTruthy();
    expect(swipe('スワイプで許可する')).toBeTruthy();
  });
});
