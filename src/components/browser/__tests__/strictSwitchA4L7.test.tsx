/**
 * Another account picked in the browser's wallet sheet while an accessibility service the app does not know is on
 * (audit A4-L7). A connection to a site is asked for each time then (R2-H1), but the pick gave a connected site another
 * of the owner's addresses with nothing asked. The switch still asks for nothing (owner, 2026-12-23): the site is let
 * go instead. The browser's screen and the wallet sheet are the real ones; the WebView is a stub.
 *
 * And the pick itself: an address not checked yet since the unlock is not handed over (audit A4-I105), and what is
 * picked is compared with the site's address, not with the app's (audit A4-I106).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SAVINGS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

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
let mockUrl = 'https://example.com/';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true, replace: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockState = {
  value: {
    wallets: [{ id: 'w', kind: 'mnemonic', backup: 'paper', createdAt: 1, origin: 'created' }],
    accounts: [
      { id: 'a1', walletId: 'w', index: 0, name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' },
      { id: 'a2', walletId: 'w', index: 1, name: '貯金', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', icon: 'star', color: 'green' },
    ],
    activeId: 'a1',
  },
  listeners: new Set<() => void>(),
};
const mockSetActive = jest.fn((id: string) => {
  mockState.value = { ...mockState.value, activeId: id };
  mockState.listeners.forEach((l) => l());
});
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => {
    const { useSyncExternalStore } = jest.requireActual('react');
    const accounts = useSyncExternalStore(
      (l: () => void) => {
        mockState.listeners.add(l);
        return () => mockState.listeners.delete(l);
      },
      () => mockState.value,
    );
    return { accounts, withSigningKey: jest.fn(), setActiveAccount: (id: string) => mockSetActive(id) };
  },
}));
const mockAuthorize = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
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
    getClient: () => ({ request: async () => '0x' }),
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

/* eslint-disable import/first */
import { WebScreen } from '@/app/web';
import { connectSite } from '@/core/provider/sites';
import { a11yGuard } from '@/wallet/a11yGuard';
import { addressCheck } from '@/wallet/addressCheck';
import { getSitesStore } from '@/wallet/browserState';
import { tellLocked } from '@/wallet/lockSignal';
import { resetSiteAsks } from '@/wallet/siteAsks';
/* eslint-enable import/first */

const PAGE = 'https://example.com/';
const SITE = 'https://example.com';
const { later } = testClock();
async function open() {
  mockUrl = PAGE;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockToast.mockClear();
  mockAuthorize.mockClear();
  mockSetActive.mockClear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}
const press = async (el: ReturnType<typeof screen.getByText>) => {
  later();
  await act(async () => fireEvent.press(el));
  await act(async () => {});
};
const bound = () => getSitesStore().get().map((s) => `${s.origin} -> ${s.address}`);
/** The addresses the page was told since it opened. */
const pushed = () => mockWeb.injected.filter((c) => c.includes('setState')).flatMap((c) => c.match(/0x[0-9a-fA-F]{40}/g) ?? []);
const openAccounts = async () => {
  await press(screen.getByLabelText(/^ウォレット。/));
  await press(screen.getByLabelText('アカウントを切り替える'));
};

let strict: jest.SpyInstance;
beforeEach(async () => {
  mockState.value = { ...mockState.value, activeId: 'a1' };
  await act(async () => void getSitesStore().update(() => []));
  resetSiteAsks();
  addressCheck.reset();
  addressCheck.mark(['a1', 'a2'], []);
  strict = jest.spyOn(a11yGuard, 'strict').mockReturnValue(false);
});
afterEach(() => strict.mockRestore());

const pick = async (strictly: boolean) => {
  strict.mockReturnValue(strictly);
  getSitesStore().update((l) => connectSite(l, SITE, ACCOUNT, Date.now()));
  await open();
  mockWeb.injected.length = 0;
  await openAccounts();
  await press(screen.getByLabelText(/^貯金\s/));
  expect(mockAuthorize).not.toHaveBeenCalled();
  expect(mockSetActive).toHaveBeenCalledWith('a2');
};

it('strict guard: the account changes, and the site is let go rather than told the other address', async () => {
  await pick(true);
  expect(bound()).toEqual([]);
  expect(pushed()).not.toContain(SAVINGS);
  expect(mockToast).toHaveBeenCalledWith('接続を外しました');
});

it('strict guard: つなぐ gives it the address in use now, after the confirmation', async () => {
  await pick(true);
  const connect = async () => {
    await press(screen.getByLabelText(/^ウォレット。/));
    await press(screen.getByLabelText(/^example\.com とつないでいません/));
    await press(screen.getByText('つなぐ'));
  };
  mockAuthorize.mockResolvedValueOnce(false);
  await connect();
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(bound()).toEqual([]);
  await connect();
  expect(mockAuthorize).toHaveBeenCalledTimes(2);
  expect(bound()).toEqual([`${SITE} -> ${SAVINGS}`]);
});

it('otherwise the site follows the account in use, as before', async () => {
  await pick(false);
  expect(bound()).toEqual([`${SITE} -> ${SAVINGS}`]);
  expect(pushed()).toContain(SAVINGS);
});

describe('right after an unlock, while the addresses are still being checked (audit A4-I105)', () => {
  const pickUnchecked = async () => {
    addressCheck.reset();
    addressCheck.mark(['a1'], []);
    await pick(false);
    expect(bound()).toEqual([`${SITE} -> ${ACCOUNT}`]);
    expect(pushed()).not.toContain(SAVINGS);
  };

  it('the site is told the address picked once the vault gave it', async () => {
    await pickUnchecked();
    await act(async () => addressCheck.mark(['a2'], []));
    expect(bound()).toEqual([`${SITE} -> ${SAVINGS}`]);
    expect(pushed()).toContain(SAVINGS);
  });

  it('an address the vault does not give is never told to it, and the owner hears so', async () => {
    await pickUnchecked();
    await act(async () => addressCheck.mark([], ['a2']));
    expect(bound()).toEqual([`${SITE} -> ${ACCOUNT}`]);
    expect(pushed()).not.toContain(SAVINGS);
    expect(mockToast).toHaveBeenCalledWith('アドレスを確かめられませんでした');
  });

  it('let go, or locked, while it waited: nothing is connected again', async () => {
    await pickUnchecked();
    await act(async () => void getSitesStore().update(() => []));
    await act(async () => addressCheck.mark(['a2'], []));
    expect(bound()).toEqual([]);

    await screen.unmount();
    mockState.value = { ...mockState.value, activeId: 'a1' };
    await pickUnchecked();
    await act(async () => tellLocked());
    await act(async () => addressCheck.mark(['a2'], []));
    expect(bound()).toEqual([`${SITE} -> ${ACCOUNT}`]);
  });

  it('the account in use pressed again while it waited: the last one pressed is the one kept (J02)', async () => {
    await pickUnchecked();
    await openAccounts();
    await press(screen.getByLabelText(/^メイン。使用中/));
    expect(mockState.value.activeId).toBe('a1');
    await act(async () => addressCheck.mark(['a2'], []));
    expect(bound()).toEqual([`${SITE} -> ${ACCOUNT}`]);
    expect(pushed()).not.toContain(SAVINGS);
  });

  it('another account picked while つなぐ waited: the one before is not connected (J02)', async () => {
    addressCheck.reset();
    addressCheck.mark(['a2'], []);
    await open();
    await press(screen.getByLabelText(/^ウォレット。/));
    await press(screen.getByLabelText(/^example\.com とつないでいません/));
    await press(screen.getByText('つなぐ'));
    await press(screen.getByLabelText('アカウントを切り替える'));
    await press(screen.getByLabelText(/^貯金\s/));
    await act(async () => addressCheck.mark(['a1'], []));
    expect(bound()).toEqual([]);
    expect(mockToast).not.toHaveBeenCalled();
  });
});

it("picking the address the app already uses gives it to a site that was on another one (audit A4-I106)", async () => {
  getSitesStore().update((l) => connectSite(l, SITE, SAVINGS, Date.now()));
  await open();
  mockWeb.injected.length = 0;
  await openAccounts();
  await press(screen.getByLabelText(/^メイン\s/));
  expect(mockSetActive).not.toHaveBeenCalled();
  expect(bound()).toEqual([`${SITE} -> ${ACCOUNT}`]);
  expect(pushed()).toContain(ACCOUNT);
});
