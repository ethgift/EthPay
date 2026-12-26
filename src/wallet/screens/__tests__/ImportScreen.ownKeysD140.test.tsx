/**
 * D140 (audit A2-L49): on Android 12 and below (API 32 and below) the phone's keyboard is a window the app's
 * FLAG_SECURE does not reach, so its keys can show in a recording, a shared screen or a cast. There the secret words
 * (a to z) and the private key (0 to 9, a to f) are typed on EthPay's own keys, and the fields take no typing from the
 * phone's keyboard. The suggestions, pasting and the QR are as before. Since D9 it is so on every phone, for another
 * reason (ImportScreen.ownKeys.d9.test.tsx); this is what those older phones must keep, whatever becomes of that one.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { pressButton as press, shownField as field, typeOnKeys } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';

import ImportScreen from '../ImportScreen';

// Whole phrases and keys are typed here key by key: more than jest's 5 seconds on a Mac busy with other work.
jest.setTimeout(20_000);

const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useIsFocused: () => true, usePreventRemove: () => {}, Stack: { Screen: () => null } }));
const mockWallet = { status: 'new' as const, startImport: jest.fn(), addWallet: jest.fn(async () => {}) };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => ''), setStringAsync: jest.fn(async () => {}) }));
jest.mock('expo-camera', () => {
  const { View } = jest.requireActual('react-native');
  return { CameraView: (props: object) => <View testID="camera" {...props} />, useCameraPermissions: () => [{ granted: true }, jest.fn()] };
});
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: false, assistOn: false, untrusted: [] }),
  useStrictGuard: () => false,
  serviceNames: () => '',
  openAccessibilitySettings: async () => {},
}));

// A key made up for the tests (the number one), and the address that belongs to it.
const KEY = `${'0'.repeat(63)}1`;
const ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';

beforeEach(() => jest.clearAllMocks());
afterEach(() => jest.restoreAllMocks());

describe.each([30, 31, 32])('Android API %i: EthPay’s own keys', (sdk) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(sdk);
  });

  it('the words: typed on the letter keys, with the suggestions as before; the field takes nothing from the phone’s keyboard', async () => {
    await renderWithTheme(<ImportScreen />);
    expect(screen.getByTestId('secret-keys')).toBeTruthy();
    expect(field('1番目の言葉').props.editable).toBe(false);
    expect(field('1番目の言葉').props.showSoftInputOnFocus).toBe(false);
    await typeOnKeys('aban');
    expect(screen.getByDisplayValue('aban')).toBeTruthy();
    // Taken back one letter, then on again; the suggestion puts the word in.
    await press('1文字消す');
    expect(screen.getByDisplayValue('aba')).toBeTruthy();
    await typeOnKeys('n');
    await press('1番目の候補');
    expect(screen.getByText('abandon')).toBeTruthy();
    expect(field('2番目の言葉').props.value).toBe('');
    // 「つぎへ」 takes a whole word typed on the keys.
    await typeOnKeys('ability');
    await press('つぎへ');
    expect(screen.getByText('ability')).toBeTruthy();
    // At the start of the next word, the key that takes a letter back brings the word before back.
    await press('1文字消す');
    expect(screen.getByDisplayValue('ability')).toBeTruthy();
  });

  it('a private key: typed on the 0–9 and a–f keys, shown as dots, and read', async () => {
    await renderWithTheme(<ImportScreen />);
    await act(async () => {
      fireEvent.press(screen.getByText('秘密鍵'));
    });
    expect(screen.getByTestId('secret-keys')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'q' })).toBeNull();
    expect(field('秘密鍵').props.editable).toBe(false);
    expect(field('秘密鍵').props.secureTextEntry).toBe(true);
    await typeOnKeys(`${KEY}f`);
    await press('1文字消す');
    await press('読み込む');
    expect(mockWallet.startImport).toHaveBeenCalledWith({ kind: 'privateKey', hex: KEY, address: ADDRESS });
    expect(mockRouter.push).toHaveBeenCalledWith('/pin-setup');
  });
});
