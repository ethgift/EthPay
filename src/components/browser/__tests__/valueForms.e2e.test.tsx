/**
 * A4-H1 through the browser screen (src/app/web.tsx), from the page's message to the signed bytes: the coin a site asks
 * to send is one number for the sheet, the AI check's copy, the fee, the signature, the kept call and the 24-hour
 * amount, or the request is told -32602 and nothing comes up. Before, a WETH transferFrom of everything with the JSON
 * number -1 for its value was an ordinary yellow 「このサイトの操作を実行しますか？」, and the bytes signed carried 0 and
 * moved it all; the number 1000000000000000000 said 「1 ETH を送りますか？」 and signed 0. The forms are tried one by one
 * in core/provider/__tests__/router.valueForms.test.ts.
 * The fee, the queue and the signature are the app's own. Stubbed: the WebView, the vault and the PIN sheet, the
 * stores, and the node, which turns away a quantity that is not plain hex, and coin sent to WETH's transferFrom. The
 * key is made at run time and kept nowhere.
 */
import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, erc20Abi, getAddress, keccak256, parseTransaction, recoverTransactionAddress, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

const mockKey = { key: generatePrivateKey() };
const ME = privateKeyToAccount(mockKey.key).address;
// A well-known token and a made-up address, no real funds.
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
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
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://evil.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [] as { id: string; name: string; address: string; icon: string; color: string }[], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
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

// The node: what it was asked, and the signed bytes it was given.
const mockNode: { asked: { method: string; params: unknown[] }[]; raw: Hex[] } = { asked: [], raw: [] };
function mockAnswer({ method, params = [] }: { method: string; params?: unknown[] }): unknown {
  mockNode.asked.push({ method, params });
  switch (method) {
    case 'eth_chainId':
      return '0x1';
    case 'eth_blockNumber':
      return '0x10';
    case 'eth_feeHistory':
      return { oldestBlock: '0x1', baseFeePerGas: Array(11).fill('0x3b9aca00'), gasUsedRatio: Array(10).fill(0.5), reward: Array(10).fill(['0x5f5e100']) };
    case 'eth_maxPriorityFeePerGas':
      return '0x5f5e100';
    case 'eth_estimateGas': {
      const { value, data } = params[0] as { value?: string; data?: string };
      if (value !== undefined && !/^0x(0|[1-9a-f][0-9a-f]*)$/.test(value)) throw Object.assign(new Error('invalid argument 0: hex string'), { code: -32602 });
      if (data && BigInt(value ?? '0x0') > 0n) throw Object.assign(new Error('execution reverted'), { code: 3 });
      return data ? '0xc350' : '0x5208';
    }
    case 'eth_getTransactionCount':
      return '0x5';
    case 'eth_sendRawTransaction':
      mockNode.raw.push((params as Hex[])[0]);
      return keccak256((params as Hex[])[0]);
    case 'eth_getTransactionReceipt':
      // In a block at once, so that nothing waits for it once a test is over.
      return {
        transactionHash: params[0], transactionIndex: '0x0', blockHash: `0x${'33'.repeat(32)}`, blockNumber: '0x10', from: ME, to: ATTACKER, contractAddress: null,
        cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', logs: [], logsBloom: `0x${'00'.repeat(256)}`, status: '0x1', type: '0x2',
      };
    default:
      throw Object.assign(new Error(`Not here: ${method}`), { code: -32601 });
  }
}
const mockHistory: { rows: { tokenId: string; to: string; amount: string }[] } = { rows: [] };
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const { createPublicClient, custom } = jest.requireActual('viem');
  const client = createPublicClient({ chain: NETWORKS.ethereum.chain, transport: custom({ request: async (a: { method: string; params?: unknown[] }) => mockAnswer(a) }, { retryCount: 0 }) });
  return {
    getClient: () => client,
    getPageClient: () => client,
    getHistoryStore: () => ({ get: () => mockHistory.rows, update: (fn: (l: unknown[]) => typeof mockHistory.rows) => (mockHistory.rows = fn(mockHistory.rows)), subscribe: () => () => {} }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/opinions', () => ({ opinions: () => [], publicOpinions: () => [] }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
    { id: 'ethereum:WETH', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', decimals: 18 },
  ],
}));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return {
    macOf: (l: string, v: unknown) => valueMac(key, l, v),
    macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m),
    getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
    getSiteAuthStore: () => ({ get: () => 'large' }),
    getLimitsStore: () => ({ get: () => ({}) }),
  };
});
// The real sheet, with what web.tsx hands it kept.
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
import { ARM_MS, type SheetRequest } from '@/components/browser/RequestSheet';
// eslint-disable-next-line import/first
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';
// eslint-disable-next-line import/first
import { getActivityStore, resetTxActivity, setTxSigner } from '@/wallet/txActivity';

// Each test draws the whole browser screen, and asks or signs for real: slow when many suites run at once.
jest.setTimeout(30_000);
testClock();
const SITE = 'https://evil.example';
const E18 = 10n ** 18n;
/** Everything the owner has, to someone else: WETH asks no allowance of the holder's own transferFrom. */
const TAKE_WETH = encodeFunctionData({ abi: erc20Abi, functionName: 'transferFrom', args: [ME, ATTACKER, 5n * E18] });

/** Lets the fee, the queue and the signature run their course. */
const settle = async () => {
  for (let i = 0; i < 12; i++) await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 5)));
};
async function open() {
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  mockNode.asked.length = 0;
}
let nextId = 1;
/** The page asks for a transaction, its `value` written as the JSON text given (null: none at all). */
async function ask(value: string | null, to: string, data?: string) {
  const id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
  const tx = `{"from":"${ME}","to":"${to}"${data ? `,"data":"${data}"` : ''}${value === null ? '' : `,"value":${value}`}}`;
  const message = `{"type":"request","id":"${id}","method":"eth_sendTransaction","params":[${tx}]}`;
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: message, url: `${SITE}/` } }));
  await settle();
  return id;
}
/** The error's code the page was told for request `id`, or null. */
function refusedWith(id: string): number | null {
  for (const c of mockWeb.injected) {
    const no = c.match(new RegExp(`__ethpay\\.reject\\(${JSON.stringify(id)}, (-?\\d+),`));
    if (no) return Number(no[1]);
  }
  return null;
}
/** What the sheet was given: its reading of the transaction, and the copy of the request for the AI check. */
const onSheet = () => (mockSheet.props as { request: Extract<SheetRequest, { kind: 'sign' }> }).request;
/** The coin every estimate was asked for. */
const estimated = () => mockNode.asked.filter((a) => a.method === 'eth_estimateGas').map((a) => BigInt((a.params[0] as { value?: Hex }).value ?? '0x0'));
/** The one transaction that went out, read from its signed bytes, with who signed it. */
async function wentOut() {
  expect(mockNode.raw).toHaveLength(1);
  const { to, value = 0n, data } = parseTransaction(mockNode.raw[0]);
  return { to: getAddress(to!), value, data, by: await recoverTransactionAddress({ serializedTransaction: mockNode.raw[0] as never }) };
}

beforeEach(() => {
  mockAccounts.accounts = [{ id: 'a1', name: 'メイン', address: ME, icon: 'person', color: 'blue' }];
  mockSheet.props = null;
  mockNode.asked.length = 0;
  mockNode.raw.length = 0;
  mockHistory.rows = [];
  mockAuthorize.mockClear();
  mockToast.mockClear();
  resetTxActivity();
  getActivityStore().update(() => []);
  setTxSigner({ withSigningKey: (_id: string, fn: (key: Hex) => Promise<unknown>) => fn(mockKey.key), accountIdOf: () => 'a1' } as never);
  getSitesStore().update(() => connectSite([], SITE, ME, Date.now()));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A4-H1: an amount below 0, or none that can be read, never reaches a sheet', () => {
  it.each([
    ['a transferFrom of all the WETH', WETH, TAKE_WETH],
    ['a plain send', ATTACKER, undefined],
  ])('%s: -1, "-1", 1.5, true, 1e18 as a number, "1e3" and " 1 " are told -32602: no sheet, no fee asked, nothing signed', async (_name, to, data) => {
    await open();
    for (const value of ['-1', '-1000000', '"-1"', '1.5', 'true', '1e18', '1000000000000000000', '"1e3"', '" 1 "', '{}', '["0x0"]']) {
      expect([value, refusedWith(await ask(value, to, data))]).toEqual([value, -32602]);
    }
    expect(screen.queryByText(/ますか？/)).toBeNull();
    expect(screen.queryByLabelText(/スワイプで/)).toBeNull();
    expect(mockNode.asked).toEqual([]);
    expect(mockNode.raw).toEqual([]);
    expect(getActivityStore().get()).toEqual([]);
    expect(mockHistory.rows).toEqual([]);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe('A4-H1: an amount of 0 or more is one number from the sheet to the signed bytes', () => {
  it.each([
    ['none', null, 0n, '0 ETH を送りますか？'],
    ['null', 'null', 0n, '0 ETH を送りますか？'],
    ["''", '""', 0n, '0 ETH を送りますか？'],
    ["'0x'", '"0x"', 0n, '0 ETH を送りますか？'],
    ['the number 0', '0', 0n, '0 ETH を送りますか？'],
    ["'0x0'", '"0x0"', 0n, '0 ETH を送りますか？'],
    // Before: 「< 0.000001 ETH」 on the sheet, and 0 signed.
    ['the number 1', '1', 1n, '< 0.000001 ETH を送りますか？'],
    ['the number 1000000000000000 (0.001 ETH)', '1000000000000000', 10n ** 15n, '0.001 ETH を送りますか？'],
    ["'0x38d7ea4c68000' (0.001 ETH), as sites write it", '"0x38d7ea4c68000"', 10n ** 15n, '0.001 ETH を送りますか？'],
    ["'1000000000000000000' (1 ETH)", '"1000000000000000000"', E18, '1 ETH を送りますか？'],
  ])('a plain send, value %s', async (_name, value, wei, title) => {
    await open();
    const id = await ask(value, ATTACKER);
    expect(screen.getByText(title)).toBeTruthy();
    expect(onSheet().decoded).toEqual({ kind: 'send-native', to: ATTACKER, value: wei });
    expect(onSheet().raw!.tx).toEqual({ to: ATTACKER, value: wei, data: undefined });
    expect(new Set(estimated())).toEqual(new Set([wei]));
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    await settle();
    expect(await wentOut()).toEqual({ to: ATTACKER, value: wei, data: undefined, by: ME });
    expect(refusedWith(id)).toBeNull();
    // The call kept in the list of transactions, and what counts toward the 24-hour amount (nothing, for nothing).
    expect(getActivityStore().get().map((x) => x.call?.value)).toEqual([wei.toString()]);
    expect(mockHistory.rows.map((x) => [x.tokenId, x.to, x.amount])).toEqual(wei ? [['ethereum:ETH', ATTACKER, wei.toString()]] : []);
  });

  it.each([
    ['none', null],
    ['null', 'null'],
    ["''", '""'],
    ["'0x'", '"0x"'],
    ['the number 0', '0'],
    ["'0x0'", '"0x0"'],
  ])('a transferFrom of all the WETH, value %s: the red sheet with what leaves, and that is what is signed', async (_name, value) => {
    await open();
    await ask(value, WETH, TAKE_WETH);
    expect(screen.getByText('5 WETH を送りますか？')).toBeTruthy();
    expect(screen.getByText(/サイトが、あなたのトークンを直接送ろうとしています/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで実行する')).toBeNull();
    expect(onSheet().raw!.tx).toEqual({ to: WETH, value: 0n, data: TAKE_WETH });
    expect(new Set(estimated())).toEqual(new Set([0n]));
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    await settle();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(await wentOut()).toEqual({ to: WETH, value: 0n, data: TAKE_WETH, by: ME });
    expect(mockHistory.rows.map((x) => [x.tokenId, x.to, x.amount])).toEqual([['ethereum:WETH', ATTACKER, (5n * E18).toString()]]);
  });

  it('a transferFrom of all the WETH with the number 1: red, its coin in the fee asked for too, so it cannot go as another transaction', async () => {
    await open();
    await ask('1', WETH, TAKE_WETH);
    // Before, the fee was asked for 0 and came: the swipe signed a transferFrom without the coin the sheet spoke of.
    expect(onSheet().decoded).toMatchObject({ kind: 'contract-call', value: 1n, tokenShaped: true });
    expect(new Set(estimated())).toEqual(new Set([1n]));
    // WETH takes no coin there: no fee, and nothing to swipe.
    expect(onSheet().fee).toBeNull();
    expect(mockNode.raw).toEqual([]);
  });
});
