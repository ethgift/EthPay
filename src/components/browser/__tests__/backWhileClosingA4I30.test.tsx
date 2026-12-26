/**
 * A4-I30 (docs/security/AUDIT_2026-12-23.md): a request was swiped, its sheet was still on its way down (0.35 s) and its
 * PIN was being asked. The phone's Back, or the sheet pulled down, then counted as a no to "the current request", of
 * which there is none: the next request came up over the PIN, and went with no answer to its page once the first one
 * was done. With nothing on the sheet, a no now does nothing. The real browser screen, request sheet and bottom sheet;
 * only the WebView, the chain and the wallet are stubs.
 */
import { act, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { getAddress } from 'viem';

import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';

const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');

const mockWeb: { props: Record<string, unknown> | null } = { props: null };
const mockInjected: string[] = [];
const mockSources = { contacts: [], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (js: string) => void mockInjected.push(js), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://shop.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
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
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
// Every signature is confirmed with the PIN here, so that one stays open.
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'always' }),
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

let nextId = 1;
/** Asks for a signature, as the page's own script does; its number. */
const ask = (words: string) => {
  const id = `a1b2c3d4e5f6a7b8c9d0e1f2:${nextId++}`;
  (mockWeb.props!.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify({ type: 'request', id, method: 'personal_sign', params: [words, ME] }), url: 'https://shop.example/' } });
  return id;
};
const settle = () => act(async () => new Promise<void>((resolve) => setImmediate(resolve)));
const answered = (id: string) => mockInjected.some((js) => js.includes(id));

type Json = { props: Record<string, unknown>; children: (Json | string)[] | null };
const windows = (n: Json | string | (Json | string)[] | null): Json[] => {
  if (!n || typeof n === 'string') return [];
  if (Array.isArray(n)) return n.flatMap(windows);
  return [...(typeof n.props.onRequestClose === 'function' ? [n] : []), ...windows(n.children)];
};
/** The phone's Back: the window on top has it, the sheet's own until it has gone. */
const back = async () => {
  const [top] = windows(screen.toJSON() as never);
  expect(top).toBeTruthy();
  await act(async () => (top.props.onRequestClose as () => void)());
  await settle();
};

let answerPin: (ok: boolean) => void = () => {};
beforeEach(async () => {
  mockInjected.length = 0;
  mockAuthorize.mockClear();
  mockAuthorize.mockImplementationOnce(() => new Promise<boolean>((r) => (answerPin = r)));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  getSitesStore().update(() => connectSite([], 'https://shop.example', ME, Date.now()));
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
});

const FIRST = 'ひとつ目の依頼です。';
const SECOND = 'ふたつ目の依頼です。';

it('Back while the swiped sheet goes down: the next request waits for the first one’s PIN, and then comes up', async () => {
  let first = '';
  let second = '';
  await act(async () => {
    first = ask(FIRST);
    second = ask(SECOND);
  });
  await settle();
  await swipeToConfirm('スワイプで署名する', { armMs: ARM_MS });
  await settle();
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  await back();
  // The PIN has no answer yet: nothing comes up under it.
  expect(screen.queryByText(SECOND)).toBeNull();
  await act(async () => answerPin(true));
  await settle();
  expect(answered(first)).toBe(true);
  // The second one is up now, and still has its answer to come.
  expect(screen.getByText(SECOND)).toBeTruthy();
  expect(answered(second)).toBe(false);
});

it('a request that comes in after that Back, while the PIN is still asked, waits too', async () => {
  await act(async () => void ask(FIRST));
  await settle();
  await swipeToConfirm('スワイプで署名する', { armMs: ARM_MS });
  await settle();
  await back();
  let second = '';
  await act(async () => (second = ask(SECOND)) && undefined);
  await settle();
  expect(screen.queryByText(SECOND)).toBeNull();
  await act(async () => answerPin(true));
  await settle();
  expect(screen.getByText(SECOND)).toBeTruthy();
  expect(answered(second)).toBe(false);
});
