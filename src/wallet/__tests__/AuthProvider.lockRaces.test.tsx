/**
 * Audit A2-L17, the moments a real wallet cannot be timed to in a test (AuthProvider.lock.test.tsx has the plain
 * cases): Face ID / the fingerprint passing as the wallet locks, a PIN checked as it locks, a lock while the PIN
 * sheet's guard is on its way, the sheet shown in place of the PIN under the strict guard (D44), and the PIN sheet of
 * a change made with the PIN itself (askPin). The lock is told as WalletProvider.lockFor tells it (lockSignal); the
 * wallet and the native guard (EthpayGuardModule.setProtection, answered when the test says so) are stand-ins, as in
 * AuthProvider.sheetGuard.
 * A yes straight from Face ID / the fingerprint that comes as the wallet locks is taken, with its leave, as it was
 * before A2-L17 (the owner's rule: on iOS with auto-lock 「すぐ」 the prompt itself can lock the wallet as the app comes
 * back). An answer given in a sheet after a lock is not taken (the lock answered the sheet no), and nothing is asked
 * while the wallet is locked.
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { getSettingsStore } from '@/store/settings';
import { ThemeProvider } from '@/theme';

import { setA11yReader } from '../a11yGuard';
import { clearGrants, consume, NotAuthorized } from '../authGate';
import { AuthProvider, useAskPin, useAuthorize } from '../AuthProvider';
import { IMPORT_WARNING } from '../importWarning';
import { tellLocked, tellOpened } from '../lockSignal';

type Call = { answer: () => void };
const mockPending: Call[] = [];
const mockProtections = new Map<string, [boolean, boolean]>();
const mockGuard = {
  setProtection: jest.fn(
    (key: string, secure: boolean, overlays: boolean) =>
      new Promise<void>((answer) => {
        if (secure || overlays) mockProtections.set(key, [secure, overlays]);
        else mockProtections.delete(key);
        mockPending.push({ answer });
      }),
  ),
  reportsObscuredTouches: () => true,
  addListener: jest.fn(() => ({ remove: () => {} })),
};
jest.mock('../../../modules/ethpay-guard', () => ({
  __esModule: true,
  get default() {
    return mockGuard;
  },
}));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  confirmWithBiometrics: jest.fn(async (_p: string) => false),
  checkPin: jest.fn(async () => ({ ok: true as const })),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };
const PROMPT = 'サイトの依頼を確認します。';
/** A protected change that needs no key (settings only): what a lock must not lose once Face ID has passed. */
const LONGER = '自動ロックまでの時間を「1時間」にします。';

/** The main thread answers every guard call made so far. */
const answerAll = () =>
  act(async () => {
    while (mockPending.length) mockPending.shift()!.answer();
    await new Promise((r) => setTimeout(r, 0));
  });
const tick = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** What WalletProvider.lockFor tells, at once. */
const lock = () => act(async () => tellLocked());

let authorize: ReturnType<typeof useAuthorize> | null = null;
let askPin: ReturnType<typeof useAskPin> | null = null;
function Grab() {
  const a = useAuthorize();
  const p = useAskPin();
  useEffect(() => {
    authorize = a;
    askPin = p;
  });
  return null;
}
/** Starts `start` inside act; its answer lands in the object returned. */
async function track(start: () => Promise<boolean>) {
  const s: { settled: boolean; value: boolean | null } = { settled: false, value: null };
  await act(async () => {
    void start().then((v) => Object.assign(s, { settled: true, value: v }));
    await new Promise((r) => setTimeout(r, 0));
  });
  return s;
}

beforeEach(async () => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  // No service on: the strict guard only where a test turns it on (it now covers every version, D94).
  setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] }));
  getSettingsStore().set('biometrics', false);
  mockPending.length = 0;
  mockProtections.clear();
  await render(
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider initialPreference="light">
        <AuthProvider>
          <Grab />
        </AuthProvider>
      </ThemeProvider>
    </GestureHandlerRootView>,
  );
  await tick();
});
afterEach(() => {
  // The lock is module state (lockSignal): each test starts with the wallet open. So are the leaves (authGate).
  tellOpened();
  clearGrants();
  setA11yReader(null);
  jest.restoreAllMocks();
});

it('Face ID / the fingerprint passing as the wallet locks is taken, as before: yes, and the leave', async () => {
  getSettingsStore().set('biometrics', true);
  let pass: (ok: boolean) => void = () => {};
  mockWallet.confirmWithBiometrics.mockImplementationOnce(() => new Promise<boolean>((r) => (pass = r)));
  const answer = await track(() => authorize!(LONGER, 'autolock.longer'));
  await lock();
  await act(async () => pass(true));
  expect(answer).toEqual({ settled: true, value: true });
  expect(() => consume('autolock.longer')).not.toThrow();
  // Nothing else was asked, and nothing is left over the lock screen.
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('パスワード認証')).toBeNull();
});

it('the strict guard’s Face ID / fingerprint in place of the PIN (D44), passing as the wallet locks, is taken too', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  getSettingsStore().set('biometrics', true);
  let pass: (ok: boolean) => void = () => {};
  // The first try does not pass; the sheet offers it again, and that one passes as the wallet locks.
  mockWallet.confirmWithBiometrics.mockResolvedValueOnce(false).mockImplementationOnce(() => new Promise<boolean>((r) => (pass = r)));
  const answer = await track(() => authorize!(LONGER, 'autolock.longer'));
  await tick(10);
  expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'もう一度' }));
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledTimes(2);
  await lock();
  await act(async () => pass(true));
  expect(answer).toEqual({ settled: true, value: true });
  expect(() => consume('autolock.longer')).not.toThrow();
});

it('Face ID / the fingerprint not passing as the wallet locks: no PIN sheet comes up over the lock screen', async () => {
  getSettingsStore().set('biometrics', true);
  let pass: (ok: boolean) => void = () => {};
  mockWallet.confirmWithBiometrics.mockImplementationOnce(() => new Promise<boolean>((r) => (pass = r)));
  const answer = await track(() => authorize!(PROMPT, undefined, { high: true }));
  await lock();
  await act(async () => pass(false));
  await answerAll();
  await tick(10);
  expect(answer).toEqual({ settled: true, value: false });
  expect(screen.queryByText('パスワード認証')).toBeNull();
  expect(screen.queryByText(PROMPT)).toBeNull();
  expect(mockProtections.size).toBe(0);
});

it('the strict guard’s Face ID / fingerprint (D44) not passing as the wallet locks: no 指紋で確かめてください over the lock screen (cross-lane review)', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  getSettingsStore().set('biometrics', true);
  let pass: (ok: boolean) => void = () => {};
  mockWallet.confirmWithBiometrics.mockImplementationOnce(() => new Promise<boolean>((r) => (pass = r)));
  const answer = await track(() => authorize!(LONGER, 'autolock.longer'));
  await lock();
  await act(async () => pass(false));
  await answerAll();
  await tick(400);
  expect(answer).toEqual({ settled: true, value: false });
  expect(screen.queryByText('指紋で確かめてください')).toBeNull();
  expect(screen.queryByRole('button', { name: 'もう一度' })).toBeNull();
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledTimes(1);
  expect(() => consume('autolock.longer')).toThrow(NotAuthorized);
  expect(mockProtections.size).toBe(0);
});

it('a PIN checked as the wallet locks still answers nothing: no, and no leave', async () => {
  let checked: (r: { ok: true }) => void = () => {};
  mockWallet.checkPin.mockImplementationOnce(() => new Promise<{ ok: true }>((r) => (checked = r)));
  const answer = await track(() => authorize!(LONGER, 'autolock.longer'));
  await answerAll();
  expect(screen.getByText(LONGER)).toBeTruthy();
  // Any six digits: the wallet's check is a stand-in.
  for (const d of '246801') {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
  await tick(80);
  expect(mockWallet.checkPin).toHaveBeenCalledTimes(1);
  await lock();
  await act(async () => checked({ ok: true }));
  await tick(800);
  expect(answer).toEqual({ settled: true, value: false });
  expect(() => consume('autolock.longer')).toThrow(NotAuthorized);
  expect(screen.queryByText(LONGER)).toBeNull();
});

it('Face ID / the fingerprint from the key of the sheet with a warning, passing as the wallet locks, is still not taken', async () => {
  getSettingsStore().set('biometrics', true);
  const answer = await track(() => authorize!('ウォレットを読み込みます。', 'wallet.add', { warning: IMPORT_WARNING.key }));
  await answerAll();
  await tick(10);
  // The sheet with the warning comes first (audit R2-L9): Face ID / the fingerprint is offered from its key.
  expect(screen.getByTestId('pin-warning')).toHaveTextContent(IMPORT_WARNING.key);
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  let pass: (ok: boolean) => void = () => {};
  mockWallet.confirmWithBiometrics.mockImplementationOnce(() => new Promise<boolean>((r) => (pass = r)));
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: '指紋' }));
  });
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledTimes(1);
  await lock();
  await act(async () => pass(true));
  await tick(400);
  expect(answer).toEqual({ settled: true, value: false });
  expect(() => consume('wallet.add')).toThrow(NotAuthorized);
  expect(screen.queryByText('パスワード認証')).toBeNull();
});

it('while locked nothing is asked, not even Face ID / the fingerprint: no at once, no sheet, no leave', async () => {
  getSettingsStore().set('biometrics', true);
  await lock();
  const answer = await track(() => authorize!(LONGER, 'autolock.longer'));
  await answerAll();
  await tick(10);
  expect(answer).toEqual({ settled: true, value: false });
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  expect(screen.queryByText('パスワード認証')).toBeNull();
  expect(mockProtections.size).toBe(0);
  expect(() => consume('autolock.longer')).toThrow(NotAuthorized);
});

it('a lock with one sheet up and the next one’s guard on its way: both told no, no sheet, and the key let go', async () => {
  const a = await track(() => authorize!('アドレス帳に登録します。'));
  await answerAll();
  expect(screen.getByText('アドレス帳に登録します。')).toBeTruthy();
  // Asked by the app itself (a waiting site transaction whose fee went up): its guard is on its way.
  const b = await track(() => authorize!(PROMPT, undefined, { high: true }));
  await lock();
  expect(a).toEqual({ settled: true, value: false });
  await answerAll();
  await tick(400);
  expect(b).toEqual({ settled: true, value: false });
  expect(screen.queryByText('パスワード認証')).toBeNull();
  expect(screen.queryByText(PROMPT)).toBeNull();
  expect(mockProtections.size).toBe(0);
});

it('the strict guard’s sheet in place of the PIN (D44) is taken away by a lock, and is not shown while locked', async () => {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  getSettingsStore().set('biometrics', true);
  const answer = await track(() => authorize!(PROMPT, undefined, { high: true }));
  await tick(10);
  expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
  await lock();
  await tick(400);
  expect(answer).toEqual({ settled: true, value: false });
  expect(screen.queryByText('指紋で確かめてください')).toBeNull();

  const again = await track(() => authorize!(PROMPT, undefined, { high: true }));
  await tick(10);
  expect(again).toEqual({ settled: true, value: false });
  expect(screen.queryByText('指紋で確かめてください')).toBeNull();
});

it('a change made with the PIN itself is not asked while locked; once open again it is', async () => {
  const onPin = jest.fn(async () => ({ kind: 'ok' as const }));
  await lock();
  const refused = await track(() => askPin!('生体認証をオフにします。', onPin));
  await answerAll();
  expect(refused).toEqual({ settled: true, value: false });
  expect(screen.queryByText('パスワード認証')).toBeNull();

  tellOpened();
  await track(() => askPin!('生体認証をオフにします。', onPin));
  await answerAll();
  await tick(10);
  expect(screen.getByText('パスワード認証')).toBeTruthy();
  expect(onPin).not.toHaveBeenCalled();
});
