/**
 * ⑥ of the 2026-12-14 emulator check: changing the language with a site open added one more tab each time. Android
 * makes the app's screens again with the language; the tabs stay in memory, and the page screen, made again with the
 * same params, opened its address in a new tab once more. An opening is now marked (webParams) and done once.
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { browserTabs, webParams } from '@/wallet/browserTabs';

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
let mockParams: { url?: string; open?: string } = {};
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => mockParams,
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
import { WebScreen } from '@/app/web';

/** The page screen drawn with `params`, as on opening it or as Android makes it again; then taken down. */
async function drawn(params: typeof mockParams) {
  mockParams = params;
  const r = await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  await r.unmount();
}
const open = () => browserTabs.get().tabs.length;

beforeEach(() => browserTabs.clear());

describe('a site opened once', () => {
  it('stays one tab when the screen is made again with the same params (the language changed, twice)', async () => {
    const params = webParams('https://example.com/');
    await drawn(params);
    expect(open()).toBe(1);
    await drawn(params);
    await drawn(params);
    expect(open()).toBe(1);
    expect(browserTabs.get().tabs.find((x) => x.id === browserTabs.get().current)?.url).toBe('https://example.com/');
  });

  it('opened again from the browser’s home is a tab of its own, as before', async () => {
    await drawn(webParams('https://example.com/'));
    await drawn(webParams('https://example.com/'));
    expect(open()).toBe(2);
  });
});
