/**
 * 「WebView が古くなっています」 (components/browser/OldWebViewNotice, wallet/webViewAge; the owner's decision of
 * 2026-12-17): shown on Android while the phone's WebView is below the line, at most once a day; 「更新する」 opens the
 * WebView's page in the Play Store (the web page when no app takes market://); 「あとで」 hides it; iOS shows nothing.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { NOTICE_GAP_MS } from '@/core/browser/webViewAge';
import { renderWithTheme } from '@/test/render';
import { appDriver } from '@/wallet/appDriver';
import { checkWebViewAge, resetWebViewAgeForTests } from '@/wallet/webViewAge';

import { OldWebViewNotice } from '../OldWebViewNotice';

const OLD_UA = 'Mozilla/5.0 (Linux; Android 11; Note 6P; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/90.0.4430.210 Mobile Safari/537.36';
const NEW_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36';

const mockInfo = jest.fn(async () => ({ packageName: 'com.google.android.webview', versionName: '90.0.4430.210', userAgent: OLD_UA }));
jest.mock('../../../../modules/ethpay-guard', () => ({ __esModule: true, default: { webViewInfo: () => mockInfo() } }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockOpen = jest.fn(async (_url: string) => true as const);
jest.mock('expo-linking', () => ({ openURL: (url: string) => mockOpen(url) }));

const TITLE = 'WebView が古くなっています';
const NOW = Date.UTC(2026, 11, 17, 12);

async function draw() {
  await renderWithTheme(<OldWebViewNotice />);
  // The phone is asked after the first drawing; this waits for the same answer (it is asked once in a run).
  await act(async () => {
    await checkWebViewAge();
  });
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  appDriver().set('webViewNotice.v1', JSON.stringify({ shownAt: 0 }));
  resetWebViewAgeForTests();
  mockInfo.mockClear();
  mockOpen.mockReset();
  mockOpen.mockResolvedValue(true);
});

afterEach(() => jest.restoreAllMocks());

it('shows on Android while the WebView is old, with its version, and keeps when it was shown', async () => {
  await draw();
  expect(screen.getByText(TITLE)).toBeTruthy();
  expect(screen.getByText(/版 90\.0\.4430\.210/)).toBeTruthy();
  expect(screen.getByText(/「Android System WebView」を更新してください/)).toBeTruthy();
  expect(JSON.parse(appDriver().get('webViewNotice.v1') ?? '')).toEqual({ shownAt: NOW });
});

it('「更新する」 opens the provider’s page in the Play Store app, and the card goes', async () => {
  mockInfo.mockResolvedValueOnce({ packageName: 'com.android.chrome', versionName: '90.0.4430.210', userAgent: OLD_UA });
  await draw();
  expect(screen.getByText(/「Chrome」を更新してください/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('更新する'));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith('market://details?id=com.android.chrome');
  expect(screen.queryByText(TITLE)).toBeNull();
});

it('opens the store’s web page when no app takes market://', async () => {
  mockOpen.mockRejectedValueOnce(new Error('No activity'));
  await draw();
  await fireEvent.press(screen.getByLabelText('更新する'));
  // The store app's refusal, then the web page.
  await act(async () => {});
  expect(mockOpen.mock.calls.map((c) => c[0])).toEqual([
    'market://details?id=com.google.android.webview',
    'https://play.google.com/store/apps/details?id=com.google.android.webview',
  ]);
});

it('「あとで」 hides it until a day after it was shown', async () => {
  await draw();
  await fireEvent.press(screen.getByLabelText('あとで'));
  expect(screen.queryByText(TITLE)).toBeNull();
  await screen.unmount();

  // Later the same day, even in a new run of the app: not again.
  resetWebViewAgeForTests();
  (Date.now as jest.Mock).mockReturnValue(NOW + NOTICE_GAP_MS - 60_000);
  await draw();
  expect(screen.queryByText(TITLE)).toBeNull();
  await screen.unmount();

  // A day later, the WebView still old: again.
  resetWebViewAgeForTests();
  (Date.now as jest.Mock).mockReturnValue(NOW + NOTICE_GAP_MS);
  await draw();
  expect(screen.getByText(TITLE)).toBeTruthy();
});

it('stays on every screen of this run until it is answered, and asks the phone once', async () => {
  await draw();
  await screen.unmount();
  await draw();
  expect(screen.getByText(TITLE)).toBeTruthy();
  expect(mockInfo).toHaveBeenCalledTimes(1);
});

it('never shows once the WebView is new enough', async () => {
  mockInfo.mockResolvedValueOnce({ packageName: 'com.google.android.webview', versionName: '131.0.6778.135', userAgent: NEW_UA });
  await draw();
  expect(screen.queryByText(TITLE)).toBeNull();
  expect(appDriver().get('webViewNotice.v1')).toBe(JSON.stringify({ shownAt: 0 }));
});

it('shows nothing on iOS, and does not ask', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await draw();
  expect(screen.queryByText(TITLE)).toBeNull();
  expect(mockInfo).not.toHaveBeenCalled();
  expect(await checkWebViewAge()).toBeNull();
});

it('shows nothing when the phone cannot say', async () => {
  mockInfo.mockRejectedValueOnce(new Error('MissingWebViewPackageException'));
  await draw();
  expect(screen.queryByText(TITLE)).toBeNull();
});
