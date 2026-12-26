/**
 * A2-M10 through the browser screen (src/app/web.tsx: onMessage, the RequestSheet, approve()): personal_sign hex with
 * one byte that is not UTF-8 gets the red 中身の分からない sheet and the PIN under the shipped setting, and text sent
 * as UTF-8 hex gets the same yellow sheet as before. Only the WebView, the vault and the PIN sheet are stubbed; the
 * key is made at run time and kept nowhere.
 * From docs/security/poc/2026-12-11/tests/G00-04-code (part 2) and G00-04-impact.
 */
import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { bytesToHex, concat, hashMessage, recoverAddress, stringToHex, type Hex } from 'viem';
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
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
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
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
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

testClock();
const SITE = 'https://evil.example';
const PAGE = 'https://evil.example/';
// The PoC's stand-in for a 32-byte digest whose bytes are printable: its first 31 bytes, and one byte UTF-8 never uses.
const BROKEN = concat([stringToHex('q8#J,7tW!x2@Lm^4Rz&9Kd%3Vb*6Hn$'), bytesToHex(new Uint8Array([0xff]))]);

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
function answerOf(id: string): unknown {
  const q = JSON.stringify(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const c of mockWeb.injected) {
    const ok = c.match(new RegExp(`__ethpay\\.resolve\\(${q}, (.*)\\); true;$`));
    if (ok) return JSON.parse(ok[1]);
  }
  return null;
}

beforeEach(() => {
  const me = signerAddress();
  mockAccounts.accounts = [{ id: 'a1', name: 'メイン', address: me, icon: 'person', color: 'blue' }];
  mockAuthorize.mockClear();
  getSitesStore().update(() => connectSite([], SITE, me as `0x${string}`, Date.now()));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
});

describe('A2-M10: a broken byte in personal_sign hex is not shown as text', () => {
  it('31 printable bytes and 0xff: the red sheet, the PIN under "large", and the 32 bytes signed as they are', async () => {
    const me = signerAddress();
    await open();
    const id = await ask('personal_sign', [BROKEN, me]);
    expect(await screen.findByText('何に使われるか、いくら動くかは分かりません。お金を抜き取られることがあります。')).toBeTruthy();
    expect(screen.queryByText(/この文に署名します/)).toBeNull();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize.mock.calls[0][2]).toEqual({ high: true });
    expect(await recoverAddress({ hash: hashMessage({ raw: BROKEN }), signature: answerOf(id) as Hex })).toBe(me);
  });

  it('text sent as UTF-8 hex: the same yellow sheet with the text, no PIN under "large"', async () => {
    const me = signerAddress();
    const hex = stringToHex('こんにちは、EthPay です');
    await open();
    const id = await ask('personal_sign', [hex, me]);
    expect(await screen.findByText('この文に署名します。心当たりがなければやめてください。')).toBeTruthy();
    expect(screen.getByText('こんにちは、EthPay です')).toBeTruthy();
    await swipeToConfirm('スワイプで署名する', { armMs: ARM_MS });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(await recoverAddress({ hash: hashMessage({ raw: hex }), signature: answerOf(id) as Hex })).toBe(me);
  });
});
