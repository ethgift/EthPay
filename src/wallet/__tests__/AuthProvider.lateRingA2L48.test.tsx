/**
 * A2-L48, cross-lane review: when the app's screen is made anew (Android), the old AuthProvider and the new one share
 * the PIN sheet's guard key. A PIN pad's done ring (650 ms) in the old one could still fire after the new one's sheet
 * took the key, and its finish let the key go under that sheet: FLAG_SECURE and the overlay guard were off while the new
 * sheet's PIN pad was up. Now a provider lets the key go only while it was the last to take it.
 * Real: AuthProvider, BottomSheet, PinPad (its 50 ms wait and 650 ms ring), protect.ts. Stand-ins: one wallet per tree
 * (a context, as in relaunchFeeAskA2L48.test.tsx), and the native guard, which keeps a map of keys as
 * EthpayGuardModule.setProtection does ((false, false) removes the key).
 */
import { act, fireEvent, render } from '@testing-library/react-native';
import { useEffect, type Context, type ReactElement, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { getSettingsStore } from '@/store/settings';
import { ThemeProvider } from '@/theme';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockLog: { key: string; on: boolean }[] = [];
const mockMap = new Map<string, [boolean, boolean]>();
const mockGuard = {
  setProtection: jest.fn(async (key: string, secure: boolean, overlays: boolean) => {
    if (secure || overlays) mockMap.set(key, [secure, overlays]);
    else mockMap.delete(key);
    mockLog.push({ key, on: secure || overlays });
  }),
  reportsObscuredTouches: () => true,
  addListener: jest.fn(() => ({ remove: () => {} })),
  monotonicNow: () => ({ boot: 'a1', ms: performance.now() }),
};
jest.mock('../../../modules/ethpay-guard', () => ({
  __esModule: true,
  get default() {
    return mockGuard;
  },
}));
jest.mock('@/wallet/WalletProvider', () => {
  const React = jest.requireActual('react');
  const Ctx = React.createContext(null);
  return { __esModule: true, useWallet: () => React.useContext(Ctx), mockWalletCtx: Ctx };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const { mockWalletCtx } = jest.requireMock('@/wallet/WalletProvider') as { mockWalletCtx: Context<unknown> };

const SHEET_KEY = 'pin:auth-sheet';
jest.setTimeout(20_000);

function makeWallet() {
  return {
    status: 'unlocked' as const,
    confirmWithBiometrics: jest.fn(async () => false),
    checkPin: jest.fn(async () => ({ ok: true, waitMs: 0 })),
    biometricSupport: jest.fn(async () => 'none'),
    biometricLabel: jest.fn(async () => '指紋'),
  };
}
type Wallet = ReturnType<typeof makeWallet>;
type Auth = ReturnType<typeof useAuthorize>;
const auths: Record<string, Auth> = {};
function Grab({ name }: { name: string }) {
  const a = useAuthorize();
  useEffect(() => {
    auths[name] = a;
  });
  return null;
}
function Tree({ w, name }: { w: Wallet; name: string }) {
  return (
    <mockWalletCtx.Provider value={w}>
      <AuthProvider>
        <Grab name={name} />
      </AuthProvider>
    </mockWalletCtx.Provider>
  );
}
function Themed({ children }: { children: ReactNode }) {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider initialPreference="light">{children}</ThemeProvider>
    </GestureHandlerRootView>
  );
}
const mount = (ui: ReactElement) => render(ui, { wrapper: Themed });
type RenderResult = Awaited<ReturnType<typeof mount>>;
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const track = (p: Promise<boolean>) => {
  const got: { v: boolean | null } = { v: null };
  void p.then((v) => (got.v = v));
  return got;
};
const keyOn = () => mockMap.has(SHEET_KEY);
const sheetLog = () => mockLog.filter((l) => l.key === SHEET_KEY).map((l) => (l.on ? 'on' : 'off'));

/** Opens a sheet in the named tree; returns its answer tracker once the sheet is drawn. */
async function ask(t: RenderResult, name: string, text: string) {
  let p: Promise<boolean> | null = null;
  await act(async () => {
    p = auths[name](text, undefined, { high: true });
  });
  expect(t.getByText(text)).toBeTruthy();
  return track(p!);
}
/** Types a PIN into that tree's pad (the stand-in wallet takes any), and lets the 50 ms wait pass: the ring runs. */
async function typeIntoRing(t: RenderResult) {
  for (const d of '111111') {
    await fireEvent.press(t.getByRole('button', { name: d }));
  }
  await wait(120);
  expect(t.getByLabelText('確認しました')).toBeTruthy();
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
  getSettingsStore().set('biometrics', false);
  mockLog.length = 0;
  mockMap.clear();
  for (const k of Object.keys(auths)) delete auths[k];
});
afterEach(() => {
  jest.restoreAllMocks();
});

describe("A2-L48: a PIN pad's late done ring never takes the key off another provider's sheet (cross-lane review)", () => {
  it('the old screen goes during its ring, then the new one opens its sheet: the key stays on under it', async () => {
    const oldW = makeWallet();
    const t1 = await mount(<Tree w={oldW} name="old" />);
    const a = await ask(t1, 'old', 'A の確認');
    expect(keyOn()).toBe(true);
    await typeIntoRing(t1);
    expect(oldW.checkPin).toHaveBeenCalledTimes(1);
    const t2 = await mount(<Tree w={makeWallet()} name="new" />);
    await t1.unmount();
    await wait(10);
    expect(a.v).toBe(false);
    // The old one let the key go as it went (it was the last to take it).
    expect(keyOn()).toBe(false);
    const b = await ask(t2, 'new', 'B の確認');
    expect(keyOn()).toBe(true);
    // The old ring has ended meanwhile.
    await wait(800);
    expect(t2.getByText('B の確認')).toBeTruthy();
    expect(b.v).toBeNull();
    expect(keyOn()).toBe(true);
    expect(sheetLog()).toEqual(['on', 'off', 'on']);
    await t2.unmount();
    expect(keyOn()).toBe(false);
  });

  it('the new sheet opens during the old ring, then the old screen goes: the key stays on', async () => {
    const t1 = await mount(<Tree w={makeWallet()} name="old" />);
    const a = await ask(t1, 'old', 'A の確認');
    await typeIntoRing(t1);
    const t2 = await mount(<Tree w={makeWallet()} name="new" />);
    const b = await ask(t2, 'new', 'B の確認');
    await t1.unmount();
    await wait(10);
    expect(a.v).toBe(false);
    expect(keyOn()).toBe(true);
    await wait(800);
    expect(t2.getByText('B の確認')).toBeTruthy();
    expect(b.v).toBeNull();
    expect(keyOn()).toBe(true);
    await t2.unmount();
  });

  it('both screens there: the old ring answers its own question and leaves the new sheet its key', async () => {
    const t1 = await mount(<Tree w={makeWallet()} name="old" />);
    const a = await ask(t1, 'old', 'A の確認');
    await typeIntoRing(t1);
    const t2 = await mount(<Tree w={makeWallet()} name="new" />);
    const b = await ask(t2, 'new', 'B の確認');
    await wait(800);
    expect(a.v).toBe(true);
    expect(b.v).toBeNull();
    expect(keyOn()).toBe(true);
    await t1.unmount();
    expect(keyOn()).toBe(true);
    await t2.unmount();
    expect(keyOn()).toBe(false);
  });

  it('one screen: the ring answers yes and lets the key go, as before', async () => {
    const t = await mount(<Tree w={makeWallet()} name="one" />);
    const a = await ask(t, 'one', 'A の確認');
    expect(keyOn()).toBe(true);
    await typeIntoRing(t);
    await wait(800);
    expect(a.v).toBe(true);
    expect(keyOn()).toBe(false);
    expect(sheetLog()).toEqual(['on', 'off']);
    await t.unmount();
  });

  it('control: no PIN typed in the old sheet (no ring), the new sheet keeps its key', async () => {
    const t1 = await mount(<Tree w={makeWallet()} name="old" />);
    const a = await ask(t1, 'old', 'A の確認');
    const t2 = await mount(<Tree w={makeWallet()} name="new" />);
    await t1.unmount();
    await wait(10);
    expect(a.v).toBe(false);
    const b = await ask(t2, 'new', 'B の確認');
    await wait(800);
    expect(b.v).toBeNull();
    expect(keyOn()).toBe(true);
    expect(sheetLog()).toEqual(['on', 'off', 'on']);
    await t2.unmount();
  });
});
