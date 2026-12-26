/**
 * A2-L31 through the browser screen (src/app/web.tsx: onMessage → router → RequestSheet). JPYC approve(attacker, max)
 * written with its first hex digit left off (odd length) is told -32602 at once: no sheet, no fee asked, nothing
 * signed. Before, it was a yellow 「このサイトの操作を実行しますか？」 (call 0x95ea7b30), its fee asked for the odd
 * string, and the bytes signed were the padded approve. Whole bytes, and '' as a plain send, go on as before; a
 * MetaTransaction with odd bytes keeps its red sheet, which now says its call cannot be read. Only the WebView, the
 * fee, the queue, the vault and the PIN sheet are stubbed; the key is made at run time and kept nowhere.
 * From docs/security/poc/2026-12-11/tests/F02-06-impact/oddHex.e2e.poc.test.tsx.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { encodeFunctionData, erc20Abi, getAddress, maxUint256, recoverTypedDataAddress, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { testClock } from '@/test/testClock';

const mockKey = { key: generatePrivateKey() };
const signerAddress = () => privateKeyToAccount(mockKey.key).address;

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
const mockWallet = {
  accounts: mockAccounts,
  withSigningKey: jest.fn(async (_id: string, fn: (key: Hex) => Promise<unknown>) => fn(mockKey.key)),
  setActiveAccount: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [], update: jest.fn() }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
// The fee: whatever the transaction, it is only recorded here (the PoC's stand-in). An endpoint that answered
// eth_estimateGas for odd hex was all that stood between the odd string and the swipe.
const mockQuotes: { tx: Record<string, unknown> }[] = [];
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: (_n: unknown, tx: Record<string, unknown>) => {
    mockQuotes.push({ tx });
    return new Promise(() => {});
  },
}));
const mockSubmitted: Record<string, unknown>[] = [];
jest.mock('@/wallet/txActivity', () => ({
  ...jest.requireActual('@/wallet/txActivity'),
  submitTx: (p: Record<string, unknown>) => {
    mockSubmitted.push(p);
    return { id: 'l31', waits: false, sent: new Promise(() => {}) };
  },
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
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { resetSiteAsks } from '@/wallet/siteAsks';

const { later } = testClock();
const SITE = 'https://evil.example';
const PAGE = 'https://evil.example/';
// A well-known token and a made-up address, no real funds.
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const REAL = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [ATTACKER, maxUint256] });
/** The same call with its first hex digit left off: 0x95ea7b30… (odd length). */
const ODD = `0x${REAL.slice(3)}` as Hex;
const META_TX = [
  { name: 'nonce', type: 'uint256' },
  { name: 'from', type: 'address' },
  { name: 'functionSignature', type: 'bytes' },
];
const metaDomain = { name: 'JPY Coin', version: '1', verifyingContract: JPYC, salt: `0x${'00'.repeat(31)}01` as Hex };

let nextId = 1;
async function open() {
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
}
async function ask(method: string, params: unknown[]) {
  const id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
  await act(async () => (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method, params }), url: PAGE } }));
  return id;
}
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
const tap = async (label: string) => {
  later();
  await act(async () => fireEvent.press(screen.getByText(label)));
};

beforeEach(() => {
  const me = signerAddress();
  mockAccounts.accounts = [{ id: 'a1', name: 'メイン', address: me, icon: 'person', color: 'blue' }];
  mockQuotes.length = 0;
  mockSubmitted.length = 0;
  mockAuthorize.mockClear();
  mockToast.mockClear();
  getSitesStore().update(() => connectSite([], SITE, me as `0x${string}`, Date.now()));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A2-L31: odd-length transaction data', () => {
  it('approve(attacker, max) one digit short is told -32602: no sheet, no fee asked, nothing signed, no word on screen', async () => {
    expect(ODD.length % 2).toBe(1);
    await open();
    const id = await ask('eth_sendTransaction', [{ from: signerAddress(), to: JPYC, data: ODD }]);
    expect(told(id)).toEqual({ code: -32602 });
    expect(screen.queryByText('このサイトの操作を実行しますか？')).toBeNull();
    expect(screen.queryByText(/スワイプで/)).toBeNull();
    expect(mockQuotes).toEqual([]);
    expect(mockSubmitted).toEqual([]);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('the same call in whole bytes is the red 「JPYC 全部」 sheet, its fee asked for those bytes, as before', async () => {
    await open();
    const id = await ask('eth_sendTransaction', [{ from: signerAddress(), to: JPYC, data: REAL }]);
    expect(await screen.findByText('JPYC 全部')).toBeTruthy();
    expect(told(id)).toBeNull();
    expect(mockQuotes.map((q) => q.tx.data)).toEqual([REAL]);
  });

  it("data '' (as web3.js v1 and viem pass it on) is still a plain send, its fee asked with no data", async () => {
    await open();
    const id = await ask('eth_sendTransaction', [{ from: signerAddress(), to: JPYC, value: '0x38d7ea4c68000', data: '' }]);
    expect(await screen.findByText('0.001 ETH')).toBeTruthy();
    expect(told(id)).toBeNull();
    expect(mockQuotes).toHaveLength(1);
    expect(mockQuotes[0].tx.data).toBeUndefined();
  });

  it('a MetaTransaction with odd bytes: still red and asked, its call shown as unreadable, its contract still named', async () => {
    const me = signerAddress();
    await open();
    const id = await ask('eth_signTypedData_v4', [me, JSON.stringify({ types: { MetaTransaction: META_TX }, domain: metaDomain, primaryType: 'MetaTransaction', message: { nonce: '0', from: me, functionSignature: ODD } })]);
    expect(await screen.findByText('署名すると、ほかの人があなたの名前で操作を実行できます。中身は読めません。')).toBeTruthy();
    expect(screen.queryByText(/0x95ea7b30/)).toBeNull();
    await tap('くわしく見る');
    expect(screen.getByText('実行される相手')).toBeTruthy();
    expect(screen.getByText(JPYC)).toBeTruthy();
    expect(screen.queryByText('読めません')).toBeNull();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize.mock.calls[0][2]).toEqual({ high: true });
    // Signing is unchanged: what is signed is the bytes with a 0 put in front, which is why the call is not read.
    const signature = (told(id) as { ok: Hex }).ok;
    const recovered = await recoverTypedDataAddress({ domain: metaDomain, types: { MetaTransaction: META_TX }, primaryType: 'MetaTransaction', message: { nonce: 0n, from: me, functionSignature: REAL }, signature });
    expect(recovered).toBe(me);
  });
});
