/**
 * Audit A2-L17: a lock did not end an open パスワード認証. AuthProvider sits outside the protected stack and never
 * looked at the wallet: after a lock the sheet and its question stayed up (on a phone, a Modal window over /lock), a
 * PIN typed into it answered the caller from before the lock with yes, and a protected change asked for before the
 * lock got its leave after the lock that had cleared every leave. Now a lock answers every question open in a sheet
 * no and takes the sheets away, and nothing is asked until the wallet is open again. (A yes straight from Face ID /
 * the fingerprint that comes as the wallet locks is still taken: AuthProvider.lockRaces.test.tsx.)
 * From the audit's PoC (docs/security/poc/2026-12-11/tests/G01-03-code/sheetOverLock.test.tsx), expectations
 * reversed. Real WalletProvider (vault in memory, cheap Argon2), AuthProvider, BottomSheet, PinPad and authGate;
 * biometrics off.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';

import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';
import { renderWithTheme } from '@/test/render';

import { consume, NotAuthorized } from '../authGate';
import { AuthProvider, useAuthorize } from '../AuthProvider';
import { tellOpened } from '../lockSignal';
import { useWallet, WalletProvider } from '../WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  let s = memoryStorage();
  return {
    secureStorage: {
      get: (k: string, o?: object) => s.get(k, o),
      set: (k: string, v: string, o?: object) => s.set(k, v, o),
      delete: (k: string, o?: object) => s.delete(k, o),
    },
    __reset: () => {
      s = memoryStorage();
    },
  };
});
jest.mock('@/core/crypto/kdf', () => {
  const real = jest.requireActual('@/core/crypto/kdf');
  return { ...real, PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } };
});
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => false,
  isEnrolledAsync: async () => false,
  getEnrolledLevelAsync: async () => 0,
  supportedAuthenticationTypesAsync: async () => [],
  authenticateAsync: async () => ({ success: false }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

// Real timers: the pad waits 50 ms and its done ring 650 ms, the sheet slides away in 350 ms.
jest.setTimeout(20_000);

// A throwaway PIN for this in-memory test vault only.
const TEST_PIN = '582046';
const QUESTION = '「アドレス 1」（0xf39F…2266）で署名します。1,000 JPYC を 0x3C44…93BC に送ります。';

let wallet: ReturnType<typeof useWallet> | null = null;
let authorize: ReturnType<typeof useAuthorize> | null = null;
function Probe() {
  const w = useWallet();
  const a = useAuthorize();
  useEffect(() => {
    wallet = w;
    authorize = a;
  });
  return null;
}

async function unlockedApp() {
  (jest.requireMock('@/core/vault/secureStorage') as { __reset(): void }).__reset();
  forgetAddresses();
  getSettingsStore().set('biometrics', false);
  await renderWithTheme(
    <WalletProvider>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  await act(async () => {
    wallet!.startNewWallet();
    (await wallet!.finishSetup(TEST_PIN)).commit();
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
}
/** Starts a confirmation; its answer lands in the object it returns. */
async function ask(...args: Parameters<ReturnType<typeof useAuthorize>>) {
  const s: { settled: boolean; value: boolean | null } = { settled: false, value: null };
  await act(async () => void authorize!(...args).then((v) => Object.assign(s, { settled: true, value: v })));
  return s;
}
const typePin = async (pin: string) => {
  for (const d of pin) await fireEvent.press(screen.getByRole('button', { name: d }));
};
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

// The lock is module state (lockSignal): each test starts with the wallet open.
afterEach(() => tellOpened());

it('a lock answers the open question no and takes the sheet and its question away', async () => {
  await unlockedApp();
  const answer = await ask(QUESTION, undefined, { high: true });
  await wait(10);
  expect(screen.getByText(QUESTION)).toBeTruthy();

  await act(async () => wallet!.lock());
  expect(wallet!.status).toBe('locked');
  // The sheet slides away: nothing of it is left over the lock screen for whoever holds the phone.
  await wait(400);
  expect(screen.queryByText('パスワード認証')).toBeNull();
  expect(screen.queryByText(QUESTION)).toBeNull();
  expect(answer).toEqual({ settled: true, value: false });
});

it('a protected change asked for before the lock is told no, and gets no leave', async () => {
  await unlockedApp();
  const answer = await ask('自動ロックまでの時間を「1時間」にします。', 'autolock.longer');
  await wait(10);
  await act(async () => wallet!.lock());
  expect(wallet!.status).toBe('locked');
  await waitFor(() => expect(answer.settled).toBe(true));
  expect(answer.value).toBe(false);
  expect(() => consume('autolock.longer')).toThrow(NotAuthorized);
});

it('while locked nothing is asked: no at once, with no sheet; once open again it asks as before', async () => {
  await unlockedApp();
  await act(async () => wallet!.lock());
  expect(wallet!.status).toBe('locked');
  const refused = await ask(QUESTION, undefined, { high: true });
  await wait(10);
  expect(refused).toEqual({ settled: true, value: false });
  expect(screen.queryByText('パスワード認証')).toBeNull();
  expect(screen.queryByText(QUESTION)).toBeNull();

  // Opened again with the PIN (the lock screen's way): the same question is asked, and the PIN says yes.
  await act(async () => {
    const r = await wallet!.unlockWithPin(TEST_PIN);
    if (!r.ok) throw new Error('The test PIN did not open the vault.');
    r.commit();
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
  const answer = await ask(QUESTION, undefined, { high: true });
  await wait(10);
  expect(screen.getByText('パスワード認証')).toBeTruthy();
  expect(screen.getByText(QUESTION)).toBeTruthy();
  await typePin(TEST_PIN);
  await waitFor(() => expect(answer).toEqual({ settled: true, value: true }), { timeout: 5000 });
  expect(wallet!.status).toBe('unlocked');
});
