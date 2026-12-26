/**
 * Audit A4-L72: Home's 「お店への支払いが進行中です」 stays after a switch of the address in use, with the address that
 * paid and until when not to pay again. A signature of an address no longer in the wallet has no card.
 */
import { act, screen } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { renderWithTheme } from '@/test/render';

const mockAccount = (id: string, name: string, address: string) => ({ id, walletId: 'w', index: 0, address, name, icon: 'user', color: 'blue' });
const mockA = mockAccount('a', 'メイン', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const mockB = mockAccount('b', 'お出かけ用', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
let mockActive = 'a';
let mockNetwork = 'ethereum';
const at = new Date(2026, 11, 23, 12, 34).getTime();
const mockWaiting = (from: string) => ({
  digest: `0x${'d1'.repeat(32)}`,
  from,
  token: { id: 'ethereum:JPYC', network: 'ethereum', symbol: 'JPYC', decimals: 0, mark: 'J' },
  order: { amount: 1000n },
  deadline: BigInt(at / 1000),
  reopen: false,
});
let mockList = [mockWaiting(mockA.address)];
jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => false }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [{ id: 'w', kind: 'mnemonic', backup: 'google', createdAt: 1, origin: 'created' }], accounts: [mockA, mockB], activeId: mockActive } }),
  getAccountsStore: () => ({ takeRenamed: () => null }),
}));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const { nativeToken } = jest.requireActual('@/core/tokens/registry');
  const none: never[] = [];
  const history = { get: () => none, subscribe: () => () => {}, takeNotice: () => false };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    useBalances: (address: string) => ({ of: address, balances: {}, status: 'ok', refreshing: false, refresh: jest.fn() }),
    useGasPrice: () => null,
    useNetwork: () => [NETWORKS[mockNetwork]],
    useTokens: () => [nativeToken(mockNetwork)],
  };
});
jest.mock('@/wallet/txActivity', () => {
  const none: never[] = [];
  return { useActivity: () => none };
});
jest.mock('@/wallet/majorState', () => ({ useMajorBalances: () => ({ balances: null, status: 'ok', refresh: jest.fn() }), useMajorTokens: () => [] }));
jest.mock('@/wallet/sponsoredWatch', () => ({ useWaitingPayments: () => mockList }));
jest.mock('@/components/wallet/MajorTokens', () => ({ MAJOR_COLOR: 'blue', MajorListCard: () => null, MajorTokenList: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));

const open = async () => {
  await renderWithTheme(<HomeScreen />);
  await act(async () => {});
};
beforeEach(() => {
  mockActive = 'a';
  mockNetwork = 'ethereum';
  mockList = [mockWaiting(mockA.address)];
});

it('the address in use paid: its name is on the screen already, so the card has the amount and the time only', async () => {
  await open();
  expect(screen.getByText('1,000 JPYC')).toBeTruthy();
  expect(screen.getByText('12:34 まで、払い直さないでください')).toBeTruthy();
  expect(screen.queryByText('メイン・Ethereum')).toBeNull();
});

it.each([
  ['another address in use', 'b', 'ethereum'],
  ['another network chosen', 'a', 'base'],
])('%s: the card stays, with who paid and where', async (_, active, network) => {
  mockActive = active;
  mockNetwork = network;
  await open();
  expect(screen.getByTestId('shop-payment-card')).toBeTruthy();
  expect(screen.getByText('メイン・Ethereum')).toBeTruthy();
});

it('an address no longer in the wallet has none', async () => {
  mockList = [mockWaiting('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC')];
  await open();
  expect(screen.queryByTestId('shop-payment-card')).toBeNull();
});
