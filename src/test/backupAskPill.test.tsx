/**
 * 6-1 バックアップを取りますか？: 「ウォレットができました」 is said right after a wallet is made, and not when the screen
 * is opened later from the home banner 「バックアップ未完了」 (found 2026-12-17: the banner names the wallet to back up
 * the same way a new wallet does, and the pill came with it).
 */
import { screen } from '@testing-library/react-native';

import BackupAskScreen from '@/app/(onboarding)/backup-ask';
import { renderWithTheme } from '@/test/render';

const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => mockParams.value }));
const mockWallet: { backupWalletId: string | null } = { backupWalletId: 'w1' };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

beforeEach(() => {
  mockParams.value = {};
  mockWallet.backupWalletId = 'w1';
});

it('right after a wallet is made: the pill, and the question', async () => {
  await renderWithTheme(<BackupAskScreen />);
  expect(screen.getByText('ウォレットができました')).toBeTruthy();
  expect(screen.getByText('今すぐやる')).toBeTruthy();
});

it('from the home banner, for a wallet made earlier: the question without the pill', async () => {
  mockParams.value = { later: '1' };
  await renderWithTheme(<BackupAskScreen />);
  expect(screen.queryByText('ウォレットができました')).toBeNull();
  expect(screen.getByText('今すぐやる')).toBeTruthy();
});

it('with no wallet named to back up: no pill', async () => {
  mockWallet.backupWalletId = null;
  await renderWithTheme(<BackupAskScreen />);
  expect(screen.queryByText('ウォレットができました')).toBeNull();
});
