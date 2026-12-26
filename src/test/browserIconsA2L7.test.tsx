/**
 * Audit A2-L7: the browser screen (src/app/web.tsx) looks for a page's icon as its tab's, so a page that keeps
 * opening new sites holds no more than a tab's few native reads (src/wallet/downloadImage.ts). Rendered with
 * react-native-webview replaced by a stub that records its props, so the page's message goes through the real onMessage.
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null } = { props: null };
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: () => {}, goBack: () => {}, reload: () => {} }));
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
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: ACCOUNT }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes' }));
const mockRefresh = jest.fn(async (..._a: unknown[]) => {});
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: (...a: unknown[]) => mockRefresh(...a), rememberSiteName: () => {} }));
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
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

describe("A2-L7: a page's icon is looked for as its tab's", () => {
  it("the page's own word about its icons asks for them with its tab as the source", async () => {
    mockUrl = 'https://shop.example/';
    await renderWithTheme(<WebScreen /> as ReactNode as never);
    await act(async () => {});
    const tab = browserTabs.get().current;
    expect(tab).toBeTruthy();
    const icons = [{ href: 'https://shop.example/icon-192.png', rel: 'icon', sizes: '192x192', type: 'image/png' }];
    await act(async () => {
      (mockWeb.props!.onMessage as (e: unknown) => void)({
        nativeEvent: { data: JSON.stringify({ type: 'meta', siteName: 'Shop', title: 'Shop', icons }), url: 'https://shop.example/' },
      });
      await Promise.resolve();
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // The time is left to refreshSiteIcon (now).
    expect(mockRefresh).toHaveBeenCalledWith('https://shop.example', icons, undefined, `tab:${tab}`);
  });
});
