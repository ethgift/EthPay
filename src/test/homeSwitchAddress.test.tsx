/**
 * Home right after a switch of the address in use (owner, 2026-12-23: it is gone back to at once): the name, the red
 * 「バックアップ未完了」 and the balance are the new address's from the first frame. The amount does not count from the old
 * address's to the new one's, which would show the old balance under the new name.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { renderWithTheme } from '@/test/render';

// Public development addresses (Hardhat/Foundry), no real funds.
const account = (id: string, walletId: string, address: string, index: number | null) => ({ id, walletId, index, address, name: id, icon: 'user', color: 'blue' });
const mockState = {
  wallets: [
    { id: 'not-1', kind: 'mnemonic', backup: 'none', createdAt: 1, origin: 'created' },
    { id: 'saved', kind: 'mnemonic', backup: 'google', createdAt: 2, origin: 'created' },
    { id: 'not-2', kind: 'mnemonic', backup: 'none', createdAt: 3, origin: 'created' },
    { id: 'key', kind: 'privateKey', backup: 'imported', createdAt: 4, origin: 'key' },
  ],
  accounts: [
    account('a', 'not-1', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', 0),
    account('b', 'saved', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 0),
    account('c', 'not-2', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', 0),
    account('d', 'key', '0x90F79bf6EB2c4f870365E785982E1f101E93b906', null),
  ],
  activeId: 'a',
};
const mockListeners = new Set<() => void>();
const use = (id: string) =>
  act(async () => {
    mockCurrent = { ...mockState, activeId: id };
    mockListeners.forEach((l) => l());
  });
let mockCurrent = mockState;
const mockBalance: Record<string, bigint> = {
  '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266': 5n * 10n ** 18n,
  '0x70997970C51812dc3A010C7d01b50e0d17dc79C8': 2n * 10n ** 18n,
};
const mockStartBackup = jest.fn();
const mockPush = jest.fn();
jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => false }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const subscribe = (l: () => void) => {
    mockListeners.add(l);
    return () => mockListeners.delete(l);
  };
  return {
    useWallet: () => ({ accounts: useSyncExternalStore(subscribe, () => mockCurrent), startBackup: mockStartBackup }),
    getAccountsStore: () => ({ takeRenamed: () => null }),
  };
});
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const { nativeToken } = jest.requireActual('@/core/tokens/registry');
  const ETH = nativeToken('ethereum');
  const tokens = [ETH];
  const none: never[] = [];
  const history = { get: () => none, subscribe: () => () => {}, takeNotice: () => false };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    useBalances: (address: string) => ({ of: address, balances: { [ETH.id]: mockBalance[address] }, status: 'ok', refreshing: false, refresh: jest.fn() }),
    useGasPrice: () => null,
    useNetwork: () => [NETWORKS.ethereum],
    useTokens: () => tokens,
  };
});
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/wallet/majorState', () => ({
  useMajorBalances: () => ({ balances: null, status: 'ok', refresh: jest.fn() }),
  useMajorTokens: () => [],
}));
jest.mock('@/wallet/sponsoredWatch', () => ({ useWaitingPayments: () => [] }));
jest.mock('@/components/wallet/MajorTokens', () => ({ MAJOR_COLOR: 'blue', MajorListCard: () => null, MajorTokenList: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/InProgressCard', () => ({ InProgressCard: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));
jest.mock('@/components/motion/Carousel', () => ({
  ...jest.requireActual('@/components/motion/Carousel'),
  Carousel: ({ items, renderItem }: { items: unknown[]; renderItem: (x: unknown, i: number) => unknown }) => items.map(renderItem)[0],
}));

beforeEach(() => {
  mockCurrent = mockState;
  jest.clearAllMocks();
});

const amounts = () => screen.queryAllByText(/^\d[\d.,]*$/).map((x) => x.props.children);

it("the new address's name, banner and balance, and never the old balance", async () => {
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByText('a')).toBeTruthy();
  expect(amounts()).toEqual(['5']);
  await use('b');
  expect(screen.getByText('b')).toBeTruthy();
  expect(screen.queryByText('a')).toBeNull();
  expect(screen.queryByText('バックアップ未完了')).toBeNull();
  expect(amounts()).toEqual(['2']);
});

it('the address chip opens ウォレットの管理 as from Home, so that a switch comes back here', async () => {
  await renderWithTheme(<HomeScreen />);
  await act(async () => {
    fireEvent.press(screen.getByText('a'));
  });
  expect(mockPush.mock.calls).toEqual([[{ pathname: '/manage/wallets', params: { from: 'home' } }]]);
});
