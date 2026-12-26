/**
 * A4-I4 (docs/security, the review of 2026-12-23): 「つなぐ」 of the wallet's sheet said 「つなぎました」 at once, before
 * Face ID / the PIN (asked under the strict guard, R2-H1) and the check of the address (L31) that may both stop it. The
 * real browser screen and the real wallet sheet.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { haptic } from '@/components/motion/haptics';
import { renderWithTheme } from '@/test/render';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((_props: Record<string, unknown>, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: () => {}, goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://shop.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
// A public development address (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(async () => '0xsig'), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
// Face ID / the PIN: answered when the test says.
const mockPin: { answer: ((yes: boolean) => void) | null } = { answer: null };
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => () => new Promise<boolean>((resolve) => (mockPin.answer = resolve)) }));
const mockGuard = { strict: false };
jest.mock('@/wallet/a11yGuard', () => {
  const real = jest.requireActual('@/wallet/a11yGuard');
  return { ...real, a11yGuard: { ...real.a11yGuard, strict: () => mockGuard.strict } };
});
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false,
  exactTimes: async () => 'yes',
  allowedByPhone: async () => true,
  phoneCanNotify: () => true,
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, useSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x' }),
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
    useTokens: () => [],
    useBalances: () => ({ balances: {} }),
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
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { getSitesStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

const DONE = 'つなぎました';
const says = () => mockToast.mock.calls.map(([t]) => t as string);
const connected = () => getSitesStore().get().map((s) => [s.origin, s.address]);
const HERE = [['https://shop.example', ME]];
const felt = jest.spyOn(haptic, 'success').mockImplementation(() => {});

beforeEach(() => {
  browserTabs.clear();
  getSitesStore().update(() => []);
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  mockGuard.strict = false;
  mockPin.answer = null;
  mockToast.mockClear();
  felt.mockClear();
});

/** 「つなぐ」 on the page of the site in the wallet's sheet. */
async function press() {
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  await fireEvent.press(screen.getByRole('button', { name: /^ウォレット/ }));
  await fireEvent.press(screen.getByLabelText('shop.example とつないでいません。変える'));
  await fireEvent.press(screen.getByText('つなぐ'));
}

describe('A4-I4: 「つなぎました」 is said once the site is connected, and only then', () => {
  it('nothing to ask and an address already checked: connected, said, and the sheet is back on its overview', async () => {
    const order: string[] = [];
    const stop = getSitesStore().subscribe(() => order.push('connected'));
    mockToast.mockImplementation((t: string) => void order.push(t));
    await press();
    stop();
    mockToast.mockReset();
    expect(order).toEqual(['connected', DONE]);
    expect(connected()).toEqual(HERE);
    expect(felt).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('shop.example とつないでいます。変える')).toBeTruthy();
  });

  it('the PIN of the strict guard: nothing while it is up, nothing when it is let go', async () => {
    mockGuard.strict = true;
    await press();
    expect(mockPin.answer).not.toBeNull();
    expect(says()).toEqual([]);
    await act(async () => mockPin.answer!(false));
    expect(says()).toEqual([]);
    expect(felt).not.toHaveBeenCalled();
    expect(connected()).toEqual([]);
  });

  it('… and said after the right one', async () => {
    mockGuard.strict = true;
    await press();
    await act(async () => mockPin.answer!(true));
    expect(says()).toEqual([DONE]);
    expect(connected()).toEqual(HERE);
  });

  it('an address that is not the one of its key: only that is said', async () => {
    addressCheck.reset();
    addressCheck.mark([], ['a1']);
    await press();
    expect(says()).toEqual(['アドレスを確かめられませんでした']);
    expect(felt).not.toHaveBeenCalled();
    expect(connected()).toEqual([]);
  });

  it('just unlocked, the address still being checked: said when it has been, not before', async () => {
    addressCheck.reset();
    await press();
    expect(says()).toEqual([]);
    expect(connected()).toEqual([]);
    await act(async () => addressCheck.mark(['a1'], []));
    expect(says()).toEqual([DONE]);
    expect(connected()).toEqual(HERE);
  });
});
