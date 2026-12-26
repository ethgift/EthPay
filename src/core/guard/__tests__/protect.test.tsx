/**
 * Audit R2-M4 (docs/security/AUDIT_2026-12-09_ROUND2.md): the PIN could be taken from screenshots and screen
 * recording. Every screen and sheet that takes the PIN now keeps itself out of captures (FLAG_SECURE on
 * Android, blanking and the app switcher blur on iOS), each under its own key so that one leaving does not
 * undo another (accessibility-secrets.md §7).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform } from 'react-native';

import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import LockScreen from '@/app/lock';
import ChangePinScreen from '@/app/settings/pin';
import { renderWithTheme } from '@/test/render';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';

import { protect, release, useProtectedSurface } from '../protect';

// What the system was told, in order.
const mockCalls: string[] = [];
let mockHold: Promise<void> | null = null;
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: jest.fn(async (key: string) => {
    if (mockHold) await mockHold;
    mockCalls.push(`prevent ${key}`);
  }),
  allowScreenCaptureAsync: jest.fn(async (key: string) => void mockCalls.push(`allow ${key}`)),
  enableAppSwitcherProtectionAsync: jest.fn(async () => void mockCalls.push('switcher on')),
  disableAppSwitcherProtectionAsync: jest.fn(async () => void mockCalls.push('switcher off')),
}));

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
let mockBiometricsPass = false;
const mockWallet = {
  biometricsOn: () => false,
  waitMs: async () => 0,
  unlockWithBiometrics: async () => ({ ok: false }),
  unlockWithPin: async () => ({ ok: false, waitMs: 0 }),
  hasPending: () => true,
  finishSetup: async () => ({ ok: true }),
  checkPin: async () => ({ ok: false, waitMs: 0 }),
  changePin: async () => {},
  confirmWithBiometrics: async () => mockBiometricsPass,
  lockCount: () => 0,
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

beforeEach(() => {
  mockCalls.length = 0;
  mockHold = null;
  mockBiometricsPass = false;
});

const keyed = (verb: string, name: string) => mockCalls.filter((c) => c.startsWith(`${verb} ${name}:`));

describe('R2-M4: the screens that take the PIN keep out of captures', () => {
  it.each([
    ['lock', LockScreen],
    ['pin-setup', PinSetupScreen],
    ['settings/pin', ChangePinScreen],
  ])('%s turns the guard on while it is open, and off when it closes', async (_name, Screen) => {
    await renderWithTheme(<Screen />);
    await act(async () => {});
    expect(keyed('prevent', 'pin')).toHaveLength(1);
    expect(keyed('allow', 'pin')).toHaveLength(0);
    await screen.unmount();
    expect(keyed('allow', 'pin')).toEqual(keyed('prevent', 'pin').map((c) => c.replace('prevent', 'allow')));
  });

  it('two screens hold their own keys: one closing does not turn it off for the other', async () => {
    let setSecond: (on: boolean) => void = () => {};
    function Surface() {
      useProtectedSurface('words');
      return null;
    }
    function Two() {
      const [second, set] = useState(true);
      setSecond = set;
      return (
        <>
          <Surface />
          {second ? <Surface /> : null}
        </>
      );
    }
    await renderWithTheme(<Two />);
    await act(async () => {});
    const [a, b] = keyed('prevent', 'words');
    expect(a).not.toEqual(b);
    await act(async () => setSecond(false));
    // Only the second one's key is let go.
    expect(keyed('allow', 'words')).toEqual([b.replace('prevent', 'allow')]);
  });
});

describe('R2-M4: the PIN sheet', () => {
  it('turns the guard on before the sheet is made (its window copies the flag only then), and off when it closes', async () => {
    let authorize: ((p: string) => Promise<boolean>) | null = null;
    function Grab() {
      authorize = useAuthorize();
      return null;
    }
    await renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    let release!: () => void;
    mockHold = new Promise<void>((r) => (release = r));
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = authorize!('サイトの依頼を確認します。');
    });
    // The system has not yet said the guard is on: no sheet yet.
    expect(screen.queryByText('サイトの依頼を確認します。')).toBeNull();
    await act(async () => release());
    // (Jest runs as iOS: the app switcher's picture is blurred too.)
    expect(mockCalls).toEqual(['prevent pin:auth-sheet', 'switcher on']);
    expect(screen.getByText('サイトの依頼を確認します。')).toBeTruthy();
    // Closed without the PIN (the scrim): the answer is no, and the guard comes off.
    await act(async () => {
      fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true }));
    });
    await expect(answer).resolves.toBe(false);
    expect(mockCalls).toEqual(['prevent pin:auth-sheet', 'switcher on', 'allow pin:auth-sheet', 'switcher off']);
  });

  it('with biometrics passing, no sheet and no guard', async () => {
    mockBiometricsPass = true;
    let authorize: ((p: string) => Promise<boolean>) | null = null;
    function Grab() {
      authorize = useAuthorize();
      return null;
    }
    await renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    let ok = false;
    await act(async () => {
      ok = await authorize!('x');
    });
    expect(ok).toBe(true);
    expect(mockCalls).toEqual([]);
  });
});

describe('protect / release', () => {
  it('on iOS, the app switcher blur stays on until the last guard is let go', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    await protect('pin:a');
    await protect('words:b');
    await release('pin:a');
    expect(mockCalls).toEqual(['prevent pin:a', 'switcher on', 'prevent words:b', 'allow pin:a']);
    await release('words:b');
    expect(mockCalls.slice(-2)).toEqual(['allow words:b', 'switcher off']);
  });

  it('on Android, only the capture flag (FLAG_SECURE also blanks the app switcher picture)', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await protect('pin:a');
    await release('pin:a');
    expect(mockCalls).toEqual(['prevent pin:a', 'allow pin:a']);
  });
});
