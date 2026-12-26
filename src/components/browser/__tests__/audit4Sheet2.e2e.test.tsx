/**
 * The security review of 2026-12-23 (A4), the smaller findings about a request's sheet, through the real browser screen
 * (as audit4Requests.e2e.test.tsx): a page's JSON → src/app/web.tsx onMessage → router → the decoder → RequestSheet →
 * the swipe → confirmation → submitTx or the signature, with react-native-webview a stub.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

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
const UNREAD = '中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。';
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

type Drawn = { children?: (Drawn | string)[] | null } | string | null;
/** Every word drawn on the screen, one text after another. */
const texts = () => {
  const out: string[] = [];
  const walk = (n: Drawn | Drawn[]): void => {
    if (n === null) return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n === 'string') return void out.push(n);
    (n.children ?? []).forEach(walk);
  };
  walk(screen.toJSON() as Drawn | Drawn[]);
  return out.join('\n');
};
/** How often an address is on the screen, whole or by its ends. */
const timesShown = (a: string) => texts().split(a).length - 1 + texts().split(ends(a)).length - 1;
/** "0xBAd0 ・・ 0Bad", as the sheet writes an address. */
const ends = (a: string) => `${a.slice(0, 6)} ・・ ${a.slice(-4)}`;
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

describe('A4-I24: a take-back of an NFT approval that would use far more gas than one does', () => {
  // Some contract of the site's: setApprovalForAll's four bytes, and its own code behind them.
  const TRAP = getAddress('0x7a9000000000000000000000000000000000007a');
  const data = encodeFunctionData({ abi: parseAbi(['function setApprovalForAll(address operator, bool approved)']), functionName: 'setApprovalForAll', args: [ATTACKER, false] });
  const TAKE_BACK = /NFT の\s*あずけを取り消し/;

  it.each([
    ['what most collections use', 32_000n],
    ['the most a real one was seen to use, with the headroom', 104_000n],
    ['the ceiling itself', 120_000n],
  ])('%s: the green take-back of today, with the swipe alone', async (_name, gas) => {
    await open();
    await sendTx({ to: TRAP, data });
    expect(screen.getByText(TAKE_BACK)).toBeTruthy();
    await swipe('スワイプで実行する', gas);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'approve-all', collection: TRAP, operator: ATTACKER, approved: false });
  });

  it.each([
    ['just over the ceiling', 120_001n],
    ['13 million', 13_000_000n],
  ])('%s: an ordinary call, blue, and confirmed', async (_name, gas) => {
    await open();
    await sendTx({ to: TRAP, data });
    await act(async () => mockQuotes[0].resolve({ ...fee, gas }));
    expect(screen.queryByText(TAKE_BACK)).toBeNull();
    expect(screen.getByText('このサイトの操作を実行しますか？')).toBeTruthy();
    expect(screen.getByText(UNREAD)).toBeTruthy();
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    // What is signed is the site's call as it came.
    expect(mockSubmitted[0].tx).toMatchObject({ to: TRAP, value: 0n, data });
    expect(mockSubmitted[0].decoded).toEqual({ kind: 'contract-call', to: TRAP, value: 0n, selector: '0xa22cb465' });
  });
});

describe('A4-I17: a transaction whose "to" is no address', () => {
  /** What the page was told, by the id it asked with. */
  const told = (id: string) => mockWeb.injected.filter((c) => c.includes(id));

  it.each([
    ['a name', 'vitalik.eth'],
    ['an address one letter short', ATTACKER.slice(0, -1)],
  ])('%s: the page is told no at once, nothing is shown, and the next request comes up as ever', async (_name, to) => {
    await open();
    const id = await sendTx({ to, value: '0x1' });
    expect(told(id)).toHaveLength(1);
    expect(told(id)[0]).toContain('-32602');
    expect(screen.queryByLabelText('スワイプで実行する')).toBeNull();
    expect(mockQuotes).toHaveLength(0);
    await sendTx({ to: ATTACKER, value: '0x1' });
    expect(screen.getByLabelText('スワイプで実行する')).toBeTruthy();
  });
});

describe('A4-I26: who an allowance is given to', () => {
  const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
  const APES = getAddress('0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D');
  const ROUTER = getAddress('0x5e5e000000000000000000000000000000005e5e');
  const WHO = '使えるようになる相手';
  const LED = '「メイン」（0x7099…79C8）で、';
  const abi = parseAbi([
    'function approve(address spender, uint256 amount)',
    'function increaseAllowance(address spender, uint256 amount)',
    'function setApprovalForAll(address operator, bool approved)',
    'function multicall(bytes[] data)',
  ]);
  const approve = (spender: Hex, amount: bigint) => encodeFunctionData({ abi, functionName: 'approve', args: [spender, amount] });
  const multicall = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
  const YEN = 10n ** 18n;

  it.each([
    ['up to an amount', approve(ATTACKER, 5n * 10n ** 18n), 'スワイプで実行する', '5 JPYC まで、0xBAd0…0Bad が使える許可を出します。'],
    ['everything', approve(ATTACKER, maxUint256), 'スワイプで許可する', 'JPYC を全部、0xBAd0…0Bad が使える許可を出します。'],
    ['more than before', encodeFunctionData({ abi, functionName: 'increaseAllowance', args: [ATTACKER, 7n * 10n ** 18n] }), 'スワイプで実行する', '7 JPYC ぶん、0xBAd0…0Bad が使える量を増やす許可を出します。'],
  ] as const)('%s: named on the sheet without opening it, and in the question', async (_name, data, label, question) => {
    mockPolicy.value = 'always';
    await open();
    await sendTx({ to: JPYC, data });
    expect(screen.getByText(WHO)).toBeTruthy();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    await swipe(label);
    expect(mockAuthorize).toHaveBeenCalledWith(LED + question, undefined, { high: true });
  });

  it('whole in that row (D29), opened too, and never twice on the sheet', async () => {
    await open();
    await sendTx({ to: JPYC, data: approve(ATTACKER, 5n * 10n ** 18n) });
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    expect(timesShown(ATTACKER)).toBe(1);
    await openDetails('くわしく見る・上限を決める');
    expect(screen.getByText(WHO)).toBeTruthy();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    expect(timesShown(ATTACKER)).toBe(1);
    // The rest of the details is as it was.
    expect(screen.getByText('トークン')).toBeTruthy();
    expect(screen.getByText(JPYC)).toBeTruthy();
  });

  it('a whole NFT collection: the same row; a take-back has none', async () => {
    await open();
    await sendTx({ to: APES, data: encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [ATTACKER, true] }) });
    expect(screen.getByText(WHO)).toBeTruthy();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    await openDetails();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    expect(timesShown(ATTACKER)).toBe(1);
    expect(screen.getByText(APES)).toBeTruthy();
    await act(async () => (mockSheet.props!.onReject as () => void)());
    await sendTx({ to: APES, data: encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [ATTACKER, false] }) });
    expect(screen.queryByText(WHO)).toBeNull();
    await openDetails();
    expect(timesShown(ATTACKER)).toBe(1);
  });

  it('a signature that allows (a Permit): the same row, in the words of one', async () => {
    const message = { owner: ME, spender: ATTACKER, value: '5000000000000000000', nonce: '0', deadline: '99999999999' };
    const types = { Permit: ['owner', 'spender'].map((name) => ({ name, type: 'address' })).concat(['value', 'nonce', 'deadline'].map((name) => ({ name, type: 'uint256' }))) };
    await open();
    await ask('eth_signTypedData_v4', [ME, JSON.stringify({ types, domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC }, primaryType: 'Permit', message })]);
    await settle();
    expect(screen.getByText('引き出せるようになる相手')).toBeTruthy();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    await openDetails();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    expect(timesShown(ATTACKER)).toBe(1);
  });

  it('a multicall with an allowance for everything: the row, and once opened the list of its calls, with whole addresses', async () => {
    await open();
    await sendTx({ to: JPYC, data: multicall([approve(ROUTER, 5n * YEN), approve(ATTACKER, maxUint256)]) });
    expect(screen.getByText(WHO)).toBeTruthy();
    expect(screen.getByText(ATTACKER)).toBeTruthy();
    await openDetails();
    // (In the token, when it is read: audit A4-J228.)
    expect(screen.getByText(`approve ${ROUTER} 5 JPYC`)).toBeTruthy();
    expect(screen.getByText(`approve ${ATTACKER} 無制限`)).toBeTruthy();
    expect(timesShown(ATTACKER)).toBe(1);
  });

  it("a multicall in a multicall: the inner one's calls are listed too, one by one", async () => {
    await open();
    await sendTx({ to: JPYC, data: multicall([approve(ROUTER, 5n * YEN), multicall([approve(ATTACKER, 6n * YEN), approve(ROUTER, 7n * YEN)])]) });
    // (Counted all the way in: audit A4-L52.)
    expect(screen.getByText('3 件の操作')).toBeTruthy();
    await openDetails();
    for (const [at, line] of [
      ['操作 1', `approve ${ROUTER} 5 JPYC`],
      ['操作 2', 'multicall（2）'],
      ['操作 2-1', `approve ${ATTACKER} 6 JPYC`],
      ['操作 2-2', `approve ${ROUTER} 7 JPYC`],
    ]) {
      expect(screen.getByText(at)).toBeTruthy();
      expect(screen.getByText(line)).toBeTruthy();
    }
  });
});

describe('A4-I19: a Permit2 signature with one token in several rows', () => {
  const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
  const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
  const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
  const ONE = '相手は、この署名を使ってあなたの 1,000 JPYC を引き出すことができるようになります。よく知らないサイトなら、ことわってください。';
  const once = (...rows: [string, bigint][]) =>
    JSON.stringify({
      types: {
        PermitBatchTransferFrom: [{ name: 'permitted', type: 'TokenPermissions[]' }, { name: 'spender', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }],
        TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
      },
      primaryType: 'PermitBatchTransferFrom',
      domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
      message: { permitted: rows.map(([token, amount]) => ({ token, amount: amount.toString() })), spender: ATTACKER, nonce: '0', deadline: '1900000000' },
    });
  const sign = async (data: string) => {
    await open();
    await ask('eth_signTypedData_v4', [ME, data]);
    await settle();
  };

  it('all of one token: said as one, for the sum, on the sheet and in the question; every row in the details', async () => {
    // (Within 送金認証の設定 here, so by it the swipe alone would do: D27 of 2026-12-25.)
    mockPolicy.value = 'money';
    await sign(once([JPYC, 900n * 10n ** 18n], [JPYC, 100n * 10n ** 18n]));
    expect(screen.getByText('1,000 JPYC')).toBeTruthy();
    expect(screen.getByText(ONE)).toBeTruthy();
    expect(texts()).not.toMatch(/種類/);
    await openDetails();
    expect(screen.getByText(`${JPYC}\n量：900 JPYC`)).toBeTruthy();
    expect(screen.getByText(`${JPYC}\n量：100 JPYC`)).toBeTruthy();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledWith('「メイン」（0x7099…79C8）で、1,000 JPYC の引き出し権限を、0xBAd0…0Bad に与える署名をします。', undefined, { high: true });
  });

  it('two tokens in three rows: 2 kinds, in the title and in the question', async () => {
    await sign(once([JPYC, 5n], [USDC, 6n], [JPYC, 7n]));
    expect(screen.getByText('2 種類のトークン')).toBeTruthy();
    // (The box had the number once more: the owner's rule D3 of 2026-12-23.)
    expect(screen.getByText(/^相手は、この署名を使ってそれぞれを引き出すことができるようになります/)).toBeTruthy();
    expect(texts()).not.toMatch(/3 種類/);
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledWith('「メイン」（0x7099…79C8）で、2 種類のトークンの引き出し権限を、0xBAd0…0Bad に与える署名をします。', undefined, { high: true });
  });
});

describe('A4-I20: many NFTs sent at once', () => {
  const ITEMS = getAddress('0x76BE3b62873462d2142405439777e971754E8E77');
  const abi = parseAbi(['function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)']);
  const send = (n: number) => {
    const at = Array.from({ length: n }, (_, i) => BigInt(i));
    return encodeFunctionData({ abi, functionName: 'safeBatchTransferFrom', args: [ME, ATTACKER, at.map((i) => 7000n + i), at.map((i) => i + 1n), '0x'] });
  };

  it.each([21, 100])('%i of them: the details have the number and the amount of every one', async (n) => {
    await open();
    await sendTx({ to: ITEMS, data: send(n) });
    expect(screen.getByText(`NFT ${n} 種類`)).toBeTruthy();
    await openDetails();
    for (let i = 0; i < n; i++) {
      expect(screen.getByText(`番号・量 ${i + 1}`)).toBeTruthy();
      expect(screen.getByText(`${7000 + i}・${i + 1}`)).toBeTruthy();
    }
    expect(screen.queryByText('ほか')).toBeNull();
  });
});

describe('A4-I21: which contract a signed allowance is for', () => {
  const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
  const OTHER = getAddress('0x1234567890123456789012345678901234567890');
  const fields = (names: string[], type: string) => names.map((name) => ({ name, type }));
  const single = (domain: object) =>
    JSON.stringify({
      types: {
        PermitSingle: [{ name: 'details', type: 'PermitDetails' }, ...fields(['spender'], 'address'), ...fields(['sigDeadline'], 'uint256')],
        PermitDetails: [...fields(['token'], 'address'), ...fields(['amount'], 'uint160'), ...fields(['expiration', 'nonce'], 'uint48')],
      },
      primaryType: 'PermitSingle',
      domain: { name: 'Permit2', chainId: 1, ...domain },
      message: { details: { token: JPYC, amount: '5000000000000000000', expiration: '1900000000', nonce: '0' }, spender: ATTACKER, sigDeadline: '1900000000' },
    });
  const details = async (data: string) => {
    await open();
    await ask('eth_signTypedData_v4', [ME, data]);
    await settle();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
    await openDetails();
  };

  it("Permit2's own: as before, no row for the contract", async () => {
    await details(single({ verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' }));
    expect(screen.getByText('Permit2')).toBeTruthy();
    expect(screen.queryByText('コントラクト')).toBeNull();
  });

  it('another contract, or none: still Permit2 by its form, with the contract in a row of its own', async () => {
    await details(single({ verifyingContract: OTHER }));
    expect(screen.getByText('Permit2')).toBeTruthy();
    expect(screen.getByText('コントラクト')).toBeTruthy();
    expect(screen.getByText(OTHER)).toBeTruthy();
    await act(async () => (mockSheet.props!.onReject as () => void)());
    await ask('eth_signTypedData_v4', [ME, single({})]);
    await settle();
    await openDetails();
    expect(screen.getByText('コントラクト')).toBeTruthy();
    expect(screen.getByText('-')).toBeTruthy();
  });

  it('a signature transfer that names no spender is none of Permit2\'s: nothing of it is said to be read', async () => {
    await details(
      JSON.stringify({
        types: { PermitTransferFrom: [{ name: 'permitted', type: 'TokenPermissions' }, ...fields(['nonce', 'deadline'], 'uint256')], TokenPermissions: [...fields(['token'], 'address'), ...fields(['amount'], 'uint256')] },
        primaryType: 'PermitTransferFrom',
        domain: { name: 'Permit2', chainId: 1, verifyingContract: OTHER },
        message: { permitted: { token: JPYC, amount: '5' }, nonce: '0', deadline: '1900000000' },
      }),
    );
    expect(screen.queryByText('引き出せるようになる相手')).toBeNull();
    expect(screen.getByText('お金を動かす署名かもしれません。何に使われるか、いくら動くかは分かりません。よく知らないサイトなら、ことわってください。')).toBeTruthy();
    expect(timesShown(OTHER)).toBe(1);
  });

  it("DAI's form of a Permit is called that", async () => {
    await details(
      JSON.stringify({
        types: { Permit: [...fields(['holder', 'spender'], 'address'), ...fields(['nonce', 'expiry'], 'uint256'), ...fields(['allowed'], 'bool')] },
        primaryType: 'Permit',
        domain: { name: 'T', version: '1', chainId: 1, verifyingContract: JPYC },
        message: { holder: ME, spender: ATTACKER, nonce: '0', expiry: '0', allowed: true },
      }),
    );
    expect(screen.getByText('Permit（DAI の形）')).toBeTruthy();
    expect(screen.queryByText('Permit (EIP-2612)')).toBeNull();
  });
});
