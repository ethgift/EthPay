/**
 * docs/DEVICE_LOCK.md 4.1, 4.2: confirming while the phone's own lock opens EthPay. The phone's prompt once, closing it is
 * a no; what has to be read first stands in a sheet with one button; the strict guard's never takes the phone's passcode.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { renderWithTheme } from '@/test/render';

import { setA11yReader } from '../a11yGuard';
import { clearGrants, consume, NotAuthorized } from '../authGate';
import { AuthProvider, useAskPin, useAuthorize } from '../AuthProvider';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  mode: 'device',
  confirmWithDevice: jest.fn(async (): Promise<'yes' | 'no' | 'gone' | 'failed' | 'full' | 'strict'> => 'yes'),
  confirmWithBiometrics: jest.fn(async () => true),
  checkPin: jest.fn(async () => ({ ok: true })),
  biometricSupport: jest.fn(async () => 'ok'),
  biometricLabel: jest.fn(async () => '指紋'),
};
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }), router: { push: (to: string) => mockPush(to) } }));

const UNKNOWN = { id: 'com.example.auto/.Service', label: 'Auto Tap', packageName: 'com.example.auto', system: false, installer: 'com.android.vending', declaresTool: false };

let authorize: ReturnType<typeof useAuthorize>;
let askPin: ReturnType<typeof useAskPin>;
function Grab() {
  const a = useAuthorize();
  const p = useAskPin();
  useEffect(() => {
    authorize = a;
    askPin = p;
  });
  return null;
}
const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
async function ask(...args: Parameters<typeof authorize>): Promise<{ done: Promise<boolean> }> {
  let done: Promise<boolean>;
  await act(async () => {
    done = authorize(...args);
    await new Promise((r) => setTimeout(r, 20));
  });
  return { done: done! };
}
const press = (name: string) =>
  act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await new Promise((r) => setTimeout(r, 20));
  });

beforeEach(async () => {
  jest.clearAllMocks();
  clearGrants();
  mockWallet.confirmWithDevice.mockResolvedValue('yes');
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(35);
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

it('asks the phone once; a yes gives the leave, closing the prompt is a no', async () => {
  await expect((await ask('送金します。', 'rpc.set')).done).resolves.toBe(true);
  expect(() => consume('rpc.set')).not.toThrow();
  expect(mockWallet.confirmWithDevice).toHaveBeenCalledWith('送金します。', { biometricOnly: false });
  mockWallet.confirmWithDevice.mockResolvedValue('no');
  await expect((await ask('送金します。', 'rpc.set')).done).resolves.toBe(false);
  expect(mockWallet.confirmWithDevice).toHaveBeenCalledTimes(2);
  expect(() => consume('rpc.set')).toThrow(NotAuthorized);
  // No PIN pad, and nothing else to press.
  expect(screen.queryByText('パスワード認証')).toBeNull();
  expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
});

it('a warning is read in a sheet before the prompt; closing the prompt leaves it up', async () => {
  const { done } = await ask('鍵を入れます。', undefined, { warning: '人にもらった鍵は使わないでください。' });
  expect(mockWallet.confirmWithDevice).not.toHaveBeenCalled();
  expect(screen.getByText('指紋で確かめてください')).toBeTruthy();
  expect(screen.getByText('人にもらった鍵は使わないでください。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '1' })).toBeNull();
  mockWallet.confirmWithDevice.mockResolvedValueOnce('no');
  await press('確認する');
  expect(screen.getByTestId('confirm-sheet')).toBeTruthy();
  await press('確認する');
  await expect(done).resolves.toBe(true);
});

it('「やめる」 in that sheet is a no', async () => {
  const { done } = await ask('手数料が上がりました。', undefined, { sheetFirst: true });
  await press('やめる');
  await expect(done).resolves.toBe(false);
  expect(mockWallet.confirmWithDevice).not.toHaveBeenCalled();
});

it('without a fingerprint or a face the sheet names the phone’s own lock', async () => {
  mockWallet.biometricSupport.mockResolvedValue('none');
  void (await ask('鍵を入れます。', undefined, { warning: '注意' }));
  expect(screen.getByText('スマホの認証で確かめてください')).toBeTruthy();
  await press('やめる');
  mockWallet.biometricSupport.mockResolvedValue('ok');
});

it('the phone has no screen lock any more: says so, and leads to the passcode', async () => {
  mockWallet.confirmWithDevice.mockResolvedValue('gone');
  const { done } = await ask('送金します。');
  await press('パスコードを設定する');
  await expect(done).resolves.toBe(false);
  expect(mockPush).toHaveBeenCalledWith('/settings/passcode');
});

it('the key does not open: a no that is said', async () => {
  mockWallet.confirmWithDevice.mockResolvedValue('failed');
  const { done } = await ask('送金します。');
  expect(screen.getByTestId('hold-failed')).toBeTruthy();
  await press('閉じる');
  await expect(done).resolves.toBe(false);
});

it('the PIN sheet does not exist (askPin)', async () => {
  let r: boolean | null = null;
  await act(async () => void (r = await askPin('指紋', async () => ({ kind: 'ok' }))));
  expect(r).toBe(false);
});

describe('a service that reads the screen, turned on while the sheet is up', () => {
  // None at first: without a reader the guard is strict from the start.
  beforeEach(async () => {
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] }));
    await settle();
  });
  const turnOn = async () => {
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [UNKNOWN] }));
    await settle();
  };

  it('the sheet goes, and the fingerprint alone is asked for', async () => {
    const { done } = await ask('手数料が上がりました。', undefined, { sheetFirst: true, high: true });
    await turnOn();
    await settle(450);
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();
    expect(screen.getByTestId('hold-question')).toHaveTextContent('手数料が上がりました。');
    await press('もう一度');
    await expect(done).resolves.toBe(true);
    expect((mockWallet.confirmWithDevice.mock.calls as unknown[][]).map((c) => c[1])).toEqual([{ biometricOnly: true }]);
  });

  it('without one it is a no, and says why', async () => {
    mockWallet.biometricSupport.mockResolvedValue('none');
    const { done } = await ask('手数料が上がりました。', undefined, { sheetFirst: true, high: true });
    await turnOn();
    await settle(450);
    expect(screen.getByText('いまはできません')).toBeTruthy();
    expect(mockWallet.confirmWithDevice).not.toHaveBeenCalled();
    await press('閉じる');
    await expect(done).resolves.toBe(false);
    mockWallet.biometricSupport.mockResolvedValue('ok');
  });

  it('what is not high takes the phone’s passcode, as before', async () => {
    const { done } = await ask('鍵を入れます。', undefined, { warning: '注意' });
    await turnOn();
    await press('確認する');
    await expect(done).resolves.toBe(true);
    expect((mockWallet.confirmWithDevice.mock.calls as unknown[][]).map((c) => c[1])).toEqual([undefined]);
  });
});

describe('the same with a passcode of the app’s own (the review of 2026-12-26, 3)', () => {
  const turnOn = async () => {
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [UNKNOWN] }));
    await settle();
  };
  const enter = async (pin: string) => {
    for (const digit of pin) await act(async () => void fireEvent.press(screen.getByRole('button', { name: digit })));
    await settle();
  };
  beforeEach(async () => {
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [] }));
    mockWallet.mode = 'app';
    mockWallet.confirmWithBiometrics.mockResolvedValue(false);
    await cleanup();
    await renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    await settle();
  });
  afterEach(() => {
    mockWallet.mode = 'device';
    mockWallet.confirmWithBiometrics.mockResolvedValue(true);
  });

  it('a high confirmation: the number pad goes, and the fingerprint is asked for', async () => {
    const { done } = await ask('60,000 JPYC を送金します。', undefined, { high: true });
    expect(screen.getByRole('button', { name: '1' })).toBeTruthy();
    await turnOn();
    // Still sliding away: digits typed now go nowhere.
    if (screen.queryByRole('button', { name: '1' })) await enter('482913');
    await settle(450);
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
    mockWallet.confirmWithBiometrics.mockResolvedValue(true);
    await press('もう一度');
    await expect(done).resolves.toBe(true);
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
  });

  it('a change made with the passcode: refused, and the passcode goes nowhere', async () => {
    const onPin = jest.fn(async () => ({ kind: 'ok' as const }));
    let done: Promise<boolean>;
    await act(async () => {
      done = askPin('指紋・顔での解除をオンにします。', onPin);
      await new Promise((r) => setTimeout(r, 20));
    });
    await turnOn();
    await settle(450);
    expect(screen.getByText('いまはできません')).toBeTruthy();
    await press('閉じる');
    await expect(done!).resolves.toBe(false);
    expect(onPin).not.toHaveBeenCalled();
  });

  it('what is not high keeps its number pad', async () => {
    mockWallet.checkPin.mockResolvedValue({ ok: true });
    const { done } = await ask('このサイトとつなぎます。');
    await turnOn();
    await enter('482913');
    await settle(1200);
    await expect(done).resolves.toBe(true);
  });
});

describe('the strict guard', () => {
  beforeEach(async () => {
    setA11yReader(() => ({ checked: true, sdk: 35, screenReader: false, services: [UNKNOWN] }));
    await settle();
  });

  it('a high one takes the fingerprint only, never the phone’s passcode', async () => {
    mockWallet.confirmWithDevice.mockResolvedValueOnce('no');
    const { done } = await ask('60,000 JPYC を送金します。', undefined, { high: true });
    expect(screen.getByText('画面を読めるアプリ「Auto Tap」が有効なので、パスコードは使えません。')).toBeTruthy();
    await press('もう一度');
    await expect(done).resolves.toBe(true);
    expect((mockWallet.confirmWithDevice.mock.calls as unknown[][]).map((c) => c[1])).toEqual([{ biometricOnly: true }, { biometricOnly: true }]);
  });

  it('and without one it cannot be done', async () => {
    mockWallet.biometricSupport.mockResolvedValue('none');
    const { done } = await ask('60,000 JPYC を送金します。', undefined, { high: true });
    expect(screen.getByText('いまはできません')).toBeTruthy();
    await press('閉じる');
    await expect(done).resolves.toBe(false);
    expect(mockWallet.confirmWithDevice).not.toHaveBeenCalled();
    mockWallet.biometricSupport.mockResolvedValue('ok');
  });
});
