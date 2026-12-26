/**
 * The switch for Face ID / the fingerprint on the settings screen (audit A4-I16): it is on from the start, and any
 * finger or face registered on the phone opens the app, somebody else's of the family too. It is said under the switch.
 */
import { screen, waitFor } from '@testing-library/react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), Link: 'Link', useFocusEffect: jest.fn(), usePathname: () => '/settings' }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(), useAskPin: () => jest.fn() }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => '指紋' }));
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => ({}) }));
jest.mock('@/wallet/lockSettings', () => ({ ...jest.requireActual('@/wallet/lockSettings'), takeAutoLockNotice: () => null, useAutoLockSeconds: () => 60 }));
jest.mock('@/wallet/protectedStores', () => ({
  ...jest.requireActual('@/wallet/protectedStores'),
  getSiteAuthStore: () => ({ get: () => 'large', subscribe: () => () => {} }),
}));
const mockSupport = jest.fn(async () => 'ok');
const mockWallet = { biometricSupport: () => mockSupport(), biometricLabel: async () => '指紋認証', setBiometrics: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

const LINE = 'このスマホに登録した指紋や顔なら、だれのものでも、解除と確認ができます。';

it('says under the switch whose finger opens it', async () => {
  await renderWithTheme(<SettingsScreen />);
  await waitFor(() => expect(screen.getByLabelText('指紋認証')).toBeTruthy());
  expect(screen.getByTestId('bio-note').props.children).toBe(LINE);
});

it('a phone with none: no switch, and no line', async () => {
  mockSupport.mockResolvedValue('none');
  await renderWithTheme(<SettingsScreen />);
  await waitFor(() => expect(mockSupport).toHaveBeenCalled());
  expect(screen.queryByLabelText('指紋認証')).toBeNull();
  expect(screen.queryByTestId('bio-note')).toBeNull();
});
