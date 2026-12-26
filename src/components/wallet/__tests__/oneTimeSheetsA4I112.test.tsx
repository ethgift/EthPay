/**
 * Audit A4-I112: the home screen is drawn under the done ring of an unlock, and its one-time sheets came up over the
 * ring: one touch beside such a sheet closed it, and it never came again.
 */
import { act, screen } from '@testing-library/react-native';

import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { MAX_COVER_MS, openingCover } from '@/wallet/openingCover';

import { OneTimeSheets } from '../OneTimeSheets';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { wallets: [], accounts: [], activeId: null }, startBackup: jest.fn() }) }));

const TITLE = '指紋・顔での解除を\n止めました';

beforeEach(() => getSettingsStore().set('bioInvalidated', true));
afterEach(() => {
  openingCover.drop();
  getSettingsStore().set('bioInvalidated', false);
  jest.useRealTimers();
});

it('nothing over the ring; the sheet comes once the cover has gone', async () => {
  openingCover.raise({ ring: true });
  await renderWithTheme(<OneTimeSheets />);
  expect(screen.queryByText(TITLE)).toBeNull();
  await act(async () => openingCover.drop());
  expect(screen.getByText(TITLE)).toBeTruthy();
  expect(getSettingsStore().get('bioInvalidated')).toBe(true);
});

it('and at the latest when the cover goes by itself', async () => {
  jest.useFakeTimers();
  openingCover.raise();
  await renderWithTheme(<OneTimeSheets />);
  expect(screen.queryByText(TITLE)).toBeNull();
  await act(async () => jest.advanceTimersByTime(MAX_COVER_MS));
  expect(screen.getByText(TITLE)).toBeTruthy();
});
