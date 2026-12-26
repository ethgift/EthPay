/**
 * A2-L18, round 3, through the browser screen (src/app/web.tsx: onMessage → router → RequestSheet). A transaction
 * value, or a Permit's deadline, written longer than a uint256 is told -32602 by route(), the first thing that looks at
 * a request's params: nothing reads it as a number, no sheet comes up, no fee is asked. Before, a value a million
 * digits long was read with BigInt three times (route(), decodeTransaction and quantity in web.tsx) before a blocked
 * site was told 4001, and a site that may ask had it on a sheet. Honest values come up as before. Only the WebView,
 * the fee, the queue and the stores are stubbed.
 */
import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

// A public development address (Hardhat/Foundry) and made-up ones, no real funds.
const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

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
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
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
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
// The fee: only recorded, never answered.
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
    return { id: 'l18', waits: false, sent: new Promise(() => {}) };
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
import { connectSite } from '@/core/provider/sites';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { blockSite, resetSiteAsks } from '@/wallet/siteAsks';

const SITE = 'https://evil.example';
const PAGE = 'https://evil.example/';
const TO = '0x000000000000000000000000000000000000dEaD';
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const SPENDER = '0xbad0000000000000000000000000000000000bad';
const MILLION = '7'.repeat(1_000_000);
const PERMIT_WARNING = '相手は、この署名を使ってあなたの 1 JPYC を引き出すことができるようになります。よく知らないサイトなら、ことわってください。';
const permit = (deadline: unknown) =>
  JSON.stringify({
    domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    message: { owner: ACCOUNT, spender: SPENDER, value: '1000000000000000000', nonce: '0', deadline },
  });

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
/** Asks, and returns what BigInt was given that is longer than a uint256 (or a list), with the time it took. */
async function askWatched(method: string, params: unknown[]): Promise<{ id: string; long: unknown[]; took: number }> {
  const real = globalThis.BigInt;
  const long: unknown[] = [];
  globalThis.BigInt = new Proxy(real, {
    apply: (target, self, args: unknown[]) => {
      const v = args[0];
      if (Array.isArray(v) || (typeof v === 'string' && v.length > 78)) long.push(v);
      return Reflect.apply(target, self, args);
    },
  });
  try {
    const t0 = performance.now();
    const id = await ask(method, params);
    return { id, long, took: performance.now() - t0 };
  } finally {
    globalThis.BigInt = real;
  }
}

const decode = jest.requireActual('@/core/decode/decode');
let readTx: jest.SpyInstance;
let readTyped: jest.SpyInstance;

beforeEach(() => {
  mockQuotes.length = 0;
  mockSubmitted.length = 0;
  mockAuthorize.mockClear();
  mockToast.mockClear();
  getSitesStore().update(() => connectSite([], SITE, ACCOUNT, Date.now()));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  readTx = jest.spyOn(decode, 'decodeTransaction');
  readTyped = jest.spyOn(decode, 'decodeTypedData');
});
afterEach(() => {
  readTx.mockRestore();
  readTyped.mockRestore();
});

describe('A2-L18 round 3: a value longer than a uint256 is refused before it is read', () => {
  it('a blocked site: a value a million digits long is told -32602 at once, never read as a number', async () => {
    await open();
    await act(async () => blockSite(SITE));
    const { id, long, took } = await askWatched('eth_sendTransaction', [{ from: ACCOUNT, to: TO, value: MILLION }]);
    expect(told(id)).toEqual({ code: -32602 });
    expect(long).toEqual([]);
    expect(readTx).not.toHaveBeenCalled();
    expect(mockQuotes).toEqual([]);
    // Before, about 190 ms here: read with BigInt in route(), in decodeTransaction and in quantity, then told 4001.
    // The limit leaves room for a busy machine (it once took 42 ms under load); the value never read is checked above.
    expect(took).toBeLessThan(100);
  });

  it('a site that may ask: the same, and in a list too, with no sheet, no fee asked and no word on screen', async () => {
    await open();
    // 79 digits first: before, it came up on a sheet. A million digits did not come up within five minutes here: the
    // amount's thousands were grouped by a regex whose time grew with the square of the digits (formatAmount; linear
    // since round 4).
    for (const value of ['1'.repeat(79), MILLION, [MILLION]]) {
      const { id, long } = await askWatched('eth_sendTransaction', [{ from: ACCOUNT, to: TO, value }]);
      expect(told(id)).toEqual({ code: -32602 });
      expect(long).toEqual([]);
    }
    expect(readTx).not.toHaveBeenCalled();
    expect(screen.queryByText(/スワイプで/)).toBeNull();
    expect(mockQuotes).toEqual([]);
    expect(mockSubmitted).toEqual([]);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('an honest value comes up as before: 0.001 ETH on the sheet, its fee asked for that value', async () => {
    await open();
    const id = await ask('eth_sendTransaction', [{ from: ACCOUNT, to: TO, value: '0x38d7ea4c68000' }]);
    expect(await screen.findByText('0.001 ETH')).toBeTruthy();
    expect(told(id)).toBeNull();
    expect(readTx).toHaveBeenCalledTimes(1);
    expect(mockQuotes.map((q) => q.tx.value)).toEqual([10n ** 15n]);
  });

  it("a Permit whose deadline is a million digits long is told -32602, its typed data never read; an honest one is shown", async () => {
    await open();
    const { id, long } = await askWatched('eth_signTypedData_v4', [ACCOUNT, permit(MILLION)]);
    expect(told(id)).toEqual({ code: -32602 });
    expect(long).toEqual([]);
    expect(readTyped).not.toHaveBeenCalled();
    expect(screen.queryByText(PERMIT_WARNING)).toBeNull();
    const fine = await ask('eth_signTypedData_v4', [ACCOUNT, permit('1700000000')]);
    expect(await screen.findByText(PERMIT_WARNING)).toBeTruthy();
    expect(told(fine)).toBeNull();
    expect(readTyped).toHaveBeenCalledTimes(1);
  });
});
