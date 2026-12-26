/**
 * An app that reads the screen is said once on a screen (the owner, 2026-12-23): while the one-time sheet about it is up,
 * the band on the home below it is not drawn; once the sheet is answered, and on the lock screen at any time, it is.
 * And always once: while that sheet waits for another one, the band is there (audit A4-J225).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { A11yBand, A11ySheet } from '@/components/wallet/A11yNotice';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

let mockServices: { id: string; label: string }[] = [];
jest.mock('@/wallet/a11yGuard', () => ({
  ...jest.requireActual('@/wallet/a11yGuard'),
  isStrict: () => mockServices.length > 0,
  useA11yGuard: () => ({ checked: true, services: mockServices, untrusted: mockServices, screenReader: false, assistOn: false }),
}));
let mockWeakPin = false;
let mockBioChanged = false;
jest.mock('@/wallet/weakPinNotice', () => ({ useWeakPinNotice: () => mockWeakPin }));
jest.mock('@/wallet/bioNotice', () => ({ useBioNotice: () => mockBioChanged }));
const BAND = /^画面を読めるアプリ.*が有効です。/;

beforeEach(() => {
  mockServices = [{ id: 'com.example.reader', label: 'Reader' }];
  mockWeakPin = false;
  mockBioChanged = false;
  getSettingsStore().reset('a11ySeen');
});

it('home: the sheet alone, then the band', async () => {
  await renderWithTheme(
    <>
      <A11yBand home />
      <A11ySheet />
    </>,
  );
  expect(screen.getByText('画面を読めるアプリがあります')).toBeTruthy();
  expect(screen.queryByText(BAND)).toBeNull();
  await act(async () => void fireEvent.press(screen.getByText('わかった')));
  expect(screen.getByText(BAND)).toBeTruthy();
});

it.each(['weak PIN', 'fingerprints'])('home, while the sheet waits for the one about %s: the band', async (other) => {
  if (other === 'weak PIN') mockWeakPin = true;
  else mockBioChanged = true;
  await renderWithTheme(
    <>
      <A11yBand home />
      <A11ySheet />
    </>,
  );
  expect(screen.queryByText('画面を読めるアプリがあります')).toBeNull();
  expect(screen.getByText(BAND)).toBeTruthy();
});

it('lock screen: the band, though the sheet is still due', async () => {
  await renderWithTheme(<A11yBand />);
  expect(screen.getByText(BAND)).toBeTruthy();
});
