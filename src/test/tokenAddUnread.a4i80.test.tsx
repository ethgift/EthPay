import { act, fireEvent, screen } from '@testing-library/react-native';

import TokenAddScreen from '@/app/manage/token-add';
import { setNetwork } from '@/test/fakeNetwork';
import { renderWithTheme } from '@/test/render';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

/**
 * A4-I80 (docs/security/AUDIT_2026-12-23.md): トークンの追加 said 「見つかりません」 of a right address when the
 * endpoints did not answer, and did not read again. The real screen; only the read of the contract is played.
 */
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }, jest.fn()], getClient: () => 'wallet' }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
const mockRead = jest.fn();
jest.mock('@/core/tokens/info', () => ({ readTokenInfo: (...a: unknown[]) => mockRead(...a) }));

const FOUND = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const INFO = { address: FOUND, name: 'True USD', symbol: 'TUSD', decimals: 18 };
const NOT_FOUND = 'Ethereum では、このアドレスのトークンが見つかりません';
const UNREAD = '接続先が答えないので、確かめられませんでした　もう一度';
const ONLINE = { isConnected: true, isInternetReachable: true };
const OFFLINE = { isConnected: false, isInternetReachable: false };

const enter = async (text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('トークンのコントラクトアドレス'), text);
  });
};

beforeEach(() => {
  mockRead.mockReset();
  getTokenStore().update(() => NO_TOKEN_PREFS);
});

it('says that the endpoint did not answer, not that there is no token; pressing the line reads again', async () => {
  mockRead.mockRejectedValue(new Error('Network request failed'));
  await renderWithTheme(<TokenAddScreen />);
  await enter(FOUND);
  expect(screen.queryByText(NOT_FOUND)).toBeNull();
  mockRead.mockResolvedValue(INFO);
  await act(async () => {
    fireEvent.press(screen.getByText(UNREAD));
  });
  expect(screen.getByText('TUSD')).toBeTruthy();
  expect(screen.queryByText(UNREAD)).toBeNull();
  expect(mockRead).toHaveBeenCalledTimes(2);
});

it('reads again by itself once the phone is back on the internet, and does not ask again what was answered', async () => {
  await renderWithTheme(<TokenAddScreen />);
  await act(async () => setNetwork(OFFLINE));
  mockRead.mockRejectedValue(new Error('Network request failed'));
  await enter(FOUND);
  expect(screen.getByText(UNREAD)).toBeTruthy();
  mockRead.mockResolvedValue(INFO);
  await act(async () => setNetwork(ONLINE));
  expect(screen.getByText('TUSD')).toBeTruthy();
  const times = mockRead.mock.calls.length;
  mockRead.mockRejectedValue(new Error('Network request failed'));
  await act(async () => setNetwork(OFFLINE));
  await act(async () => setNetwork(ONLINE));
  expect(mockRead).toHaveBeenCalledTimes(times);
  expect(screen.getByText('TUSD')).toBeTruthy();
});

it('still says that no token is found when the chain says so', async () => {
  mockRead.mockResolvedValue(null);
  await renderWithTheme(<TokenAddScreen />);
  await enter(FOUND);
  expect(screen.getByText(NOT_FOUND)).toBeTruthy();
  expect(screen.queryByText(UNREAD)).toBeNull();
});
