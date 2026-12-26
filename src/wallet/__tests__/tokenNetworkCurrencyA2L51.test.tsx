/**
 * Audit A2-L51 on 7-9: a network the owner added as 7-7 adds it, with JPYC or COINU typed as its fee currency, has that
 * currency at the top of its list with the line an added token that reads as JPYC already has there (偽物の可能性：JPYC
 * ではありません); its own line is still 手数料に使います and it still has nothing to change. A network with ETH has
 * no such line. Real screen, stores and network list; the router, toasts, the storage driver, the icon and site
 * lookups and the contract read are stood in for. Nothing asks the network anything.
 */
import { screen } from '@testing-library/react-native';

import TokensScreen from '@/app/manage/tokens';
import { renderWithTheme } from '@/test/render';
import { grant } from '@/wallet/authGate';
import type { JsonStore } from '@/store/jsonStore';
import { getNetworkStore, removeCustomNetwork } from '@/wallet/networkState';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
// The wallet is on the added network.
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [jest.requireActual('@/core/chain/networks').getNetwork('custom:7777777'), jest.fn()], getClient: () => ({}) }));
jest.mock('@/wallet/protectedStores', () => ({ getLimitsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/wallet/tokenSiteState', () => ({ useTokenSite: () => null }));
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: async () => null }));

/**
 * The network as 7-7 added it before D138 (network-add.tsx then: the symbol trimmed and upper-cased), kept from then:
 * since D138 neither the screen nor addCustomNetwork takes such a name or currency, but a list from before can have
 * one. Put in the list as it was saved. A made-up endpoint.
 */
function add(symbol: string) {
  const list = getNetworkStore() as unknown as JsonStore<{ chainId: number; name: string; rpc: string; symbol: string; explorer: null }[]>;
  list.update(() => [{ chainId: 7_777_777, name: 'Ethereum', rpc: 'https://rpc.example.invalid', symbol: symbol.trim().toUpperCase(), explorer: null }]);
}

beforeEach(() => getTokenStore().update(() => NO_TOKEN_PREFS));
afterEach(() => {
  for (const n of getNetworkStore().get()) {
    grant('network.remove');
    removeCustomNetwork(n.chainId);
  }
});

it.each([
  ['jpyc', 'JPYC'],
  ['COINU', 'COINU'],
])('7-9 says that the currency of a network added with %s as its fee currency is not %s', async (typed, listed) => {
  add(typed);
  await renderWithTheme(<TokensScreen />);
  expect(screen.getByText(listed)).toBeTruthy();
  expect(screen.getByText(`偽物の可能性：${listed} ではありません`)).toBeTruthy();
  // Its line is still the fee line, and it is still the network's own: always shown, nothing to change.
  expect(screen.getByText('手数料に使います')).toBeTruthy();
  expect(screen.queryByLabelText(`${listed} の編集`)).toBeNull();
  expect(screen.queryByLabelText(`${listed} をホームに出す`)).toBeNull();
});

it('7-9 has no such line for a network added with ETH', async () => {
  add('ETH');
  await renderWithTheme(<TokensScreen />);
  expect(screen.getByText('ETH')).toBeTruthy();
  // Ether's own line (the owner, 2026-12-17).
  expect(screen.getByText('Ether: ネットワーク手数料で必要')).toBeTruthy();
  expect(screen.queryByText(/偽物の可能性/)).toBeNull();
});
