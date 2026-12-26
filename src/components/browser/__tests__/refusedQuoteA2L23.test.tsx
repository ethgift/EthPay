/**
 * A site's transaction request that is told no without a sheet (the site blocked or paused, its line full) is not
 * estimated: the estimate asks the wallet's own client, the owner's endpoint first (D81), and a failed one shows a
 * toast. The wallet's browser screen (src/app/web.tsx) with the mocks of src/test/browserAsks.test.tsx, and
 * guardedQuote counted. Audit A2-L23 (docs/security/AUDIT_2026-12-11.md, PoC F03-05-code/refusedQuote.test.tsx).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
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
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const MAIN_ACCOUNT = { id: 'a1', name: 'メイン', address: ACCOUNT, icon: 'person', color: 'blue' };
const mockAccounts = { wallets: [], accounts: [MAIN_ACCOUNT], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async (..._a: unknown[]) => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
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
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [] }));
// The sheet asks the public RPCs about a token it does not know (audit A2-L33, A4-L69): none is asked from here.
jest.mock('@/wallet/tokenInfoCheck', () => ({
  ...jest.requireActual('@/wallet/tokenInfoCheck'),
  publicAgree: () => async () => true,
  saysNft: async () => false,
}));
// Every fee estimate is counted. It fails (the call would be turned back) unless a test says otherwise.
const mockQuote = jest.fn((..._a: unknown[]): Promise<unknown> => Promise.reject(new Error('execution reverted')));
jest.mock('@/wallet/feeQuote', () => ({
  ...jest.requireActual('@/wallet/feeQuote'),
  guardedQuote: (...a: unknown[]) => mockQuote(...a),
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
import { resetSiteAsks, siteBlocked } from '@/wallet/siteAsks';

const SITE = 'https://example.com';
const PAGE = 'https://example.com/';
async function open(url = PAGE) {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockToast.mockClear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
// The sheet's buttons take a tap only a moment after it is shown (audit L25).
const { later } = testClock();
const tap = async (label: string) => {
  later();
  await act(async () => fireEvent.press(screen.getByText(label)));
};
let nextId = 1;
const freshId = () => `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
/** The page asks; `id` as the injected provider writes it. */
async function ask(method: string, params: unknown[]) {
  const id = freshId();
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
const codeOf = (a: ReturnType<typeof told>) => (a !== null && 'code' in a ? a.code : null);
// A call the chain would turn back: its estimate fails.
const sendTx = () => ask('eth_sendTransaction', [{ from: ACCOUNT, to: '0x1111111111111111111111111111111111111111', value: '0x0', data: '0xdeadbeef' }]);
/** That it would fail stands in the fee's row of the sheet that is up (audit A4-J197), never in a toast. */
const failSaid = () => mockToast.mock.calls.filter(([t]) => t === 'この操作は失敗しそうです').length * 100 + screen.queryAllByText('この操作は失敗しそうです').length;
/** Three noes within a minute: the site's questions stop for a while (audit M17). */
async function threeNoes() {
  for (let i = 0; i < 3; i++) {
    await ask('personal_sign', ['0x61', ACCOUNT]);
    await tap('ことわる');
  }
}

beforeEach(() => {
  mockQuote.mockReset();
  mockQuote.mockImplementation(() => Promise.reject(new Error('execution reverted')));
  getSitesStore().update(() => connectSite([], SITE, ACCOUNT, Date.now()));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A2-L23: a transaction request told no without a sheet is not estimated', () => {
  it('a blocked site: 100 transaction requests are told 4001, with no estimate and no toast', async () => {
    await open();
    await threeNoes();
    await tap('このサイトをブロック');
    expect(siteBlocked(SITE)).toBe(true);
    mockQuote.mockClear();
    mockToast.mockClear();
    const ids: string[] = [];
    for (let i = 0; i < 100; i++) ids.push(await sendTx());
    await act(async () => {});
    expect(ids.map((id) => codeOf(told(id)))).toEqual(ids.map(() => 4001));
    expect(screen.queryByText(/スワイプで/)).toBeNull();
    expect(mockQuote).not.toHaveBeenCalled();
    expect(failSaid()).toBe(0);
  });

  it('a paused site: its transaction request is told 4001, with no estimate and no toast', async () => {
    await open();
    await threeNoes();
    expect(screen.getByText('example.com からの依頼を 1 分止めます')).toBeTruthy();
    mockQuote.mockClear();
    mockToast.mockClear();
    const id = await sendTx();
    await act(async () => {});
    expect(told(id)).toEqual({ code: 4001 });
    expect(mockQuote).not.toHaveBeenCalled();
    expect(failSaid()).toBe(0);
  });

  it('500 transaction requests at once: 3 wait and are estimated, the other 497 are told -32005 and are not', async () => {
    await open();
    const ids: string[] = [];
    for (let i = 0; i < 500; i++) ids.push(await sendTx());
    await act(async () => {});
    const answers = ids.map(told);
    expect(answers.filter((a) => a === null)).toHaveLength(3);
    expect(answers.filter((a) => codeOf(a) === -32005)).toHaveLength(497);
    expect(mockQuote).toHaveBeenCalledTimes(3);
    // Only the three in line can say that their estimate failed, each on its own sheet (audits A4-J177, A4-J197).
    for (let i = 0; i < 3; i++) {
      expect(failSaid()).toBe(1);
      await tap('ことわる');
    }
    expect(failSaid()).toBe(0);
  });

  it('a request put in line is estimated as before: its fee goes on the sheet, a failed estimate still says so', async () => {
    mockQuote.mockImplementationOnce(async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n }));
    await open();
    await sendTx();
    await act(async () => {});
    expect(mockQuote).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/約 0\.0001/)).toBeTruthy();
    await tap('ことわる');
    await sendTx();
    await act(async () => {});
    expect(mockQuote).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/スワイプで/)).toBeTruthy();
    expect(failSaid()).toBe(1);
  });
});

describe('D168: a site’s plain send to a recipient past the gas ceiling', () => {
  it('is never given a fee: its row says why, and the sheet has no fee to sign with', async () => {
    const { RecipientGasTooHigh } = jest.requireActual('@/wallet/feeQuote') as typeof import('@/wallet/feeQuote');
    mockQuote.mockImplementationOnce(() => Promise.reject(new RecipientGasTooHigh(30_000_000n, 121_000n)));
    await open();
    await ask('eth_sendTransaction', [{ from: ACCOUNT, to: '0x1111111111111111111111111111111111111111', value: '0x1' }]);
    await act(async () => {});
    expect(mockQuote).toHaveBeenCalledTimes(1);
    expect(screen.getByText('この相手は受け取る時に多くの手数料を使うため、送れません。')).toBeTruthy();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
    expect(mockToast).not.toHaveBeenCalled();
    expect(failSaid()).toBe(0);
    expect(screen.queryByText(/約 0\./)).toBeNull();
  });

  it('so is a transfer of a token that needs more gas than a transfer may (audit A4-M10)', async () => {
    const { TokenGasTooHigh } = jest.requireActual('@/core/chain/feeGuard') as typeof import('@/core/chain/feeGuard');
    mockQuote.mockImplementationOnce(() => Promise.reject(new TokenGasTooHigh(900_000n)));
    await open();
    const data = `0xa9059cbb${'0'.repeat(24)}${'2'.repeat(40)}${'0'.repeat(63)}1`;
    await ask('eth_sendTransaction', [{ from: ACCOUNT, to: '0x1111111111111111111111111111111111111111', data }]);
    await act(async () => {});
    expect(mockQuote).toHaveBeenCalledTimes(1);
    expect(screen.getByText('このトークンは送る時に多くの手数料を使うため、送れません。')).toBeTruthy();
    expect(screen.queryByText('見積もれませんでした')).toBeNull();
    expect(mockToast).not.toHaveBeenCalled();
    expect(failSaid()).toBe(0);
    expect(screen.queryByText(/約 0\./)).toBeNull();
  });
});
