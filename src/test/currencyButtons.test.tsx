import { act, fireEvent, screen, within } from '@testing-library/react-native';

import LimitsScreen from '@/app/manage/limits';
import TokenAmountScreen from '@/app/manage/token-amount';
import { customToken, findToken } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { tokenDraft } from '@/wallet/tokenDraft';

/*
 * A button under an amount typed in one currency is in that currency's colour with its sign, never the
 * app's gem (SCREENS.md: the gem is only where no currency is chosen; the owner's request of 2026-12-11).
 * The register's price and coupon sheets are checked in shopScreens.test.tsx.
 */

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockStore = (value: unknown) => ({ get: () => value, tampered: () => false, update: jest.fn(), subscribe: () => () => {} });
jest.mock('@/store/jsonStore', () => ({ ...jest.requireActual('@/store/jsonStore'), useJsonStore: (s: { get: () => unknown }) => s.get() }));
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'ethereum' }, jest.fn()], useTokens: () => [mockJpyc()], getHistoryStore: () => mockStore([]) }));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStore([]), getLimitsStore: () => mockStore({}) }));
const mockJpyc = () => findToken('ethereum:JPYC')!;

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const inCurrency = (name: string | RegExp) => {
  const button = screen.getByRole('button', { name });
  expect(within(button).getByTestId('button-coin', { includeHiddenElements: true })).toBeTruthy();
  expect(within(button).queryByTestId('button-gem', { includeHiddenElements: true })).toBeNull();
};

describe('buttons under an amount in one currency', () => {
  it('7-11: saving one token’s amount', async () => {
    await renderWithTheme(<LimitsScreen />);
    await press(screen.getByLabelText(/^JPYC の/));
    await press(screen.getByLabelText('5'));
    inCurrency('パスワード認証で保存');
  });

  it('7-8 ④: adding the token', async () => {
    // A public development address (Hardhat/Foundry), no real funds.
    tokenDraft.set(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18));
    await renderWithTheme(<TokenAmountScreen />);
    inCurrency('追加する');
    tokenDraft.clear();
  });
});
