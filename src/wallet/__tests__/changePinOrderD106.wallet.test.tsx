/**
 * D106 (audit A2-L12, docs/security/AUDIT_2026-12-11.md), the proof of concept's own scene, turned round. 暗証番号の変更
 * now asks for the new PIN twice, then the current one, and changes the PIN only as that is found right. The owner
 * types a new PIN twice and walks away: the screen stays on for an hour, then goes off for 40 s (inside the 60 s
 * auto-lock) and somebody brings it back. That person cannot finish without the owner's PIN, nor start again with a
 * PIN of their own: the vault still opens with the owner's PIN only. A change made in one go still goes through, and
 * a real lock still resets the screen.
 *
 * Adapted from docs/security/poc/2026-12-11/tests/F00-01-code/changePinNoExpiry.test.tsx. Real WalletProvider,
 * ChangePinScreen and PinPad; memory secure storage (a new install for each test), a cheap Argon2, no biometrics,
 * a fake AppState and clock.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import ChangePinScreen from '@/app/settings/pin';
import { setClockSource } from '@/core/guard/clock';
import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';
import { renderWithTheme } from '@/test/render';

import { useWallet, WalletProvider } from '../WalletProvider';
import { getLockStore } from '@/wallet/protectedStores';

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
  authenticateAsync: async () => ({ success: false, error: 'not_available' }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => mockToast }));

const storage = () => jest.requireMock('@/core/vault/secureStorage') as { __reset(): void };

const handlers: ((s: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
  if (type === 'change') handlers.push(h);
  return { remove: () => handlers.splice(handlers.indexOf(h) >>> 0, 1) };
}) as never);
const appState = (s: AppStateStatus) => handlers.slice().forEach((h) => h(s));

let wall = Date.UTC(2026, 11, 12, 9, 0, 0);
let mono = 9_000_000;
const pass = (ms: number) => {
  wall += ms;
  mono += ms;
};
beforeEach(() => setClockSource({ wall: () => wall, mono: () => ({ boot: 'v1', ms: mono }) }));
afterEach(() => setClockSource(null));
jest.mock('@/core/guard/clock', () => {
  const real = jest.requireActual('@/core/guard/clock');
  return { ...real, clockIsStrong: true, onClockSet: () => () => {} };
});

let wallet: ReturnType<typeof useWallet> | null = null;
function Harness() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  // As Stack.Protected in src/app/_layout.tsx: the settings screens exist only while unlocked.
  return w.status === 'unlocked' ? <ChangePinScreen /> : null;
}

const OWNER_PIN = '135790';
const OTHER_PIN = '482916';
const OWNER_NEW = '602748';

async function enter(pin: string) {
  for (const d of pin) {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
  await act(async () => {
    await new Promise((r) => setTimeout(r, 120));
  });
}

/** A new install, set up with the owner's PIN and open on 暗証番号の変更. */
async function setUp(autoLockSeconds: number) {
  storage().__reset();
  forgetAddresses();
  jest.clearAllMocks();
  getSettingsStore().set('biometrics', false);
  wallet = null;
  await renderWithTheme(
    <WalletProvider>
      <Harness />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  await act(async () => {
    wallet!.startNewWallet();
    (await wallet!.finishSetup(OWNER_PIN)).commit();
  });
  getLockStore().update(() => ({ autoLockSeconds }));
  await waitFor(() => expect(wallet!.status).toBe('unlocked'));
}

describe('D106: a change-PIN screen left part way takes no PIN of another person', () => {
  afterEach(() => screen.unmount());

  it('the owner types a new PIN twice and walks away; 1 h on screen, then screen off 40 s and back: nothing changes without the owner’s PIN', async () => {
    await setUp(60);
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
    await enter(OWNER_NEW);
    await enter(OWNER_NEW);
    expect(screen.getByText('いまのパスコード')).toBeTruthy();

    // The owner is interrupted. The screen stays on for an hour (no AppState change while it is in front)...
    pass(60 * 60 * 1000);
    await act(async () => {});
    // ...then goes off ('background'), and somebody who knows the phone passcode brings it back 40 s later.
    await act(async () => appState('background'));
    pass(40_000);
    await act(async () => appState('active'));
    expect(wallet!.status).toBe('unlocked');
    // The new PIN was let go as the app was left (audit A4-M7).
    expect(screen.getByText('新しいパスコード')).toBeTruthy();

    // That person sets a PIN of their own as the new one; typed at the last step, it is checked as the current PIN, and is wrong.
    await enter(OTHER_PIN);
    await enter(OTHER_PIN);
    expect(screen.getByText('いまのパスコード')).toBeTruthy();
    await enter(OTHER_PIN);
    expect(screen.getByText('番号がちがいます')).toBeTruthy();
    expect(screen.getByText('いまのパスコード')).toBeTruthy();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalled();

    // The vault still opens with the owner's PIN only (neither the owner's new one nor the other person's).
    await expect(wallet!.checkPin(OWNER_PIN)).resolves.toEqual({ ok: true });
    await expect(wallet!.checkPin(OTHER_PIN)).resolves.toMatchObject({ ok: false, reason: 'wrong' });
    await expect(wallet!.checkPin(OWNER_NEW)).resolves.toMatchObject({ ok: false, reason: 'wrong' });
    await act(async () => wallet!.lock());
    expect(wallet!.status).toBe('locked');
    await expect(wallet!.unlockWithPin(OTHER_PIN)).resolves.toMatchObject({ ok: false });
    const r = await wallet!.unlockWithPin(OWNER_PIN);
    expect(r.ok).toBe(true);
    await act(async () => (r as { ok: true; commit: () => void }).commit());
    expect(wallet!.status).toBe('unlocked');
  });

  it('control: the owner changes the PIN in one go, and the vault then opens with the new one', async () => {
    await setUp(60);
    await enter(OTHER_PIN);
    expect(screen.getByText('もう一度入れてください')).toBeTruthy();
    pass(20_000);
    await enter(OTHER_PIN);
    expect(screen.getByText('いまのパスコード')).toBeTruthy();
    pass(20_000);
    await enter(OWNER_PIN);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800));
    });
    expect(mockToast.show).toHaveBeenCalledWith('パスコードを変えました');
    expect(mockRouter.back).toHaveBeenCalled();
    await expect(wallet!.checkPin(OTHER_PIN)).resolves.toEqual({ ok: true });
    await expect(wallet!.checkPin(OWNER_PIN)).resolves.toMatchObject({ ok: false, reason: 'wrong' });
  });

  it('control: a lock resets the step (「すぐ」: leaving locks, the screen goes, it starts again at the new PIN)', async () => {
    await setUp(0);
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
    await enter(OWNER_NEW);
    expect(screen.getByText('もう一度入れてください')).toBeTruthy();
    await act(async () => appState('background'));
    expect(wallet!.status).toBe('locked');
    expect(screen.queryByText('もう一度入れてください')).toBeNull();
    await act(async () => appState('active'));
    const r = await wallet!.unlockWithPin(OWNER_PIN);
    expect(r.ok).toBe(true);
    await act(async () => (r as { ok: true; commit: () => void }).commit());
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
  });
});
