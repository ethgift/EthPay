/**
 * The first-run import screen lets what was typed go by the time away on the clock nobody can set too, not only by
 * the phone's clock (audit A2-L26; from the PoC docs/security/poc/2026-12-11/tests/F13-02-code). The real
 * WalletProvider (first run: no vault, status 'new') and the real ImportScreen are drawn in one tree, and both get
 * the same AppState changes. Two clocks are moved apart:
 *  - the phone's clock: Date.now() and the clock source's `wall` (what a person can set in Settings),
 *  - the clock nobody can set: the clock source's `mono` (modules/ethpay-guard in the app).
 * At status 'new' the auto-lock has nothing to lock, so the screen's own check is all that lets the words go.
 *
 * Only platform edges are replaced (secure storage -> memory, no biometrics, router, camera, clipboard, the
 * accessibility guard, the auth sheet). Words and keys are made at run time and never printed.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { safeClockNow, setClockSource } from '@/core/guard/clock';
import { gap } from '@/core/guard/stamp';
import { generateMnemonic } from '@/core/wallet/mnemonic';
import { getSettingsStore } from '@/store/settings';
import { shownField, typeOnKeys, wholeKey } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';
import ImportScreen from '@/wallet/screens/ImportScreen';
import { useWallet, WalletProvider } from '@/wallet/WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  return { secureStorage: memoryStorage() };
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
const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useIsFocused: () => true, usePreventRemove: () => {}, Stack: { Screen: () => null } }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => ''), setStringAsync: jest.fn(async () => {}) }));
jest.mock('expo-camera', () => {
  const { View } = jest.requireActual('react-native');
  return { CameraView: (props: object) => <View testID="camera" {...props} />, useCameraPermissions: () => [{ granted: true }, jest.fn()] };
});
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: false, assistOn: false, untrusted: [] }),
  useStrictGuard: () => false,
  serviceNames: () => '',
  openAccessibilitySettings: async () => {},
}));

// AppState: every listener (the provider's and the screen's) gets every change, as on the phone.
const listeners = new Set<(s: AppStateStatus) => void>();
const emit = (s: AppStateStatus) =>
  act(async () => {
    for (const h of [...listeners]) h(s);
  });

// The two clocks: both run with real time; each can be shifted on its own.
const realNow = Date.now.bind(Date);
const t0 = realNow();
let wallShift = 0;
let monoShift = 0;
const wallNow = () => realNow() + wallShift;
const monoNow = () => 5_000_000 + (realNow() - t0) + monoShift;
beforeAll(() => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
    if (type === 'change') listeners.add(h);
    return { remove: () => listeners.delete(h) };
  }) as never);
  jest.spyOn(Date, 'now').mockImplementation(wallNow);
  setClockSource({ wall: wallNow, mono: () => ({ boot: 'a1', ms: monoNow() }) });
});
afterAll(() => {
  setClockSource(null);
  jest.restoreAllMocks();
});

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}

const MIN = 60_000;

async function firstRunImport() {
  wallet = null;
  await renderWithTheme(
    <WalletProvider>
      <Probe />
      <ImportScreen />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  expect(getSettingsStore().get('autoLockSeconds')).toBe(60); // the default
}

async function typeElevenWords() {
  const typed = generateMnemonic(12).split(' ').slice(0, 11);
  await typeOnKeys(`${typed.join(' ')} `);
  expect(screen.getByRole('button', { name: '11番目の言葉を入れ直す' })).toBeTruthy();
  return typed;
}

/** Leaves; `realMs` really go by; the phone's clock moves by realMs + setBy; comes back. */
async function away(realMs: number, setBy: number) {
  const left = safeClockNow()!;
  await emit('background');
  monoShift += realMs;
  wallShift += realMs + setBy;
  await emit('active');
  const back = safeClockNow()!;
  return gap(left, back);
}

const wordsShown = (typed: string[]) => typed.every((w) => screen.queryAllByText(w).length > 0);
const wordsGone = (typed: string[]) =>
  typed.every((w) => screen.queryAllByText(w).length === 0) && screen.queryByRole('button', { name: /番目の言葉を入れ直す/ }) === null;

describe('ImportScreen on the first run: the time away on the clock nobody can set (audit A2-L26)', () => {
  beforeEach(() => {
    listeners.clear();
  });

  it('20 min away with the clock set back 19.5 min: the provider stays new, and the 11 typed words go', async () => {
    await firstRunImport();
    const typed = await typeElevenWords();
    // Both the provider's auto-lock and the screen's own check are listening.
    expect(listeners.size).toBeGreaterThanOrEqual(2);
    const g = await away(20 * MIN, -19.5 * MIN);
    expect(g.moved).toBe(true);
    expect(g.ms).toBeGreaterThanOrEqual(20 * MIN);
    // Nothing to lock on the first run: the screen's own check is what lets them go.
    expect(wallet!.status).toBe('new');
    expect(wordsGone(typed)).toBe(true);
  });

  it('the private key typed on the first run goes too, and 「表示」 shows nothing', async () => {
    await firstRunImport();
    await fireEvent.press(screen.getByText('秘密鍵'));
    const key = bytesToHex(randomBytes(32));
    await typeOnKeys(key);
    expect(shownField('秘密鍵').props.value === key).toBe(true);
    await away(20 * MIN, -19.5 * MIN);
    expect(wallet!.status).toBe('new');
    // Compared, not shown: a failure must not print the key.
    expect(shownField('秘密鍵').props.value === '').toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: '秘密鍵を表示する' }));
    expect(wholeKey().read === '').toBe(true);
    expect(wholeKey().lines.length === 0).toBe(true);
  });

  it('the same 20 minutes with the clock untouched lets the words go, as before', async () => {
    await firstRunImport();
    const typed = await typeElevenWords();
    await away(20 * MIN, 0);
    expect(wordsGone(typed)).toBe(true);
  });

  it('wherever the clock is set back to, 20 minutes away lets them go', async () => {
    await firstRunImport();
    let typed = await typeElevenWords();
    await away(20 * MIN, -20.5 * MIN); // the phone's clock says -30 s
    expect(wordsGone(typed)).toBe(true);
    typed = await typeElevenWords();
    await away(20 * MIN, -(20 * MIN - 61_000)); // the phone's clock says 61 s
    expect(wordsGone(typed)).toBe(true);
    typed = await typeElevenWords();
    await away(20 * MIN, -(20 * MIN - 55_000)); // the phone's clock says 55 s
    expect(wordsGone(typed)).toBe(true);
  });

  it('a short time away with the clock untouched keeps the words, as before (D51)', async () => {
    await firstRunImport();
    const typed = await typeElevenWords();
    await away(55_000, 0);
    expect(wallet!.status).toBe('new');
    expect(wordsShown(typed)).toBe(true);
    expect(screen.getByRole('button', { name: '11番目の言葉を入れ直す' })).toBeTruthy();
  });
});
