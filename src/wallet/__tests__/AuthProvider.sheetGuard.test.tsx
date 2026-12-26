/**
 * Audit A2-L57: every opening of the PIN sheet holds the one guard key (FLAG_SECURE and other apps' windows kept
 * off). When a sheet closed while the next one's protect() was on its way, its release reached the native side after
 * the next one's protect and took the key away: the next sheet waited for the PIN unguarded. Now no sheet lets the key
 * go while another is on its way; that one lets it go when it closes. (Since D103 the next one waits in line until the
 * one before has its answer, so its protect is called after that one's release.) The native side is a stand-in for
 * EthpayGuardModule.setProtection and applyAll (a map of keys, applied in the order called; each call answered when
 * the test says so, as the main thread's round trip would be).
 * From the audit's PoC (docs/security/poc/2026-12-11/tests/G01-04-code).
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { getSettingsStore } from '@/store/settings';
import { ThemeProvider } from '@/theme';

import { AuthProvider, NEXT_SHEET_MS, useAuthorize } from '../AuthProvider';

type Call = { key: string; secure: boolean; overlays: boolean; answer: () => void };
const mockPending: Call[] = [];
const mockProtections = new Map<string, [boolean, boolean]>();
const mockGuard = {
  setProtection: jest.fn(
    (key: string, secure: boolean, overlays: boolean) =>
      new Promise<void>((answer) => {
        // EthpayGuardModule.setProtection: the key's entry is set, or with (false, false) removed.
        if (secure || overlays) mockProtections.set(key, [secure, overlays]);
        else mockProtections.delete(key);
        mockPending.push({ key, secure, overlays, answer });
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
  confirmWithBiometrics: jest.fn(async () => false),
  checkPin: jest.fn(async () => ({ ok: true as const })),
  biometricSupport: jest.fn(async () => 'none'),
  biometricLabel: jest.fn(async () => '指紋認証'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

// Real timers: the pad's done ring takes 650 ms.
jest.setTimeout(20_000);

/** What applyAll puts on every window. */
const applied = () => {
  const all = [...mockProtections.values()];
  return { secure: all.some(([s]) => s), overlays: all.some(([, o]) => o) };
};
const inFlight = () => mockPending.map((c) => [c.key, c.secure, c.overlays]);
/** The main thread answers every call made so far, in order. */
const answerAll = () =>
  act(async () => {
    while (mockPending.length) mockPending.shift()!.answer();
    await new Promise((r) => setTimeout(r, 0));
  });
const tick = (ms = 0) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

let authorize: ReturnType<typeof useAuthorize> | null = null;
function Grab() {
  const a = useAuthorize();
  useEffect(() => {
    authorize = a;
  });
  return null;
}
async function mount() {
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
}
/** A tap on the dimmed area round the sheet. */
const closeSheet = () => fireEvent.press(screen.getAllByLabelText('閉じる', { includeHiddenElements: true })[0]);

const A_PROMPT = 'A：アドレス帳に登録します。';
// Asked by the app itself (a waiting site transaction whose fee went up), not by a tap: it can start at any moment.
const B_PROMPT = 'B：順番待ちだった dex.example の取引の手数料が上がりました。';

/** Asks B and lets its protect() go out; the main thread has not answered it yet. */
async function askB() {
  const b = { value: null as boolean | null };
  await act(async () => {
    void authorize!(B_PROMPT, undefined, { high: true }).then((v) => (b.value = v));
    await new Promise((r) => setTimeout(r, 0));
  });
  return b;
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  getSettingsStore().set('biometrics', false);
  mockPending.length = 0;
  mockProtections.clear();
  mockGuard.setProtection.mockClear();
});
afterEach(() => jest.restoreAllMocks());

describe('A2-L57: the next PIN sheet keeps the guard', () => {
  // Since D103 (audit A2-L4) B waits in line until A has its answer, and its guard is asked for NEXT_SHEET_MS after
  // that: A's release is called first, B's protect after it, and they are applied in that order.
  it('A closed (scrim) while B waits in line: B waits for the PIN guarded, and lets it go when it closes', async () => {
    await mount();
    let a: boolean | null = null;
    await act(async () => void authorize!(A_PROMPT).then((v) => (a = v)));
    await answerAll();
    const b = await askB();
    // B waits in line: no guard is asked for it yet, and A's sheet is not taken from it.
    expect(inFlight()).toEqual([]);
    expect(screen.getByText(A_PROMPT)).toBeTruthy();
    await closeSheet();
    expect(a).toBe(false);
    await tick(NEXT_SHEET_MS + 50);
    expect(inFlight()).toEqual([
      ['pin:auth-sheet', false, false],
      ['pin:auth-sheet', true, true],
    ]);
    await answerAll();
    await tick(10);
    expect(b.value).toBeNull();
    expect(screen.getByText(B_PROMPT)).toBeTruthy();
    expect(applied()).toEqual({ secure: true, overlays: true });
    await closeSheet();
    await answerAll();
    expect(b.value).toBe(false);
    expect(applied()).toEqual({ secure: false, overlays: false });
  });

  it('A ended by its own done ring: A passed, B guarded', async () => {
    await mount();
    let a: boolean | null = null;
    await act(async () => void authorize!(A_PROMPT).then((v) => (a = v)));
    await answerAll();
    for (const d of '246801') {
      await fireEvent.press(screen.getByRole('button', { name: d }));
    }
    await waitFor(() => expect(screen.getByLabelText('確認しました', { includeHiddenElements: true })).toBeTruthy());
    const b = await askB();
    expect(a).toBeNull();
    await waitFor(() => expect(a).toBe(true), { timeout: 3000 });
    await tick(NEXT_SHEET_MS + 50);
    await answerAll();
    await tick(10);
    expect(b.value).toBeNull();
    expect(screen.getByText(B_PROMPT)).toBeTruthy();
    expect(applied()).toEqual({ secure: true, overlays: true });
  });

  it('A closed, and tapped again as it slides away while B’s guard is on its way: B guarded', async () => {
    await mount();
    await act(async () => void authorize!(A_PROMPT));
    await answerAll();
    // A's sheet on its way up. Closed before its first frame, it would have nowhere to slide and go at once.
    await tick(50);
    // From here A's sheet stays where the close leaves it: no frame runs until the second tap has been made, however
    // slow the run.
    const frames = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 0);
    // The dimmed area round A's sheet: it stays while the sheet slides away.
    const scrim = screen.getAllByLabelText('閉じる', { includeHiddenElements: true })[0];
    const b = await askB();
    await fireEvent.press(scrim);
    await tick(NEXT_SHEET_MS + 50);
    expect(inFlight()).toEqual([
      ['pin:auth-sheet', false, false],
      ['pin:auth-sheet', true, true],
    ]);
    // A second tap on A's sheet, still sliding away, closes nothing more. The sheet must still be there: a press on
    // an element already gone is skipped without a word, and the case would pass without the fix.
    expect(scrim).toBeOnTheScreen();
    await fireEvent.press(scrim);
    frames.mockRestore();
    await answerAll();
    await tick(10);
    expect(b.value).toBeNull();
    expect(screen.getByText(B_PROMPT)).toBeTruthy();
    expect(applied()).toEqual({ secure: true, overlays: true });
  });

  it('control: A closed before B asks: the key goes, then B takes it again', async () => {
    await mount();
    await act(async () => void authorize!(A_PROMPT));
    await answerAll();
    await closeSheet();
    await answerAll();
    expect(applied()).toEqual({ secure: false, overlays: false });
    await act(async () => void authorize!(B_PROMPT, undefined, { high: true }));
    await tick(NEXT_SHEET_MS + 50);
    await answerAll();
    expect(screen.getByText(B_PROMPT)).toBeTruthy();
    expect(mockProtections.get('pin:auth-sheet')).toEqual([true, true]);
  });
});
