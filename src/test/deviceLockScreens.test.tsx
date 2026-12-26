/**
 * docs/DEVICE_LOCK.md 4.3, 5.1, 5.2, 3.3 on the screens: the first run that asks nothing, the lock screen without keys, the
 * switch in Settings, and the red band on the home screen.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import WelcomeScreen from '@/app/(onboarding)/welcome';
import LockScreen from '@/app/lock';
import PasscodeScreen from '@/app/settings/passcode';
import { NoLockBand } from '@/components/wallet/NoLockBand';
import { phone } from '@/test/phoneKeys';
import { renderWithTheme } from '@/test/render';
import { setA11yReader } from '@/wallet/a11yGuard';
import { NotAuthorized } from '@/wallet/authGate';

jest.mock('@/core/vault/secureStorage', () => jest.requireActual('@/test/phoneKeys'));
jest.mock('@/core/guard/screenLock', () => jest.requireActual('@/test/phoneKeys'));
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => mockToast }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: { push: (to: string) => mockRouter.push(to) }, usePreventRemove: () => {} }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockCommit = jest.fn(() => true);
const mockWallet = {
  status: 'locked',
  mode: 'device' as 'device' | 'app',
  lockReason: null as null | 'clock',
  setupRound: 0,
  hasPending: () => true,
  startNewWallet: jest.fn(),
  finishSetup: jest.fn(async (_pin: string | null, _since?: number) => ({ needsBackup: true, commit: mockCommit })),
  lockCount: () => 0,
  confirmingSetup: () => 0,
  waitMs: async () => 0,
  biometricsOn: () => false,
  unlockWithDevice: jest.fn(async (): Promise<unknown> => ({ ok: false, reason: 'cancelled' })),
  unlockWithBiometrics: jest.fn(async () => ({ ok: false })),
  openStuck: jest.fn(async () => true),
  openForgotten: jest.fn(async () => true),
  resetPasscode: jest.fn(async () => ({ commit: mockCommit })),
  needsPasscode: jest.fn(async () => false),
  passcodeOn: jest.fn(async () => {}),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async () => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));

const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const press = async (name: string) => {
  await act(async () => fireEvent.press(screen.getByRole('button', { name })));
  await settle();
};
async function enter(pin: string) {
  for (const d of pin) await act(async () => fireEvent.press(screen.getByRole('button', { name: d })));
  await settle();
}

beforeEach(() => {
  jest.clearAllMocks();
  phone.reset();
  mockWallet.mode = 'device';
  mockWallet.lockReason = null;
  mockWallet.biometricsOn = () => false;
});

describe('the first run', () => {
  it('saves by itself on a phone with a screen lock: no keys, nothing to press', async () => {
    await renderWithTheme(<PinSetupScreen />);
    await settle(750);
    expect(mockWallet.finishSetup.mock.calls).toEqual([[null, 0]]);
    expect(mockCommit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
  });

  it('says when it was not saved, and tries again', async () => {
    mockWallet.finishSetup.mockRejectedValueOnce(new Error('no'));
    await renderWithTheme(<PinSetupScreen />);
    await settle();
    expect(screen.getByTestId('save-failed')).toBeTruthy();
    expect(mockCommit).not.toHaveBeenCalled();
    await press('もう一度');
    expect(mockWallet.finishSetup).toHaveBeenCalledTimes(2);
    await settle(700);
    expect(mockCommit).toHaveBeenCalled();
  });

  it.each(['none', 'unknown'] as const)('asks for a passcode when the screen lock is: %s', async (lock) => {
    phone.lock = lock;
    await renderWithTheme(<PinSetupScreen />);
    expect(screen.getByText('EthPay のパスコードを決めてください')).toBeTruthy();
    expect(screen.queryByText('このスマホには画面ロックがないので、EthPay だけのパスコードで守ります。') !== null).toBe(lock === 'none');
    await enter('482913');
    await enter('482913');
    expect(mockWallet.finishSetup.mock.calls).toEqual([['482913', 0]]);
    // The ring, and what follows it, are over before the next test.
    await settle(700);
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it.each(['set', 'none'] as const)('the welcome screen says nothing of the lock (the owner, 2026-12-26): %s', async (lock) => {
    phone.lock = lock;
    await renderWithTheme(<WelcomeScreen />);
    expect(screen.queryByText('スマホを開ける人は、EthPay も開けます。')).toBeNull();
  });
});

describe('the lock screen', () => {
  it('asks the phone at once, and after a closed prompt waits for the button', async () => {
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(mockWallet.unlockWithDevice).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
    mockWallet.unlockWithDevice.mockResolvedValueOnce({ ok: true, commit: mockCommit });
    await press('ロックを解除');
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it('a key that does not open: the phone’s own question, then a passcode before anything opens', async () => {
    mockWallet.unlockWithDevice.mockResolvedValueOnce({ ok: false, reason: 'stuck' });
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(screen.getByText('ウォレットの鍵が開きませんでした。')).toBeTruthy();
    await press('スマホの認証で開く');
    expect(mockCommit).not.toHaveBeenCalled();
    await enter('482913');
    await enter('482913');
    expect(mockWallet.resetPasscode).toHaveBeenCalledWith('482913', 0);
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it('no answer from the phone: once more first, the other way from the second time', async () => {
    mockWallet.unlockWithDevice.mockResolvedValue({ ok: false, reason: 'unread' });
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(screen.queryByRole('button', { name: 'スマホの認証で開く' })).toBeNull();
    await press('もう一度ためす');
    expect(screen.getByRole('button', { name: 'スマホの認証で開く' })).toBeTruthy();
    mockWallet.unlockWithDevice.mockResolvedValue({ ok: false, reason: 'cancelled' });
  });

  it('the screen lock is gone: the passcode is chosen on the whole screen', async () => {
    mockWallet.unlockWithDevice.mockResolvedValueOnce({ ok: false, reason: 'passcode' });
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(screen.getByText('スマホの画面ロックがなくなったので、EthPay だけのパスコードで守ります。')).toBeTruthy();
    await enter('482913');
    await enter('482913');
    expect(mockCommit).toHaveBeenCalledTimes(1);
  });

  it('no free space for a new key: says that, and offers no other way', async () => {
    mockWallet.unlockWithDevice.mockResolvedValueOnce({ ok: false, reason: 'full' });
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(screen.getByText('空き容量が足りないため、確かめられません。スマホの空きを作ってから、もう一度お試しください。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'スマホの認証で開く' })).toBeNull();
  });

  it('a new passcode is chosen under the red band too, while an unknown service reads the screen', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [{ id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false }] }));
    mockWallet.unlockWithDevice.mockResolvedValueOnce({ ok: false, reason: 'passcode' });
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(screen.getByRole('button', { name: '1' })).toBeTruthy();
    expect(screen.getAllByText(/^画面を読めるアプリ「Auto Tap」が有効です。/)).toHaveLength(1);
    jest.restoreAllMocks();
    setA11yReader(null);
  });

  it('with a passcode of its own: the keys, and the way out for a forgotten one only beside the fingerprint', async () => {
    mockWallet.mode = 'app';
    await renderWithTheme(<LockScreen />);
    await settle();
    expect(screen.getByRole('button', { name: '1' })).toBeTruthy();
    expect(screen.queryByText('パスコードを忘れた時')).toBeNull();
    expect(mockWallet.unlockWithDevice).not.toHaveBeenCalled();
  });

  it('forgotten: the fingerprint, then a new passcode', async () => {
    mockWallet.mode = 'app';
    mockWallet.biometricsOn = () => true;
    await renderWithTheme(<LockScreen />);
    await settle();
    await act(async () => fireEvent.press(screen.getByText('パスコードを忘れた時')));
    await settle();
    await enter('482913');
    await enter('482913');
    expect(mockWallet.resetPasscode).toHaveBeenCalledWith('482913', 0);
  });
});

describe('アプリ専用のパスコード, turned on', () => {
  it('confirmed at the door: asks nothing more', async () => {
    await renderWithTheme(<PasscodeScreen />);
    await press('パスコードを決める');
    await enter('482913');
    await enter('482913');
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockWallet.passcodeOn.mock.calls).toEqual([['482913']]);
  });

  it('else asks once, after the passcode was put in twice, and keeps it meanwhile; a no sets nothing', async () => {
    mockWallet.passcodeOn.mockRejectedValueOnce(new NotAuthorized('passcode.on')).mockRejectedValueOnce(new NotAuthorized('passcode.on'));
    mockAuthorize.mockResolvedValueOnce(false);
    await renderWithTheme(<PasscodeScreen />);
    await press('パスコードを決める');
    await enter('482913');
    expect(mockAuthorize).not.toHaveBeenCalled();
    await enter('482913');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockWallet.passcodeOn).toHaveBeenCalledTimes(1);
    expect(screen.getByText('EthPay のパスコードを決めてください')).toBeTruthy();
    await enter('482913');
    await enter('482913');
    // The yes: made with what was put in, without asking for it again.
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
    expect(mockAuthorize).toHaveBeenLastCalledWith('アプリ専用のパスコードを設定します。', 'passcode.on', { sheetFirst: true });
    expect(mockWallet.passcodeOn).toHaveBeenCalledTimes(3);
    expect(mockWallet.passcodeOn).toHaveBeenLastCalledWith('482913');
  });
});

describe('the red band', () => {
  it('is there only without a screen lock, and only while that lock is what opens EthPay', async () => {
    await renderWithTheme(<NoLockBand />);
    expect(screen.queryByTestId('no-lock-band')).toBeNull();
    phone.lock = 'none';
    mockWallet.mode = 'app';
    await renderWithTheme(<NoLockBand />);
    expect(screen.queryByTestId('no-lock-band')).toBeNull();
    mockWallet.mode = 'device';
    await renderWithTheme(<NoLockBand />);
    await act(async () => fireEvent.press(screen.getByTestId('no-lock-band')));
    expect(mockRouter.push).toHaveBeenCalledWith('/settings/passcode');
  });
});
