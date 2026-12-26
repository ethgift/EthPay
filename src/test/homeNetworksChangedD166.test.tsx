/**
 * D166 (audit A3-L4): Home says in red, once, that the list of added networks was changed outside the app, when
 * takeNetworksNotice says so (src/wallet/__tests__/networksChangedD166.test.ts); otherwise nothing. Home with what it
 * reads replaced.
 */
import { screen, waitFor } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { renderWithTheme } from '@/test/render';

const mockTake = jest.fn(() => false);
jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => mockTake() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [], active: null }, startBackup: jest.fn() }),
  getAccountsStore: () => ({ takeRenamed: () => null }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: () => null, phraseToBackUp: () => null }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const none: never[] = [];
  const history = { get: () => none, subscribe: () => () => {}, takeNotice: () => false };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    useBalances: () => ({ balances: null, status: 'ok', refreshing: false, refresh: jest.fn() }),
    useGasPrice: () => null,
    useNetwork: () => [NETWORKS.ethereum],
    useTokens: () => [],
  };
});
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/InProgressCard', () => ({ InProgressCard: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/BalanceCard', () => ({ BalanceCard: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));
jest.mock('@/components/motion/Carousel', () => ({ Carousel: () => null }));

const TEXT = '追加したネットワークの一覧が、アプリの外で書き換えられました。設定の「ネットワークと接続先」で確かめてください。';

beforeEach(() => mockTake.mockReset().mockReturnValue(false));

it('not found changed: no notice', async () => {
  await renderWithTheme(<HomeScreen />);
  await waitFor(() => expect(mockTake).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('networks-changed')).toBeNull();
  expect(screen.queryByText(TEXT)).toBeNull();
});

it('found changed: the red notice; drawn again (the screen made anew), not said a second time', async () => {
  mockTake.mockReturnValueOnce(true);
  const first = await renderWithTheme(<HomeScreen />);
  expect(await screen.findByText(TEXT)).toBeTruthy();
  expect(screen.getByTestId('networks-changed')).toBeTruthy();
  first.unmount();
  await renderWithTheme(<HomeScreen />);
  expect(screen.queryByText(TEXT)).toBeNull();
  // Asked once for each drawing of Home, not on every render.
  expect(mockTake).toHaveBeenCalledTimes(2);
});
