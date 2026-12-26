/**
 * Audit R2-M4 (accessibility-secrets.md §2.5, D44): below Android 14 nothing keeps the PIN pad from an
 * accessibility service, and from 14 not from every service either (one that declares itself a tool; gestures
 * injected on 14 and 15; audit A2-M1). While one the app does not know is on, a high confirmation is not let down to
 * the PIN on any version (D94): Face ID / the fingerprint again, or (without it) it cannot be done. Other
 * confirmations still take the PIN.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

import { setA11yReader } from '../a11yGuard';
import { AuthProvider, useAskPin, useAuthorize } from '../AuthProvider';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  confirmWithBiometrics: jest.fn(async () => false),
  checkPin: jest.fn(async () => ({ ok: true })),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };

let authorize: ReturnType<typeof useAuthorize> | null = null;
let askPin: ReturnType<typeof useAskPin> | null = null;
function Grab() {
  const a = useAuthorize();
  const p = useAskPin();
  useEffect(() => {
    authorize = a;
    askPin = p;
  });
  return null;
}

/** Starts a confirmation and lets its sheet come up; `done` is its answer (in an object: a promise would be awaited). */
async function ask(prompt: string, opts?: { high?: boolean }): Promise<{ done: Promise<boolean> }> {
  let done: Promise<boolean> | null = null;
  await act(async () => {
    done = authorize!(prompt, undefined, opts);
    await new Promise((r) => setTimeout(r, 20));
  });
  return { done: done! };
}

beforeEach(async () => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(33);
  setA11yReader(() => ({ checked: true, sdk: 33, screenReader: false, services: [UNKNOWN] }));
  getSettingsStore().set('biometrics', true);
  await renderWithTheme(
    <AuthProvider>
      <Grab />
    </AuthProvider>,
  );
});
afterEach(() => {
  setA11yReader(null);
  jest.restoreAllMocks();
});

describe('strict guard, Android 13', () => {
  it('a high one: the fingerprint is offered again, never the PIN pad', async () => {
    const { done } = await ask('60,000 JPYC を送金します。', { high: true });
    expect(screen.queryByText('パスワード認証')).toBeNull();
    expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
    expect(screen.getByText('画面を読めるアプリ「Auto Tap」が有効なので、パスコードは使えません。')).toBeTruthy();
    mockWallet.confirmWithBiometrics.mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'もう一度' }));
      await new Promise((r) => setTimeout(r, 20));
    });
    await expect(done).resolves.toBe(true);
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
  });

  it('a high one without biometric unlock cannot be done (D44)', async () => {
    getSettingsStore().set('biometrics', false);
    const { done } = await ask('サイトの依頼を確認します。', { high: true });
    expect(screen.getByText('いまはできません')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '閉じる' }));
    });
    await expect(done).resolves.toBe(false);
  });

  it('one the owner’s rules would not have asked for still takes the PIN', async () => {
    void (await ask('10 JPYC を送金します。'));
    expect(screen.getByText('パスワード認証')).toBeTruthy();
  });

});

describe.each([34, 35, 36])('strict guard, API %i (D94, audit A2-M1)', (sdk) => {
  beforeEach(() => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(sdk);
    setA11yReader(() => ({ checked: true, sdk, screenReader: false, services: [UNKNOWN] }));
  });

  it('a high one: the fingerprint is offered again, never the PIN pad', async () => {
    const { done } = await ask('60,000 JPYC を送金します。', { high: true });
    expect(screen.queryByText('パスワード認証')).toBeNull();
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
    expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
    expect(screen.getByText('画面を読めるアプリ「Auto Tap」が有効なので、パスコードは使えません。')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'やめる' }));
    });
    await expect(done).resolves.toBe(false);
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
  });

  it('a high one without biometric unlock cannot be done', async () => {
    getSettingsStore().set('biometrics', false);
    const { done } = await ask('サイトの依頼を確認します。', { high: true });
    expect(screen.getByText('いまはできません')).toBeTruthy();
    expect(screen.queryByText('パスワード認証')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '閉じる' }));
    });
    await expect(done).resolves.toBe(false);
  });

  it('one the owner’s rules would not have asked for still takes the PIN', async () => {
    void (await ask('10 JPYC を送金します。'));
    expect(screen.getByText('パスワード認証')).toBeTruthy();
  });

  it('biometric unlock cannot be turned on or off with the PIN (askPin): it cannot be done', async () => {
    const onPin = jest.fn(async () => ({ kind: 'ok' as const }));
    let done: Promise<boolean> | null = null;
    await act(async () => {
      done = askPin!('指紋・顔での解除をオンにします。', onPin);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByText('パスワード認証')).toBeNull();
    expect(screen.getByText('いまはできません')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '閉じる' }));
    });
    await expect(done!).resolves.toBe(false);
    expect(onPin).not.toHaveBeenCalled();
  });
});

describe('without the strict guard (no service, or only trusted ones)', () => {
  it('on API 35 a high one takes the PIN as before', async () => {
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] }));
    void (await ask('60,000 JPYC を送金します。', { high: true }));
    expect(screen.getByText('パスワード認証')).toBeTruthy();
  });
});
