/**
 * D163 (audit A3-L5, docs/security/AUDIT_2026-12-13.md): while the red band is up (the strict guard: an accessibility
 * service the app does not know is on), 暗証番号の変更 went through with the current PIN alone, so a service that had
 * read the PIN could set one of its own. Now, after the current PIN, Face ID / the fingerprint is asked as well (D94's
 * big confirmation: the real AuthProvider with `high`); without one it cannot be done (「いまはできません」). Without the
 * red band nothing changes.
 *
 * The real AuthProvider, ChangePinScreen and PinPad; the wallet, router, toast and screen capture replaced.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import ChangePinScreen from '@/app/settings/pin';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

import { setA11yReader } from '../a11yGuard';
import { AuthProvider } from '../AuthProvider';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => mockToast }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  status: 'unlocked',
  checkPin: jest.fn(async (_pin: string): Promise<{ ok: true } | { ok: false; reason: 'wrong' | 'wait'; waitMs: number }> => ({ ok: true })),
  changePin: jest.fn(async (_pin: string) => {}),
  confirmWithBiometrics: jest.fn(async (_p: string) => true),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };
const CURRENT = '482913';
const NEW = '730561';
const PROMPT = 'パスコードを変えます。';

async function enter(pin: string) {
  for (const d of pin) {
    await act(async () => {
      fireEvent.press(screen.getAllByRole('button', { name: d })[0]);
    });
  }
  await act(async () => {
    await new Promise((r) => setTimeout(r, 120));
  });
}
const press = (name: string) =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await new Promise((r) => setTimeout(r, 60));
  });
async function ring() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 700));
  });
}

async function toCurrentStep() {
  await renderWithTheme(
    <AuthProvider>
      <ChangePinScreen />
    </AuthProvider>,
  );
  await enter(NEW);
  await enter(NEW);
  expect(screen.getByText('いまのパスコード')).toBeTruthy();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  getSettingsStore().set('biometrics', true);
  mockWallet.checkPin.mockImplementation(async () => ({ ok: true }));
  // As the real one: false without asking anything while biometric unlock is off.
  mockWallet.confirmWithBiometrics.mockImplementation(async () => getSettingsStore().get('biometrics'));
});
afterEach(async () => {
  if (mockWallet.changePin.mock.calls.length) await ring();
  setA11yReader(null);
  jest.restoreAllMocks();
});

describe('the red band up', () => {
  beforeEach(() => setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [UNKNOWN] })));

  it('after the current PIN, Face ID / the fingerprint is asked; the PIN is changed only once it passes', async () => {
    await toCurrentStep();
    const order: string[] = [];
    mockWallet.checkPin.mockImplementationOnce(async () => (order.push('pin'), { ok: true }));
    mockWallet.confirmWithBiometrics.mockImplementationOnce(async () => (order.push('bio'), true));
    mockWallet.changePin.mockImplementationOnce(async () => void order.push('change'));
    await enter(CURRENT);
    expect(mockWallet.checkPin).toHaveBeenCalledWith(CURRENT);
    expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(PROMPT);
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
    expect(order).toEqual(['pin', 'bio', 'change']);
    await ring();
    expect(mockToast.show).toHaveBeenCalledWith('パスコードを変えました');
  });

  it('the phone’s prompt cancelled: the PIN is not let do it; Face ID / the fingerprint again (もう一度) is the only way', async () => {
    await toCurrentStep();
    mockWallet.confirmWithBiometrics.mockResolvedValueOnce(false);
    await enter(CURRENT);
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
    expect(screen.getByText('画面を読めるアプリ「Auto Tap」が有効なので、パスコードは使えません。')).toBeTruthy();
    mockWallet.confirmWithBiometrics.mockResolvedValueOnce(true);
    await press('もう一度');
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
  });

  it('without Face ID / the fingerprint: 「いまはできません」, nothing is changed, and the screen starts again from the new PIN', async () => {
    getSettingsStore().set('biometrics', false);
    await toCurrentStep();
    await enter(CURRENT);
    expect(mockWallet.checkPin).toHaveBeenCalledWith(CURRENT);
    expect(screen.getByText('いまはできません')).toBeTruthy();
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    // The pad waits under the sheet until it is closed; the new PIN held is then dropped (review of D163).
    await press('閉じる');
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
    await ring();
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('the biometric step not given: the PIN the service chose is not kept for another try (review of D163)', async () => {
    await toCurrentStep();
    mockWallet.confirmWithBiometrics.mockResolvedValueOnce(false);
    await enter(CURRENT);
    // The sheet's やめる (the screen has one of its own, which would leave it).
    await act(async () => {
      const all = screen.getAllByRole('button', { name: 'やめる' });
      fireEvent.press(all[all.length - 1]);
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(screen.getByText('新しいパスコード')).toBeTruthy();
    // Biometrics now pass, but the current PIN typed again does not reach a change: it is taken as a new PIN to set.
    mockWallet.confirmWithBiometrics.mockResolvedValue(true);
    await enter(CURRENT);
    expect(screen.getByText('もう一度入れてください')).toBeTruthy();
    expect(mockWallet.changePin).not.toHaveBeenCalled();
  });

  it('a wrong current PIN asks nothing of the phone', async () => {
    await toCurrentStep();
    mockWallet.checkPin.mockResolvedValueOnce({ ok: false, reason: 'wrong', waitMs: 0 });
    await enter('964273');
    expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
    expect(mockWallet.changePin).not.toHaveBeenCalled();
  });

  it('outside an AuthProvider (never in the app) it is refused, not let through', async () => {
    await renderWithTheme(<ChangePinScreen />);
    await enter(NEW);
    await enter(NEW);
    await enter(CURRENT);
    expect(mockWallet.changePin).not.toHaveBeenCalled();
  });
});

describe('the red band down', () => {
  beforeEach(() => setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] })));

  it('the current PIN alone changes it, as before', async () => {
    await toCurrentStep();
    await enter(CURRENT);
    expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
  });
});

describe('the red band seen while the screen is open (review of D163)', () => {
  const strictReader = () => ({ checked: true, sdk: 35, screenReader: false, services: [UNKNOWN] });
  const cleanReader = () => ({ checked: true, sdk: 35, screenReader: false, services: [] });

  it('the service turns itself off while the current PIN is checked: Face ID / the fingerprint is still asked', async () => {
    setA11yReader(strictReader);
    await toCurrentStep();
    mockWallet.checkPin.mockImplementationOnce(async () => {
      setA11yReader(cleanReader); // disableSelf() while checkPin runs
      return { ok: true };
    });
    mockWallet.confirmWithBiometrics.mockResolvedValueOnce(false);
    await enter(CURRENT);
    expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(PROMPT);
    expect(mockWallet.changePin).not.toHaveBeenCalled();
  });

  it('on at the opening only, off before any PIN: still asked', async () => {
    setA11yReader(strictReader);
    await renderWithTheme(
      <AuthProvider>
        <ChangePinScreen />
      </AuthProvider>,
    );
    await act(async () => setA11yReader(cleanReader));
    await enter(NEW);
    await enter(NEW);
    await enter(CURRENT);
    expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(PROMPT);
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
  });

  it('on for a moment between two steps: still asked', async () => {
    setA11yReader(cleanReader);
    await renderWithTheme(
      <AuthProvider>
        <ChangePinScreen />
      </AuthProvider>,
    );
    await enter(NEW);
    await act(async () => {
      setA11yReader(strictReader);
      setA11yReader(cleanReader);
    });
    await enter(NEW);
    await enter(CURRENT);
    expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(PROMPT);
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
  });

  it('never on: the current PIN alone, as before', async () => {
    setA11yReader(cleanReader);
    await toCurrentStep();
    await enter(CURRENT);
    expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
  });
});
