/**
 * Audit A4, C289: the パスワード認証 sheet stayed over a send when the app was left (the home button, the power button).
 * Within the auto-lock time the owner came back to a PIN pad, took it for the lock screen, and the PIN sent what
 * somebody else had prepared. Leaving the app now answers the question no. The fee question the app asks by itself
 * (a site's request that waited) is asked again instead. Real AuthProvider, BottomSheet and PinPad.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { getSettingsStore } from '@/store/settings';

import { AuthProvider, useAuthorize } from '../AuthProvider';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
let mockPrompt: ((ok: boolean) => void) | null = null;
const mockWallet = {
  confirmWithBiometrics: jest.fn((_p: string) => new Promise<boolean>((r) => (mockPrompt = r))),
  checkPin: jest.fn(async () => ({ ok: true, waitMs: 0 })),
  biometricSupport: jest.fn(async () => 'none'),
  biometricLabel: jest.fn(async () => ''),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const SEND = '50,000 JPYC を送金します。';
const FEE = '手数料が上がりました。このまま送りますか？';

let listeners: ((s: AppStateStatus) => void)[] = [];
let now: AppStateStatus = 'active';
const before = Object.getOwnPropertyDescriptor(AppState, 'currentState');
const to = (s: AppStateStatus) =>
  act(async () => {
    now = s;
    for (const l of [...listeners]) l(s);
    await new Promise((r) => setTimeout(r, 30));
  });

let authorize: ReturnType<typeof useAuthorize> | null = null;
function Grab() {
  const a = useAuthorize();
  useEffect(() => {
    authorize = a;
  });
  return null;
}
async function ask(...args: Parameters<ReturnType<typeof useAuthorize>>) {
  const got: { v: boolean | null } = { v: null };
  await act(async () => {
    void authorize!(...args).then((v) => (got.v = v));
    await new Promise((r) => setTimeout(r, 30));
  });
  return got;
}
const bio = (ok: boolean) =>
  act(async () => {
    mockPrompt?.(ok);
    await new Promise((r) => setTimeout(r, 30));
  });
const pad = (q: string) => screen.queryByText(q);

beforeEach(async () => {
  now = 'active';
  listeners = [];
  Object.defineProperty(AppState, 'currentState', { get: () => now, configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
    listeners.push(l as (s: AppStateStatus) => void);
    return { remove: () => void (listeners = listeners.filter((x) => x !== l)) } as ReturnType<typeof AppState.addEventListener>;
  });
  getSettingsStore().set('biometrics', false);
  await renderWithTheme(
    <AuthProvider>
      <Grab />
    </AuthProvider>,
  );
});
afterEach(() => {
  jest.restoreAllMocks();
  if (before) Object.defineProperty(AppState, 'currentState', before);
});

it('leaving the app answers the open question no: nothing is on the screen as the owner comes back', async () => {
  const got = await ask(SEND, undefined, { high: true });
  await bio(false);
  expect(pad(SEND)).toBeTruthy();
  // Face ID, or the notification shade: not left.
  await to('inactive');
  expect(got.v).toBeNull();
  await to('background');
  expect(got.v).toBe(false);
  await to('active');
  await waitFor(() => expect(pad(SEND)).toBeNull(), { timeout: 3000 });
});

it('Face ID / the fingerprint ended by leaving: no PIN sheet in its place, neither then nor on the way back', async () => {
  const got = await ask(SEND, undefined, { high: true });
  await to('background');
  await to('active');
  await bio(false);
  expect(got.v).toBe(false);
  expect(pad(SEND)).toBeNull();
  // The next one is asked as always.
  await ask(SEND, undefined, { high: true });
  await bio(false);
  expect(pad(SEND)).toBeTruthy();
});

it('the fee question of a site\'s request is asked again, and only an answer ends it', async () => {
  const got = await ask(FEE, undefined, { high: true, sheetFirst: true, stillWanted: () => true });
  expect(pad(FEE)).toBeTruthy();
  await to('background');
  expect(got.v).toBeNull();
  await to('active');
  await waitFor(() => expect(pad(FEE)).toBeTruthy());
  for (const d of '582046') await fireEvent.press(screen.getByRole('button', { name: d }));
  await waitFor(() => expect(got.v).toBe(true), { timeout: 5000 });
});

it('the fee question of a request that ended meanwhile is not asked again', async () => {
  let live = true;
  const got = await ask(FEE, undefined, { high: true, sheetFirst: true, stillWanted: () => live });
  await to('background');
  live = false;
  await to('active');
  expect(got.v).toBe(false);
});
