/**
 * The page screen behind the browser's first-use notice (src/app/web.tsx, the owner's decision of 2026-12-17): every
 * way in that does not pass the browser's home (a link read from a QR code, a link in the history, a token's site)
 * ends on this route, and its panel shows the bookmarks too. Until the notice has been agreed to once, it stands in
 * place of the browser: no page is loaded and no tab is opened behind it.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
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
const mockBack = jest.fn();
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: mockBack, push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
// A second address, from a key brought in (a public development key's address, Hardhat/Foundry).
const mockAccounts = {
  wallets: [{ id: 'wk', kind: 'privateKey', backup: 'imported', createdAt: 1 }],
  accounts: [
    { id: 'a1', name: 'メイン', address: ACCOUNT },
    { id: 'k1', walletId: 'wk', name: 'もらった鍵', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' },
  ],
  activeId: 'a1',
};
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
const mockSheet: { onSelect?: (id: string) => void } = {};
jest.mock('@/components/browser/WalletSheet', () => ({
  WalletSheet: (p: { onSelect: (id: string) => void }) => {
    mockSheet.onSelect = p.onSelect;
    return null;
  },
}));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes' }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { getClient: () => ({ request: async () => '0x' }), useNetwork: () => [NETWORKS.ethereum, () => {}] };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));


// eslint-disable-next-line import/first
import WebRoute from '@/app/web';
// eslint-disable-next-line import/first
import { NOTICE_TEXT } from '@/core/browser/homeNotice';
// eslint-disable-next-line import/first
import { agreeToBrowserNotice, getBrowserNoticeStore } from '@/wallet/browserNotice';
// eslint-disable-next-line import/first
import { getBrowserStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

async function route(url: string) {
  mockUrl = url;
  mockWeb.props = null;
  await renderWithTheme(<WebRoute /> as ReactNode as never);
  await act(async () => {});
}

beforeEach(() => {
  mockBack.mockClear();
  getBrowserNoticeStore().update(() => ({ agreed: 0, at: 0 }));
  for (const tab of browserTabs.get().tabs) browserTabs.close(tab.id);
});

describe('the page screen before the notice has been agreed to', () => {
  it('shows the notice in place of the browser: no page is loaded, no tab opened, nothing kept as seen', async () => {
    const recent = getBrowserStore().get().recent.length;
    await route('https://shop.example/pay?x=1');
    expect(screen.getByText(NOTICE_TEXT)).toBeTruthy();
    expect(screen.queryByTestId('webview')).toBeNull();
    expect(mockWeb.props).toBeNull();
    expect(browserTabs.get().tabs).toEqual([]);
    expect(getBrowserStore().get().recent).toHaveLength(recent);
    // The way out is the screen's own back button.
    await fireEvent.press(screen.getByLabelText('戻る'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('opens the address it was given once 「了解」 is ticked and the button pressed', async () => {
    await route('https://shop.example/pay?x=1');
    await fireEvent.press(screen.getByText('ブラウザを使う'));
    expect(mockWeb.props).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: '了解' }));
    await fireEvent.press(screen.getByText('ブラウザを使う'));
    await act(async () => {});
    expect(screen.queryByTestId('browser-notice')).toBeNull();
    expect(screen.getByTestId('webview')).toBeTruthy();
    expect(browserTabs.get().tabs.map((t) => t.url)).toEqual(['https://shop.example/pay?x=1']);
  });
});

describe('the page screen once the notice has been agreed to', () => {
  it('opens the page at once', async () => {
    agreeToBrowserNotice();
    await route('https://example.com/');
    expect(screen.queryByTestId('browser-notice')).toBeNull();
    expect(screen.getByTestId('webview')).toBeTruthy();
  });
});
