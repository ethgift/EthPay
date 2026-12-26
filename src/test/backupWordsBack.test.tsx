/**
 * 1-2, come back to from 「バックアップ完了」 (Android's back key, a swipe on an iPhone): the phrase is backed up and let
 * go, so there is nothing to show; the screen goes on to the one before it, instead of saying it could not be confirmed.
 */
import BackupScreen from '@/app/(onboarding)/backup';
import { renderWithTheme } from '@/test/render';

const mockBack = jest.fn();
const mockRouter = { push: jest.fn(), back: mockBack };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}));
let mockTarget: string | null = 'w1';
jest.mock('@/wallet/WalletProvider', () => ({ useBackupTarget: () => mockTarget }));
jest.mock('@/wallet/useSecretWords', () => ({ useSecretWords: () => ({ status: 'loading' }) }));

it('stays for a phrase to back up; goes back when there is none any more', async () => {
  const first = await renderWithTheme(<BackupScreen />);
  expect(mockBack).not.toHaveBeenCalled();
  first.unmount();
  mockTarget = null;
  await renderWithTheme(<BackupScreen />);
  expect(mockBack).toHaveBeenCalledTimes(1);
});
