import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, BackHandler, StyleSheet, type AppStateStatus } from 'react-native';

import { setClockSource } from '@/core/guard/clock';
import { defaultSettings, getSettingsStore } from '@/store/settings';
import { AccountsError } from '@/core/accounts/accounts';
import { STORAGE_FULL_CODE } from '@/core/vault/storageFull';
import { shownField, typeOnKeys, wholeKey } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';
import { IMPORT_WARNING } from '@/wallet/importWarning';

import ImportScreen from '../ImportScreen';

const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useIsFocused: () => true, usePreventRemove: () => {}, Stack: { Screen: () => null } }));

const mockWallet = { status: 'new' as 'new' | 'unlocked', startImport: jest.fn(), addWallet: jest.fn(async () => {}) };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => ''), setStringAsync: jest.fn(async () => {}) }));

// The camera as a plain view: a test hands it a code the way the camera reports one.
const mockPermission = { granted: true };
jest.mock('expo-camera', () => {
  const { View } = jest.requireActual('react-native');
  return {
    CameraView: (props: object) => <View testID="camera" {...props} />,
    useCameraPermissions: () => [mockPermission, jest.fn()],
  };
});

// The capture guard, as the system is told it.
const mockCapture: string[] = [];
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async (key: string) => void mockCapture.push(`prevent ${key}`),
  allowScreenCaptureAsync: async (key: string) => void mockCapture.push(`allow ${key}`),
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));

// Whether someone listens to the screen (a screen reader or another assistive service).
let mockListening = false;
let mockStrict = false;
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: mockListening, assistOn: mockListening, untrusted: mockStrict ? [{ label: 'Auto Tap' }] : [] }),
  useStrictGuard: () => mockStrict,
  serviceNames: (l: { label: string }[]) => l.map((s) => `「${s.label}」`).join('、'),
  openAccessibilitySettings: async () => {},
}));

// A key made up for the tests (the number one), and the address that belongs to it.
const KEY = `${'0'.repeat(63)}1`;
const ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';

const see = (data: string) => fireEvent(screen.getByTestId('camera'), 'barcodeScanned', { data });

async function openCamera() {
  await renderWithTheme(<ImportScreen />);
  await fireEvent.press(screen.getByText('秘密鍵'));
  await fireEvent.press(screen.getByRole('button', { name: 'QRを読む' }));
}

describe('ImportScreen: a private key from a QR code', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWallet.status = 'new';
  });

  it('offers the camera for a private key only, not for the secret words', async () => {
    await renderWithTheme(<ImportScreen />);
    expect(screen.queryByRole('button', { name: 'QRを読む' })).toBeNull();
    await fireEvent.press(screen.getByText('秘密鍵'));
    expect(screen.getByRole('button', { name: 'QRを読む' })).toBeTruthy();
    expect(screen.queryByTestId('camera')).toBeNull();
  });

  it('takes the key the camera reads, once, and goes on as a pasted key does', async () => {
    await openCamera();
    expect(screen.getByText('秘密鍵のQRを枠に入れる')).toBeTruthy();
    const camera = screen.getByTestId('camera');
    await fireEvent(camera, 'barcodeScanned', { data: KEY });
    // The camera goes on reporting the code while it is in view.
    await fireEvent(camera, 'barcodeScanned', { data: KEY });
    expect(mockWallet.startImport).toHaveBeenCalledTimes(1);
    expect(mockWallet.startImport).toHaveBeenCalledWith({ kind: 'privateKey', hex: KEY, address: ADDRESS });
    expect(mockRouter.push).toHaveBeenCalledWith('/pin-setup');
    expect(screen.queryByTestId('camera')).toBeNull();
  });

  it('reads a key written with 0x, in capitals, or with a line break after it', async () => {
    await openCamera();
    await see(`0x${KEY.toUpperCase()}\n`);
    expect(mockWallet.startImport).toHaveBeenCalledWith({ kind: 'privateKey', hex: KEY, address: ADDRESS });
  });

  it('says what it saw when the code is not a private key, without showing it', async () => {
    await openCamera();
    await see(ADDRESS);
    expect(screen.getByText(/これはアドレスのQRです/)).toBeTruthy();
    await see(`ethereum:${ADDRESS}@1`);
    expect(screen.getByText(/これはアドレスのQRです/)).toBeTruthy();
    await see('https://example.com/');
    expect(screen.getByText('秘密鍵のQRではありません')).toBeTruthy();
    expect(screen.queryByText(/example\.com/)).toBeNull();
    expect(mockWallet.startImport).not.toHaveBeenCalled();
    // Still looking: the right code is taken after a wrong one.
    await see(KEY);
    expect(mockWallet.startImport).toHaveBeenCalledTimes(1);
  });

  it.each([
    [new AccountsError('duplicate-address'), 'このアドレスはもう入っています'],
    [Object.assign(new Error('full'), { code: STORAGE_FULL_CODE }), '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。'],
    [new Error('Locked.'), '追加できませんでした'],
  ])('a key that could not be added: said why, and “in the list already” only when it is (audit A4-L8): %s', async (error, line) => {
    mockWallet.status = 'unlocked';
    mockWallet.addWallet.mockRejectedValueOnce(error);
    await openCamera();
    await see(KEY);
    expect(screen.getByText(line)).toBeTruthy();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('adds the wallet straight away when one is already open', async () => {
    mockWallet.status = 'unlocked';
    await openCamera();
    await see(KEY);
    expect(mockWallet.addWallet).toHaveBeenCalledWith({ kind: 'privateKey', hex: KEY, address: ADDRESS });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/manage/wallets');
    expect(mockWallet.startImport).not.toHaveBeenCalled();
  });

  it('closes the camera with its × or the back key, and stays on the screen', async () => {
    const back = jest.spyOn(BackHandler, 'addEventListener');
    await openCamera();
    // The × of the camera, not the screen's own back button under it.
    await fireEvent.press(screen.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByTestId('camera')).toBeNull();
    expect(mockRouter.back).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'QRを読む' }));
    expect(screen.getByTestId('camera')).toBeTruthy();
    const onBack = back.mock.calls.at(-1)![1] as () => boolean | null | undefined;
    let handled: boolean | null | undefined;
    await act(async () => {
      handled = onBack();
    });
    expect(handled).toBe(true);
    expect(screen.queryByTestId('camera')).toBeNull();
    back.mockRestore();
  });
});

describe('ImportScreen: what a secret typed here leaves behind (audit L4, R2-M1)', () => {
  let onAppState: ((s: AppStateStatus) => void) | null = null;
  let now = 1_000_000;
  beforeEach(() => {
    jest.clearAllMocks();
    mockWallet.status = 'new';
    mockCapture.length = 0;
    mockListening = false;
    onAppState = null;
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(AppState, 'addEventListener').mockImplementation((type, listener) => {
      if (type === 'change') onAppState = listener as (s: AppStateStatus) => void;
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const away = async (ms: number) => {
    await act(async () => onAppState?.('background'));
    now += ms;
    await act(async () => onAppState?.('active'));
  };

  it('keeps out of screenshots, recordings and the app switcher while it is open', async () => {
    await renderWithTheme(<ImportScreen />);
    await act(async () => {});
    expect(mockCapture).toHaveLength(1);
    expect(mockCapture[0]).toMatch(/^prevent import:/);
    await screen.unmount();
    expect(mockCapture[1]).toBe(mockCapture[0].replace('prevent', 'allow'));
  });

  it('puts no words in the labels, unless someone listens to the screen', async () => {
    await renderWithTheme(<ImportScreen />);
    await typeOnKeys('abandon aban');
    expect(screen.getByRole('button', { name: '1番目の言葉を入れ直す' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1番目の候補' })).toBeTruthy();
    expect(screen.queryByLabelText(/abandon/)).toBeNull();
    await screen.unmount();

    mockListening = true;
    await renderWithTheme(<ImportScreen />);
    await typeOnKeys('abandon aban');
    expect(screen.getByRole('button', { name: '1番目 abandon を入れ直す' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'abandon' })).toBeTruthy();
  });

  it('shows the private key as dots in one line, and all of it on request until the app is left', async () => {
    await renderWithTheme(<ImportScreen />);
    await fireEvent.press(screen.getByText('秘密鍵'));
    const field = () => shownField('秘密鍵');
    expect(field().props.secureTextEntry).toBe(true);
    expect(field().props.multiline).toBeFalsy();
    // The phone's keyboard does not come up for it (D9).
    expect(field().props).toMatchObject({ editable: false, showSoftInputOnFocus: false });
    await typeOnKeys('12345');
    await fireEvent.press(screen.getByRole('button', { name: '秘密鍵を表示する' }));
    expect(wholeKey().lines).toEqual([['1234', '5']]);
    expect(screen.getByRole('button', { name: '秘密鍵をかくす' })).toBeTruthy();
    await away(1000);
    expect(field().props).toMatchObject({ secureTextEntry: true, value: '12345' });
  });

  it('keeps what was typed for a short time away, and lets it go after the auto-lock time or a clock set back (D51)', async () => {
    await renderWithTheme(<ImportScreen />);
    await typeOnKeys('abandon ability ');
    expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
    // The auto-lock time is 60 seconds by default.
    await away(59_000);
    expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
    await away(60_000);
    expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();

    await typeOnKeys('abandon ');
    await away(-5_000);
    expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();

    await fireEvent.press(screen.getByText('秘密鍵'));
    await typeOnKeys(KEY);
    expect(shownField('秘密鍵').props.value).toBe(KEY);
    await away(61_000);
    expect(shownField('秘密鍵').props.value).toBe('');
  });

  // The time away is measured on the clock nobody can set too, as the auto-lock is (audit A2-L26). `now` stays the
  // phone's clock (Date.now and the clock's wall); `mono` is the clock nobody can set.
  describe('measured on the clock nobody can set too (audit A2-L26)', () => {
    let mono = 5_000_000;
    let monoFails = false;
    beforeEach(() => {
      mono = 5_000_000;
      monoFails = false;
      setClockSource({
        wall: () => now,
        mono: () => {
          if (monoFails) throw new Error('The clock cannot be read.');
          return { boot: 'b', ms: mono };
        },
      });
    });
    afterEach(() => {
      setClockSource(null);
      getSettingsStore().set('autoLockSeconds', defaultSettings.autoLockSeconds);
    });

    /** Leaves; `realMs` really go by while the phone's clock moves by `wallMs`; comes back. */
    const awayWithClock = async (realMs: number, wallMs: number) => {
      await act(async () => onAppState?.('background'));
      mono += realMs;
      now += wallMs;
      await act(async () => onAppState?.('active'));
    };

    it("ten minutes away with the phone's clock set back to show 30 seconds: the words and the key go", async () => {
      await renderWithTheme(<ImportScreen />);
      await typeOnKeys('abandon ability ');
      expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
      await awayWithClock(10 * 60_000, 30_000);
      expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();
      expect(screen.queryByText('abandon')).toBeNull();

      await fireEvent.press(screen.getByText('秘密鍵'));
      await typeOnKeys(KEY);
      await awayWithClock(10 * 60_000, 30_000);
      expect(shownField('秘密鍵').props.value).toBe('');
    });

    it('lets them go after the auto-lock time on that clock, with the phone clock set back by less than a minute', async () => {
      await renderWithTheme(<ImportScreen />);
      await typeOnKeys('abandon ability ');
      // 70 s really, 30 s by the phone's clock.
      await awayWithClock(70_000, 30_000);
      expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();
    });

    it('with a 5-minute auto-lock, lets them go when the clock was set back while away, though the time is under it', async () => {
      getSettingsStore().set('autoLockSeconds', 300);
      // One is there already: at the first run it is the time of a new phone, whatever is saved (audit A4-J181).
      mockWallet.status = 'unlocked';
      await renderWithTheme(<ImportScreen />);
      await typeOnKeys('abandon ability ');
      // 4 minutes really, 2 by the phone's clock: it was set back by 2 minutes meanwhile.
      await awayWithClock(4 * 60_000, 2 * 60_000);
      expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();
      // The same 4 minutes with the clock untouched keep them.
      await typeOnKeys('abandon ability ');
      await awayWithClock(4 * 60_000, 4 * 60_000);
      expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
    });

    it('at the first run: one minute, whatever is saved from the wallet before (audit A4-J181)', async () => {
      for (const saved of [0, 300]) {
        getSettingsStore().set('autoLockSeconds', saved);
        const view = await renderWithTheme(<ImportScreen />);
        await typeOnKeys('abandon ability ');
        await awayWithClock(5_000, 5_000);
        expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
        await awayWithClock(61_000, 61_000);
        expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();
        await view.unmount();
      }
    });

    it('keeps them for a short time away, also when the network sets the clock by a few seconds meanwhile', async () => {
      await renderWithTheme(<ImportScreen />);
      await typeOnKeys('abandon ability ');
      await awayWithClock(30_000, 30_000);
      expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
      await awayWithClock(30_000, 25_000);
      expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
      await awayWithClock(55_000, 58_000);
      expect(screen.getByRole('button', { name: '2番目の言葉を入れ直す' })).toBeTruthy();
    });

    it('lets them go when the time away cannot be told, on leaving or on coming back', async () => {
      await renderWithTheme(<ImportScreen />);
      await typeOnKeys('abandon ability ');
      monoFails = true;
      await act(async () => onAppState?.('background'));
      monoFails = false;
      mono += 1_000;
      now += 1_000;
      await act(async () => onAppState?.('active'));
      expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();

      await typeOnKeys('abandon ability ');
      await act(async () => onAppState?.('background'));
      mono += 1_000;
      now += 1_000;
      monoFails = true;
      await act(async () => onAppState?.('active'));
      monoFails = false;
      expect(screen.queryByRole('button', { name: /番目の言葉を入れ直す/ })).toBeNull();
    });
  });
});

describe('ImportScreen: the strict guard (audit R2-M1)', () => {
  afterEach(() => {
    mockStrict = false;
  });

  it('takes nothing while an accessibility service the app does not know is on, and names it', async () => {
    mockStrict = true;
    await renderWithTheme(<ImportScreen />);
    expect(screen.getByText('いまは読み込めません')).toBeTruthy();
    expect(screen.getByText(/「Auto Tap」というアプリが、画面を読める設定になっています。/)).toBeTruthy();
    expect(screen.queryByText('秘密鍵')).toBeNull();
    expect(screen.getByRole('button', { name: 'ユーザー補助の設定を開く' })).toBeTruthy();
  });
});

describe('ImportScreen: a key or words somebody gave (audit R2-L9)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWallet.status = 'new';
  });

  const colourOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color;

  it('says it in the caution colour by the words before any is put in, and by the key', async () => {
    await renderWithTheme(<ImportScreen />);
    expect(screen.getByTestId('import-warning')).toHaveTextContent(IMPORT_WARNING.words);
    expect(colourOf(IMPORT_WARNING.words)).toBe(light.warn);
    await fireEvent.press(screen.getByText('秘密鍵'));
    expect(screen.getByTestId('import-warning')).toHaveTextContent(IMPORT_WARNING.key);
    expect(colourOf(IMPORT_WARNING.key)).toBe(light.warn);
  });

  it('asks for the PIN with the warning about a key when one is added to an open wallet', async () => {
    mockWallet.status = 'unlocked';
    await openCamera();
    await see(KEY);
    expect(mockAuthorize).toHaveBeenCalledWith('ウォレットを読み込みます。', 'wallet.add', { warning: IMPORT_WARNING.key });
    expect(mockWallet.addWallet).toHaveBeenCalled();
  });
});
