/**
 * Audit A4-J183: a phone with no room left, and the settings that are kept without a signature. Four of them threw where
 * nothing listened: the row did not move, or moved and was back at the next start, and nothing said why. The notices
 * that are told once could not be closed at all, and one of them covered Home until there was room again.
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import { A11ySheet } from '@/components/wallet/A11yNotice';
import { BioChangedSheet } from '@/components/wallet/BioChangedSheet';
import { defaultSettings, getSettingsStore, type SettingKey, type Settings } from '@/store/settings';
import { useTheme } from '@/theme';
import { renderWithTheme } from '@/test/render';
import { activeNotice } from '@/wallet/activeNotice';
import { bioNotice } from '@/wallet/bioNotice';
import { weakPinNotice } from '@/wallet/weakPinNotice';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), Link: 'Link', useFocusEffect: jest.fn(), usePathname: () => '/settings' }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (x: string) => mockToast(x) }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(), useAskPin: () => jest.fn() }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => '指紋' }));
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => ({}) }));
jest.mock('@/wallet/lockSettings', () => ({ ...jest.requireActual('@/wallet/lockSettings'), takeAutoLockNotice: () => null, useAutoLockSeconds: () => 60 }));
jest.mock('@/wallet/protectedStores', () => ({
  ...jest.requireActual('@/wallet/protectedStores'),
  getSiteAuthStore: () => ({ get: () => 'large', subscribe: () => () => {} }),
}));
const mockWallet = { biometricSupport: async () => 'none', biometricLabel: async () => '指紋認証', setBiometrics: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
let mockServices: { id: string; label: string }[] = [];
jest.mock('@/wallet/a11yGuard', () => ({
  ...jest.requireActual('@/wallet/a11yGuard'),
  isStrict: () => mockServices.length > 0,
  useA11yGuard: () => ({ checked: true, services: mockServices, untrusted: mockServices, screenReader: false, assistOn: false }),
}));

const FULL = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
const store = getSettingsStore();
const write = store.set;
let full = false;
beforeEach(() => {
  full = false;
  mockServices = [];
  mockToast.mockClear();
  store.set = <K extends SettingKey>(key: K, value: Settings[K]) => {
    if (full) throw new Error('Error code 13: database or disk is full');
    write(key, value);
  };
  for (const key of ['theme', 'language', 'displayCurrency', 'shop'] as const) store.reset(key);
});
afterAll(() => {
  store.set = write;
});
const press = (el: Parameters<typeof fireEvent.press>[0]) => act(async () => {
    fireEvent.press(el);
    await new Promise((done) => setTimeout(done, 20));
  });

describe('J183: the settings screen says why, and shows what is kept', () => {
  function Scheme() {
    return <SettingsScreen key={useTheme().scheme} />;
  }
  it('the theme: not shown as changed', async () => {
    await renderWithTheme(<Scheme />);
    full = true;
    await press(screen.getByText('ダーク'));
    expect(mockToast.mock.calls).toEqual([[FULL]]);
    expect(store.get('theme')).toBe(defaultSettings.theme);
    full = false;
    await press(screen.getByText('ダーク'));
    expect(store.get('theme')).toBe('dark');
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('the language and the currency', async () => {
    await renderWithTheme(<SettingsScreen />);
    full = true;
    await press(screen.getByText('言語 · Language'));
    await press(screen.getByText('Deutsch'));
    expect(mockToast.mock.calls).toEqual([[FULL]]);
    expect(store.get('language')).toBe(defaultSettings.language);
    await cleanup();
    await renderWithTheme(<SettingsScreen />);
    await press(screen.getByText('表示する通貨'));
    await press(screen.getByText('ドル'));
    expect(mockToast.mock.calls).toEqual([[FULL], [FULL]]);
    expect(store.get('displayCurrency')).toBe(defaultSettings.displayCurrency);
  });
});

describe('J183: a notice that is told once closes for this run of the app, and comes again at the next start', () => {
  it('the address in use changed; a change after it is told', () => {
    activeNotice.mark();
    activeNotice.raise();
    full = true;
    activeNotice.answered();
    expect(activeNotice.get()).toBe(false);
    activeNotice.raise();
    expect(activeNotice.get()).toBe(false);
    // What the next start reads.
    expect(store.get('activeChanged')).toBe(true);
    full = false;
    activeNotice.mark();
    activeNotice.raise();
    expect(activeNotice.get()).toBe(true);
    activeNotice.answered();
    expect(store.get('activeChanged')).toBe(false);
  });

  it('the weak PIN', () => {
    weakPinNotice.raise();
    expect(weakPinNotice.get()).toBe(true);
    full = true;
    weakPinNotice.answered();
    expect(weakPinNotice.get()).toBe(false);
    weakPinNotice.raise();
    expect(weakPinNotice.get()).toBe(false);
    expect(store.get('weakPinAsked')).toBe(false);
  });

  it.each([
    ['turned on again, then lost again', true],
    ['lost again before that could be kept', false],
  ])('J206: the fingerprints closed on a full phone, %s: said again', async (_name, turnedOn) => {
    const draw = async () => {
      await cleanup();
      await renderWithTheme(<BioChangedSheet />);
      return screen.queryByText('指紋・顔での解除を\n止めました') !== null;
    };
    bioNotice.raise();
    expect(await draw()).toBe(true);
    full = true;
    await press(screen.getByRole('button', { name: 'わかりました' }));
    expect(await draw()).toBe(false);
    full = false;
    if (turnedOn) {
      bioNotice.over();
      expect(await draw()).toBe(false);
    }
    bioNotice.raise();
    expect(await draw()).toBe(true);
    await press(screen.getByRole('button', { name: 'わかりました' }));
    expect(await draw()).toBe(false);
    expect(store.get('bioInvalidated')).toBe(false);
  });

  it('the fingerprints, then the apps that read the screen, which waited for them', async () => {
    store.set('bioInvalidated', true);
    mockServices = [{ id: 'x/.Y', label: 'X' }];
    const sheets = (
      <>
        <BioChangedSheet />
        <A11ySheet />
      </>
    );
    // Drawn anew each time: a sheet on its way out hides the next one from these questions.
    const draw = async () => {
      await cleanup();
      await renderWithTheme(sheets);
    };
    await draw();
    expect(screen.queryByText('画面を読めるアプリがあります')).toBeNull();
    full = true;
    await press(screen.getByRole('button', { name: 'わかりました' }));
    await draw();
    expect(screen.getByText('画面を読めるアプリがあります')).toBeTruthy();
    await press(screen.getByRole('button', { name: 'わかった' }));
    await draw();
    expect(screen.queryByText('指紋・顔での解除を\n止めました')).toBeNull();
    expect(screen.queryByText('画面を読めるアプリがあります')).toBeNull();
    expect(store.get('bioInvalidated')).toBe(true);
    expect(store.get('a11ySeen')).toEqual([]);
    // Another app that reads the screen is new.
    mockServices = [...mockServices, { id: 'z/.Z', label: 'Z' }];
    await draw();
    expect(screen.getByText('画面を読めるアプリがあります')).toBeTruthy();
  });
});
