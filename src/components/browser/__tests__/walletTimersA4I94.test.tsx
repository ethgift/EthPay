/**
 * A4-I94 (docs/security/AUDIT_2026-12-23.md): the wallet sheet's 「これから出る通知 {n}件」 counted the notifications
 * shown in the last three days too (they are kept that long for a tap on one, audit M14), so it still said 3 when none
 * was to come, and the settings said there were none. The real browser screen; the sheet and the bar are stubs that
 * keep what they are given.
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((_: unknown, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: () => {}, goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://chat.example/room' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' }], activeId: 'a1' };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
const mockSheet: { props: { visible: boolean; notify?: { timers: number } | null } | null } = { props: null };
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: (p: never) => ((mockSheet.props = p), null) }));
const mockBar: { props: { onWallet: () => void } | null } = { props: null };
jest.mock('@/components/browser/BrowserBar', () => ({ ...jest.requireActual('@/components/browser/BrowserBar'), BrowserBar: (p: never) => ((mockBar.props = p), null) }));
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
    getClient: () => ({ request: async () => '0x' }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [], update: () => {} }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { allowSite, getSiteTimersStore } from '@/wallet/siteNotifyState';

const CHAT = 'https://chat.example';
const HOUR = 3_600_000;
const timer = (id: string, origin: string, at: number) => ({ id, origin, tag: 'default', at, title: 'お知らせ', body: '', url: `${origin}/room`, v: 2 as const });

it.each([
  ['two shown lately and one to come', [-HOUR, -2 * HOUR, HOUR], 1],
  ['all of them shown', [-HOUR, -2 * HOUR, -3 * HOUR], 0],
  ['all of them to come', [HOUR, 2 * HOUR, 3 * HOUR], 3],
])('counts only what is still to come: %s', async (_what, times, count) => {
  const now = Date.now();
  allowSite(CHAT);
  getSiteTimersStore().update(() => [...times.map((t, i) => timer(`n${i}`, CHAT, now + t)), timer('other', 'https://shop.example', now + HOUR)]);
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => mockBar.props!.onWallet());
  expect(mockSheet.props!.visible).toBe(true);
  expect(mockSheet.props!.notify!.timers).toBe(count);
  // Those shown stay kept: a tap on one still opens its page (audit M14).
  expect(getSiteTimersStore().get()).toHaveLength(4);
});
