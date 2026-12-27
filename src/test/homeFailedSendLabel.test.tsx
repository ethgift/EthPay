/**
 * Home's 最近の送金 names a send that failed in its block 「失敗」, as 2-5 履歴 does; 「取り消し」 is kept for the
 * owner's own cancel that got in first (owner, 2026-12-17: Home said 取り消し for both). Home with what it reads
 * replaced.
 */
import { screen } from '@testing-library/react-native';

import HomeScreen from '@/app/(tabs)/index';
import { renderWithTheme } from '@/test/render';

const ME = '0x1111111111111111111111111111111111111111';
const TO = '0x2222222222222222222222222222222222222222';
const FAILED = `0x${'a'.repeat(64)}`;
const CANCELLED = `0x${'b'.repeat(64)}`;

let mockSends: unknown[] = [];
let mockActivity: unknown[] = [];

jest.mock('@/wallet/networkState', () => ({ takeNetworksNotice: () => false }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [], active: null }, startBackup: jest.fn() }),
  getAccountsStore: () => ({ takeRenamed: () => null }),
}));
jest.mock('@/core/accounts/accounts', () => ({
  ...jest.requireActual('@/core/accounts/accounts'),
  activeAccount: () => ({ address: '0x1111111111111111111111111111111111111111', name: 'A', walletId: 'w', index: 0, color: 'blue', icon: 'wallet' }),
  phraseToBackUp: () => null,
}));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const { shownTokens, useTokenPrefs } = jest.requireActual('@/wallet/tokenState');
  const history = { get: () => mockSends, subscribe: () => () => {}, takeNotice: () => false };
  return {
    FEE_GAS_RESERVE: 1n,
    getHistoryStore: () => history,
    useBalances: () => ({ balances: null, status: 'ok', refreshing: false, refresh: jest.fn() }),
    useGasPrice: () => null,
    useNetwork: () => [NETWORKS.ethereum],
    useTokens: () => {
      useTokenPrefs();
      return shownTokens('ethereum');
    },
  };
});
jest.mock('@/wallet/txActivity', () => ({ useActivity: () => mockActivity }));
jest.mock('@/wallet/majorState', () => ({
  useMajorBalances: () => ({ balances: null, status: 'ok', refresh: jest.fn() }),
  // The list as read at once (the lock screen reads it ahead in the app).
  useMajorTokens: (n: string) => jest.requireActual('@/core/tokens/majorList').majorTokens(n),
}));
jest.mock('@/wallet/sponsoredWatch', () => ({ useWaitingPayments: () => [] }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/components/wallet/MajorTokens', () => ({ MAJOR_COLOR: 'blue', MajorListCard: () => null, MajorTokenList: () => null }));
jest.mock('@/components/wallet/WeakPinSheet', () => ({ WeakPinSheet: () => null }));
jest.mock('@/components/wallet/BioChangedSheet', () => ({ BioChangedSheet: () => null }));
jest.mock('@/components/wallet/ActiveChangedSheet', () => ({ ActiveChangedSheet: () => null }));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/components/wallet/InProgressCard', () => ({ InProgressCard: () => null }));
jest.mock('@/components/wallet/TokenHalo', () => ({ TokenHalo: () => null }));
jest.mock('@/components/wallet/BalanceCard', () => ({ BalanceCard: () => null }));
jest.mock('@/components/wallet/A11yNotice', () => ({ A11yBand: () => null, A11ySheet: () => null }));
jest.mock('@/components/motion/Carousel', () => ({ Carousel: () => null }));

const send = (hash: string, status: string) => ({ hash, network: 'ethereum', tokenId: 'eth', from: ME, to: TO, amount: '1000000000000000', at: Date.now() - 60_000, status });

beforeEach(() => {
  mockSends = [];
  mockActivity = [];
});

it('a send that failed in its block: 失敗, not 取り消し', async () => {
  mockSends = [send(FAILED, 'failed')];
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByText('失敗')).toBeTruthy();
  expect(screen.queryByText('取り消し')).toBeNull();
});

it("the owner's own cancel that got in first: 取り消し, not 失敗", async () => {
  mockSends = [send(CANCELLED, 'pending')];
  mockActivity = [{ id: 'x', network: 'ethereum', from: ME, state: 'cancelled', hashes: [CANCELLED], nonce: 1 }];
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByText('取り消し')).toBeTruthy();
  expect(screen.queryByText('失敗')).toBeNull();
});

it('one that ended without getting in: 送れず, as the history says (audit A4-I123)', async () => {
  for (const status of ['pending', 'unsure']) {
    mockSends = [send(CANCELLED, status)];
    mockActivity = [{ id: 'x', network: 'ethereum', from: ME, state: 'lost', hashes: [CANCELLED], nonce: 1 }];
    const view = await renderWithTheme(<HomeScreen />);
    expect(screen.getByText('送れず')).toBeTruthy();
    expect(screen.queryByText('送っています')).toBeNull();
    expect(screen.queryByText('確かめ中')).toBeNull();
    await view.unmount();
  }
});

it('a token taken off the list since keeps its amount and name (audit A4-J200); a row from before says neither', async () => {
  const gone = { ...send(FAILED, 'confirmed'), tokenId: 'ethereum:0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc', amount: '2500000' };
  mockSends = [{ ...gone, named: { symbol: 'CAFE', decimals: 6 } }];
  const view = await renderWithTheme(<HomeScreen />);
  expect(screen.getByText('2.5 CAFE')).toBeTruthy();
  await view.unmount();
  mockSends = [gone];
  await renderWithTheme(<HomeScreen />);
  expect(screen.queryByText(/2\.5|2500000/)).toBeNull();
});

it('with nothing sent yet, the way to 履歴 is there all the same: what came in is seen from it (the owner, 2026-12-27)', async () => {
  const view = await renderWithTheme(<HomeScreen />);
  expect(screen.getByRole('button', { name: '履歴' })).toBeTruthy();
  expect(screen.queryByText('もっと見る')).toBeNull();
  await view.unmount();
  mockSends = [send(FAILED, 'failed')];
  await renderWithTheme(<HomeScreen />);
  expect(screen.getByRole('button', { name: '履歴をもっと見る' })).toBeTruthy();
});
