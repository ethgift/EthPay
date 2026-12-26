/**
 * 6-2 バックアップの方法: the owner's wording of 2026-12-22, and of 2026-12-24 (on which phones a cloud backup can be
 * restored), the same said to a screen reader, and cards that grow with their text (longer languages, large text sizes)
 * instead of a fixed height that would run it into the icon.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import BackupMethodScreen from '@/app/(onboarding)/backup-method';
import { setLanguage } from '@/i18n';
import { renderWithTheme } from '@/test/render';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));
const mockStartBackup = jest.fn();
let mockTarget: string | null = 'w1';
const mockWallets = [
  { id: 'w1', kind: 'mnemonic', backup: 'none', createdAt: 1, origin: 'created' },
  // 24 words, typed in: the list does not say how many.
  { id: 'w24', kind: 'mnemonic', backup: 'imported', createdAt: 2, origin: 'words' },
];
const mockListeners = new Set<() => void>();
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ startBackup: mockStartBackup, accounts: { wallets: mockWallets, accounts: [], activeId: null } }),
  useBackupTarget: () =>
    jest.requireActual('react').useSyncExternalStore(
      (l: () => void) => {
        mockListeners.add(l);
        return () => mockListeners.delete(l);
      },
      () => mockTarget,
    ),
}));

const os = Platform.OS;
afterEach(() => {
  Platform.OS = os;
  setLanguage('ja');
  mockPush.mockClear();
  mockStartBackup.mockClear();
  mockTarget = 'w1';
});

it('Android: the heading, both cards, and where they lead', async () => {
  Platform.OS = 'android';
  await renderWithTheme(<BackupMethodScreen />);
  expect(screen.getByRole('header').props).toMatchObject({ children: 'バックアップを\nどこに保管しますか？', numberOfLines: 2, adjustsFontSizeToFit: true });
  expect(screen.getByText('暗号化してGoogle ドライブに保存\nパスワードの設定が必要\nAndroid端末からのみ復旧できます')).toBeTruthy();
  expect(screen.getByText('12の単語を紙に書いて保管します。')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('クラウドに保存。かんたん。暗号化してGoogle ドライブに保存。パスワードの設定が必要。Android端末からのみ復旧できます'));
  expect(mockPush).toHaveBeenLastCalledWith('/cloud-backup');
  await fireEvent.press(screen.getByLabelText('紙に書く。12の単語を紙に書いて保管します。'));
  expect(mockPush).toHaveBeenLastCalledWith('/backup');
});

it('iPhone: iCloud in the same sentences', async () => {
  Platform.OS = 'ios';
  await renderWithTheme(<BackupMethodScreen />);
  expect(screen.getByText('暗号化してiCloudに保存\nパスワードの設定が必要\niOS端末からのみ復旧できます')).toBeTruthy();
  expect(screen.getByLabelText('クラウドに保存。かんたん。暗号化してiCloudに保存。パスワードの設定が必要。iOS端末からのみ復旧できます')).toBeTruthy();
});

it('the cards grow with their text; the heading on one line keeps its words apart', async () => {
  Platform.OS = 'android';
  setLanguage('en');
  await renderWithTheme(<BackupMethodScreen />);
  for (const [label, min] of [[/^Save to the cloud/, 216], [/^Write it on paper/, 196]] as const) {
    const style = StyleSheet.flatten(screen.getByLabelText(label).props.style);
    expect(style.height).toBeUndefined();
    expect(style.minHeight).toBe(min);
  }
  expect(screen.getByText('Encrypted and saved to Google Drive\nYou’ll need to choose a password\nCan only be restored on an Android device')).toBeTruthy();
  // Exact text: by default a line break would count as a space.
  expect(screen.getByText('Where do you want to keep your backup?', { includeHiddenElements: true, normalizer: (s) => s })).toBeTruthy();
});

it('back here once one way is done: the other way is for the same phrase', async () => {
  await renderWithTheme(<BackupMethodScreen />);
  await fireEvent.press(screen.getByLabelText(/^クラウドに保存/));
  // Backed up: the target is let go (WalletProvider.markBackedUp).
  await act(async () => {
    mockTarget = null;
    mockListeners.forEach((l) => l());
  });
  await fireEvent.press(screen.getByLabelText(/^紙に書く/));
  expect(mockStartBackup.mock.calls).toEqual([['w1'], ['w1']]);
});

it('a phrase brought in, which may have 24 words: no number is said, on the card or to a screen reader', async () => {
  mockTarget = 'w24';
  await renderWithTheme(<BackupMethodScreen />);
  expect(screen.queryByText(/12/)).toBeNull();
  expect(screen.queryByLabelText(/12/)).toBeNull();
  expect(screen.getByText('ひみつの言葉を紙に書いて保管します。')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('紙に書く。ひみつの言葉を紙に書いて保管します。'));
  expect(mockStartBackup).toHaveBeenCalledWith('w24');
  expect(mockPush).toHaveBeenCalledWith('/backup');
});
