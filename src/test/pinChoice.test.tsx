/**
 * Audit L1: an easy PIN is refused when one is chosen (first run and 暗証番号の変更), and the owner of one chosen
 * before is asked once, after unlocking with it, whether to change it (D54).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import LockScreen from '@/app/lock';
import ChangePinScreen from '@/app/settings/pin';
import { WeakPinSheet } from '@/components/wallet/WeakPinSheet';
import { WEAK_PIN_TEXT } from '@/core/vault/pinRules';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { openingCover } from '@/wallet/openingCover';
import { weakPinNotice } from '@/wallet/weakPinNotice';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  hasPending: () => true,
  finishSetup: jest.fn(async () => ({ commit: () => {} })),
  checkPin: jest.fn(async () => ({ ok: true })),
  changePin: jest.fn(async () => {}),
  biometricsOn: () => false,
  waitMs: async () => 0,
  unlockWithBiometrics: async () => ({ ok: false }),
  unlockWithPin: jest.fn(async () => ({ ok: true, commit: () => true })),
  lockCount: () => 0,
  confirmingSetup: jest.fn(() => 0),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
// The lock screen opens the wallet under the opening cover, whose timer would outlive the test.
afterEach(() => openingCover.drop());

/** Types six digits on the number pad and lets the PIN pad finish with them. */
async function enter(pin: string) {
  for (const d of pin) {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
  await act(async () => {
    await new Promise((r) => setTimeout(r, 80));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  getSettingsStore().set('weakPinAsked', false);
  if (weakPinNotice.get()) weakPinNotice.answered();
  getSettingsStore().set('weakPinAsked', false);
});

describe('L1: choosing a PIN', () => {
  it('first run: an easy PIN is refused at once and not asked for again', async () => {
    await renderWithTheme(<PinSetupScreen />);
    await enter('123456');
    expect(screen.getByText(WEAK_PIN_TEXT)).toBeTruthy();
    expect(screen.getByText('EthPay のパスコードを決めてください')).toBeTruthy();
    expect(mockWallet.finishSetup).not.toHaveBeenCalled();
    // An ordinary one goes on to be entered again, and is saved.
    await enter('135790');
    expect(screen.getByText('もう一度入れてください')).toBeTruthy();
    await enter('135790');
    // With the lock count taken as the last digit was typed (audit A2-L36).
    expect(mockWallet.finishSetup).toHaveBeenCalledWith('135790', 0);
  });

  it('changing it: an easy new PIN is refused', async () => {
    await renderWithTheme(<ChangePinScreen />);
    // The new PIN first, then the current one (D106).
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
    await enter('199001');
    expect(screen.getByText(WEAK_PIN_TEXT)).toBeTruthy();
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
    await enter('730561');
    await enter('730561');
    expect(screen.getByText('いまのパスコード')).toBeTruthy();
    await enter('482913');
    expect(mockWallet.checkPin).toHaveBeenCalledWith('482913');
    expect(mockWallet.changePin).toHaveBeenCalledWith('730561');
  });
});

// Audit A4-I113: neither screen said that the PIN should not be the number that unlocks the phone.
describe('A4-I113: a number of its own', () => {
  const LINE = 'スマホのロックとは別の番号にしてください';
  it.each([
    ['the first run', PinSetupScreen],
    ['changing it', ChangePinScreen],
  ])('%s says it at the first step only', async (_, Pin) => {
    await renderWithTheme(<Pin />);
    expect(screen.getByText(LINE)).toBeTruthy();
    await enter('730561');
    expect(screen.getByText('もう一度入れてください')).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
  });
});

describe('D54: an easy PIN chosen before the rule', () => {
  it('unlocking with one raises the question once; an ordinary one does not', async () => {
    await renderWithTheme(<LockScreen />);
    await act(async () => {});
    await enter('135790');
    expect(weakPinNotice.get()).toBe(false);
    await screen.unmount();

    await renderWithTheme(<LockScreen />);
    await act(async () => {});
    await enter('000000');
    expect(weakPinNotice.get()).toBe(true);
  });

  it('asked once: 「あとで」 or 「変える」, never again', async () => {
    weakPinNotice.raise();
    await renderWithTheme(<WeakPinSheet />);
    expect(screen.getByText('パスコードを変えませんか？')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'あとで' }));
    });
    expect(weakPinNotice.get()).toBe(false);
    expect(getSettingsStore().get('weakPinAsked')).toBe(true);
    weakPinNotice.raise();
    expect(weakPinNotice.get()).toBe(false);

    getSettingsStore().set('weakPinAsked', false);
    weakPinNotice.raise();
    await act(async () => {});
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '変える' }));
    });
    expect(mockRouter.push).toHaveBeenCalledWith('/settings/pin');
    expect(getSettingsStore().get('weakPinAsked')).toBe(true);
  });
});
