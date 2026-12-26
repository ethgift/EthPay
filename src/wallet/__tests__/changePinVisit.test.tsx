/**
 * settings/pin from パスコードを変える (the owner, 2026-12-26: asked once, at the door): the new PIN twice and it is changed,
 * without the current one, for a minute from the confirmation. After it, or once the red band was up (D163), it is asked
 * once more right before the change; once the app is left, the screen is the one for whoever confirmed nothing (D106).
 *
 * The real AuthProvider, authGate, ChangePinScreen and PinPad; the wallet asks the real gate for its leave.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';

import ChangePinScreen from '@/app/settings/pin';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

import { setA11yReader } from '../a11yGuard';
import { beginPasscodeVisit, clearGrants, consumePasscode, grant, VISIT_MS } from '../authGate';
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
let mockMs = 1_000;
jest.mock('@/core/guard/clock', () => ({ ...jest.requireActual('@/core/guard/clock'), monotonicNow: () => ({ boot: 'run-1', ms: mockMs }) }));
const mockSaved = jest.fn();
const mockWallet = {
  status: 'unlocked',
  mode: 'app',
  checkPin: jest.fn(async (_pin: string) => ({ ok: true })),
  changePin: jest.fn(async (pin: string) => {
    consumePasscode('passcode.change');
    mockSaved(pin);
  }),
  confirmWithBiometrics: jest.fn(async (_p: string) => true),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };
const reader = (services: (typeof UNKNOWN)[]) => () => ({ checked: true, sdk: 35, screenReader: false, services });
const NEW = '730561';
const SAYS = 'パスコードを変えます。';

const heard = new Set<(s: AppStateStatus) => void>();
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** The pad on top: the sheet's, once it is up. */
async function enter(pin: string) {
  for (const d of pin) await act(async () => void fireEvent.press(screen.getAllByRole('button', { name: d }).at(-1)!));
  await wait(120);
}
const press = async (name: string) => {
  await act(async () => void fireEvent.press(screen.getAllByRole('button', { name }).at(-1)!));
  await wait(80);
};
const draw = async () => {
  grant('passcode.open');
  beginPasscodeVisit();
  await renderWithTheme(
    <AuthProvider>
      <ChangePinScreen />
    </AuthProvider>,
  );
  await wait(20);
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, f: (s: AppStateStatus) => void) => {
    if (type === 'change') heard.add(f);
    return { remove: () => void heard.delete(f) };
  }) as never);
  getSettingsStore().set('biometrics', true);
  setA11yReader(reader([]));
  mockMs = 1_000;
  clearGrants();
});
afterEach(async () => {
  if (mockSaved.mock.calls.length) await wait(700);
  setA11yReader(null);
  jest.restoreAllMocks();
});

it('the new PIN twice, and it is changed: nothing more is asked, not the current one either', async () => {
  await draw();
  await enter(NEW);
  await enter(NEW);
  expect(mockSaved.mock.calls).toEqual([[NEW]]);
  expect(mockWallet.checkPin).not.toHaveBeenCalled();
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  await wait(700);
  expect(mockToast.show).toHaveBeenCalledWith('パスコードを変えました');
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

it('the minute passes while it is typed: asked once, in a sheet that says what it does, and what was typed is used', async () => {
  await draw();
  await enter(NEW);
  mockMs += VISIT_MS;
  await enter(NEW);
  expect(mockSaved).not.toHaveBeenCalled();
  expect(screen.getByText(SAYS)).toBeTruthy();
  // Face ID / the fingerprint does not answer before it is read (audit A4-M7).
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
  await enter('482913');
  expect(mockWallet.checkPin.mock.calls).toEqual([['482913']]);
  await wait(700);
  expect(mockSaved.mock.calls).toEqual([[NEW]]);
});

it('that question closed: nothing is changed, and it starts again', async () => {
  await draw();
  await enter(NEW);
  mockMs += VISIT_MS;
  await enter(NEW);
  await act(async () => void fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true })));
  await wait(80);
  await wait(100);
  expect(mockSaved).not.toHaveBeenCalled();
  expect(screen.getByText('新しいパスコード')).toBeTruthy();
});

it('the red band up at any moment of it: Face ID / the fingerprint is asked at the change (D163)', async () => {
  await draw();
  await enter(NEW);
  await act(async () => setA11yReader(reader([UNKNOWN])));
  await enter(NEW);
  expect(mockSaved).not.toHaveBeenCalled();
  expect(mockWallet.checkPin).not.toHaveBeenCalled();
  expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
  await press('もう一度');
  expect(mockWallet.confirmWithBiometrics).toHaveBeenCalledWith(SAYS);
  expect(mockSaved.mock.calls).toEqual([[NEW]]);
});

it('the app is left: what was typed goes, and the current PIN is asked for at the end again (D106)', async () => {
  await draw();
  await enter(NEW);
  await act(async () => {
    clearGrants(); // as WalletProvider does
    heard.forEach((f) => f('background'));
    heard.forEach((f) => f('active'));
  });
  expect(screen.getByText('新しいパスコード')).toBeTruthy();
  await enter(NEW);
  await enter(NEW);
  expect(screen.getByText('いまのパスコード')).toBeTruthy();
  expect(mockSaved).not.toHaveBeenCalled();
  await enter('482913');
  expect(mockWallet.checkPin.mock.calls).toEqual([['482913']]);
  expect(mockSaved.mock.calls).toEqual([[NEW]]);
});
