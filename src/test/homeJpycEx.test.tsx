/**
 * 2-7 JPYC の発行・償還 on Home (docs/JPYC_EX.md, the owner's order of 2026-12-17): the button is under the JPYC the
 * app lists, on a network JPYC EX works on, and nowhere else. Home with what it reads replaced.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import type { Network } from '@/core/chain/networks';
import type { Token } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';

const mockShown = jest.fn();
jest.mock('@/components/wallet/JpycExSheet', () => ({
  JpycExSheet: (p: { visible: boolean; token: { id: string } }) => {
    mockShown(p.visible, p.token.id);
    return null;
  },
}));
jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => false }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [], active: null }, startBackup: jest.fn() }),
  getAccountsStore: () => ({ takeRenamed: () => null }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: () => null, phraseToBackUp: () => null }));
let mockNetwork: Network;
let mockTokens: Token[] = [];
jest.mock('@/wallet/chainState', () => {
  const none: never[] = [];
  const history = { get: () => none, subscribe: () => () => {}, takeNotice: () => false };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    useBalances: () => ({ balances: null, status: 'ok', refreshing: false, refresh: jest.fn() }),
    useGasPrice: () => null,
    useNetwork: () => [mockNetwork],
    useTokens: () => mockTokens,
  };
});
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/InProgressCard', () => ({ InProgressCard: () => null, ShopPaymentCard: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/BalanceCard', () => ({ BalanceCard: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));
jest.mock('@/components/wallet/MajorTokens', () => ({ MAJOR_COLOR: 'blue', MajorListCard: () => null, MajorTokenList: () => null }));
jest.mock('@/core/tokens/majorList', () => ({ holdingsFirst: () => [], majorTokens: () => [], notAdded: () => [] }));
jest.mock('@/wallet/majorState', () => ({
  useMajorBalances: () => ({ balances: null, status: 'ok', refresh: jest.fn() }),
  // The list as read at once (the lock screen reads it ahead in the app).
  useMajorTokens: (n: string) => jest.requireActual('@/core/tokens/majorList').majorTokens(n),
}));
// The card showing is the first one: the cards themselves are not drawn here.
jest.mock('@/components/motion/Carousel', () => ({ Carousel: () => null }));

const { NETWORKS } = jest.requireActual<typeof import('@/core/chain/networks')>('@/core/chain/networks');
const { DEFAULT_TOKENS } = jest.requireActual<typeof import('@/core/tokens/registry')>('@/core/tokens/registry');
const BUTTON = '発行・償還';

beforeEach(() => mockShown.mockClear());

it('under the JPYC card on Ethereum: the button, and its sheet for that JPYC on the network in use', async () => {
  mockNetwork = NETWORKS.ethereum;
  mockTokens = DEFAULT_TOKENS.ethereum;
  await renderWithTheme(<HomeScreen />);
  expect(mockTokens[0].id).toBe('ethereum:JPYC');
  expect(mockShown).toHaveBeenLastCalledWith(false, 'ethereum:JPYC');
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: BUTTON }));
  });
  expect(mockShown).toHaveBeenLastCalledWith(true, 'ethereum:JPYC');
});

it('under the JPYC card on Polygon too, for Polygon: the network is not changed for it', async () => {
  mockNetwork = NETWORKS.polygon;
  mockTokens = DEFAULT_TOKENS.polygon;
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByRole('button', { name: BUTTON })).toBeTruthy();
  expect(mockShown).toHaveBeenLastCalledWith(false, 'polygon:JPYC');
});

it('not under another currency', async () => {
  // Another card showing: ETH first.
  mockNetwork = NETWORKS.ethereum;
  mockTokens = [...DEFAULT_TOKENS.ethereum].reverse();
  await renderWithTheme(<HomeScreen />);
  expect(mockTokens[0].id).toBe('ethereum:ETH');
  expect(screen.getByRole('button', { name: '送る' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
  expect(mockShown).not.toHaveBeenCalled();
});

it('not on a network without JPYC: no other network is suggested', async () => {
  mockNetwork = NETWORKS.base;
  mockTokens = DEFAULT_TOKENS.base;
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByRole('button', { name: '送る' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
  expect(mockShown).not.toHaveBeenCalled();
});

it('not under a token that only calls itself JPYC', async () => {
  const fake = '0x00000000000000000000000000000000000000aa';
  mockNetwork = NETWORKS.ethereum;
  mockTokens = [{ id: `ethereum:${fake}`, network: 'ethereum', symbol: 'JPYC', name: 'JPY Coin', note: '', decimals: 18, address: fake, mark: '¥' }];
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByRole('button', { name: '送る' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
  expect(mockShown).not.toHaveBeenCalled();
});
