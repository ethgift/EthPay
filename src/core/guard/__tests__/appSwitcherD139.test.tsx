/**
 * D139 (audit A2-L46): 最近使ったアプリ (the app switcher) kept a picture of EthPay's last screen (the balance, the
 * receive QR, a site) after it locked, for anyone who can open the phone. Now:
 * - Android 13 and later: modules/ethpay-guard tells the system never to take that picture (setRecentsScreenshotEnabled,
 *   API 33), at all times; screenshots and recordings still work (D56). Checked here by its lines: it cannot run.
 * - iOS: the picture is blurred while the wallet is unlocked (expo-screen-capture's app switcher protection), as it
 *   already was while a PIN screen was open; each holds its own key.
 * - Android 12 and below: as before (SECURITY.md).
 */
import { act, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { protect, release, useAppSwitcherCover } from '../protect';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

const mockCalls: string[] = [];
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: jest.fn(async (key: string) => void mockCalls.push(`prevent ${key}`)),
  allowScreenCaptureAsync: jest.fn(async (key: string) => void mockCalls.push(`allow ${key}`)),
  enableAppSwitcherProtectionAsync: jest.fn(async () => void mockCalls.push('switcher on')),
  disableAppSwitcherProtectionAsync: jest.fn(async () => void mockCalls.push('switcher off')),
}));

beforeEach(() => {
  mockCalls.length = 0;
});

/** The root layout's call, with the wallet locked or unlocked as `start`; `setUnlocked` changes it. */
async function mount(start: boolean) {
  const hook = await renderHook(({ unlocked }: { unlocked: boolean }) => useAppSwitcherCover(unlocked), { initialProps: { unlocked: start } });
  setUnlocked = (unlocked) => hook.rerender({ unlocked });
}
let setUnlocked: (on: boolean) => Promise<void> | void = () => {};

describe('D139: iOS blurs the app switcher while the wallet is unlocked', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'ios'));

  it('on when unlocked, off when it locks, on again when unlocked; no screenshot is stopped', async () => {
    await mount(false);
    expect(mockCalls).toEqual([]);
    await act(async () => setUnlocked(true));
    expect(mockCalls).toEqual(['switcher on']);
    await act(async () => setUnlocked(false));
    expect(mockCalls).toEqual(['switcher on', 'switcher off']);
    await act(async () => setUnlocked(true));
    expect(mockCalls).toEqual(['switcher on', 'switcher off', 'switcher on']);
    expect(mockCalls.some((c) => c.startsWith('prevent'))).toBe(false);
    await act(async () => setUnlocked(false));
  });

  it('a PIN screen closing does not take the blur off the unlocked wallet, nor the lock off the PIN screen', async () => {
    await mount(true);
    await act(async () => protect('pin:x'));
    await act(async () => release('pin:x'));
    expect(mockCalls.filter((c) => c.startsWith('switcher'))).toEqual(['switcher on']);
    await act(async () => protect('pin:y'));
    await act(async () => setUnlocked(false));
    expect(mockCalls.filter((c) => c.startsWith('switcher'))).toEqual(['switcher on']);
    await act(async () => release('pin:y'));
    expect(mockCalls.filter((c) => c.startsWith('switcher'))).toEqual(['switcher on', 'switcher off']);
  });
});

describe('D139: Android', () => {
  it('asks nothing of expo-screen-capture (the native guard does it)', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await mount(true);
    expect(mockCalls).toEqual([]);
  });

  it('Android 13+: the native guard turns the picture off when it starts and each time the app comes back', () => {
    const src = readFileSync('modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard/EthpayGuardModule.kt', 'utf8');
    const fn = src.slice(src.indexOf('private fun keepOutOfRecents()'));
    expect(fn.slice(0, fn.indexOf('\n  }\n'))).toMatch(
      /if \(Build\.VERSION\.SDK_INT < 33\) return[\s\S]*appContext\.currentActivity[\s\S]*runOnUiThread[\s\S]*setRecentsScreenshotEnabled\(false\)/,
    );
    const onCreate = src.slice(src.indexOf('OnCreate {'), src.indexOf('OnStartObserving("onClockSet")'));
    expect(onCreate).toContain('keepOutOfRecents()');
    const foreground = src.slice(src.indexOf('OnActivityEntersForeground {'), src.indexOf('OnActivityEntersBackground {'));
    expect(foreground).toContain('keepOutOfRecents()');
    // Not FLAG_SECURE: screenshots stay possible (D56).
    expect(fn.slice(0, fn.indexOf('\n  }\n'))).not.toContain('FLAG_SECURE');
  });

  it('the root layout holds the cover while the wallet is unlocked', () => {
    const layout = readFileSync('src/app/_layout.tsx', 'utf8');
    expect(layout).toContain("useAppSwitcherCover(status === 'unlocked');");
  });
});
