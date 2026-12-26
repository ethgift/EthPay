/**
 * Audit A4-I47: the owner was confirmed, and the phone did not give the words. The two backup screens said nothing, or
 * that the owner could not be confirmed; now they say what failed, with a button to try again.
 * Audit A4-J184: a refused confirmation, which leaving the app counts as (C289), left the check of the words empty.
 */
import { fireEvent, screen } from '@testing-library/react-native';

import BackupScreen from '@/app/(onboarding)/backup';
import WordCheckScreen from '@/app/(onboarding)/word-check';
import { renderWithTheme } from '@/test/render';

const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useFocusEffect: jest.fn() }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ markBackedUp: jest.fn() }), useBackupTarget: () => 'w1' }));
jest.mock('@/wallet/a11yGuard', () => ({ useA11yGuard: () => ({ screenReader: false, assistOn: false }) }));
const mockRetry = jest.fn();
let mockState: object = {};
jest.mock('@/wallet/useSecretWords', () => ({ useSecretWords: () => mockState }));

const UNREAD = 'いまは言葉を読み出せませんでした。もう一度ためしてください。';
const DENIED = '本人確認ができなかったので表示できません';

it.each([
  ['the words to write down', BackupScreen],
  ['the check of the words', WordCheckScreen],
])('%s: says that the words could not be read, and tries again on the button', async (_name, Shown) => {
  mockState = { status: 'unread', retry: mockRetry };
  mockRetry.mockClear();
  await renderWithTheme(<Shown />);
  expect(screen.getByText(UNREAD)).toBeTruthy();
  expect(screen.queryByText(DENIED)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'もう一度ためす' }));
  expect(mockRetry).toHaveBeenCalledTimes(1);
});

it.each([
  ['the words to write down', BackupScreen],
  ['the check of the words', WordCheckScreen],
])('%s: a refused confirmation says so, once, and asks again on the button only', async (_name, Shown) => {
  mockState = { status: 'denied', retry: mockRetry };
  mockRetry.mockClear();
  await renderWithTheme(<Shown />);
  expect(screen.getAllByText(DENIED)).toHaveLength(1);
  expect(screen.queryByText(UNREAD)).toBeNull();
  expect(mockRetry).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'もう一度ためす' }));
  expect(mockRetry).toHaveBeenCalledTimes(1);
});

it('without a wallet (the check just done, the next screen on its way) nothing is asked for again', async () => {
  mockState = { status: 'denied' };
  await renderWithTheme(<WordCheckScreen />);
  expect(screen.queryByText(DENIED)).toBeNull();
  expect(screen.queryByRole('button', { name: 'もう一度ためす' })).toBeNull();
});
