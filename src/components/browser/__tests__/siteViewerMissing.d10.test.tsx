/**
 * A build without the web view (an old development build), and 「URLを開いて確認する」 pressed in it: that is said in the
 * page's place, in the words of the key guide's browser, and × and Back put it away as ever (components/browser/SiteViewer;
 * the owner's decision D10 of 2026-12-24, audit A4-L5).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import { SiteViewer } from '../SiteViewer';

jest.mock('react-native-webview', () => {
  throw new Error("TurboModuleRegistry.getEnforcing(...): 'RNCWebViewModule' could not be found.");
});
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: jest.fn(), back: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});

it('says that this build cannot show a page yet, names no site, and closes', async () => {
  const closed = jest.fn();
  await renderWithTheme(<SiteViewer url="https://token.example/" onClose={closed} />);
  expect(screen.getAllByText('このビルドでは、まだブラウザを使えません')).toHaveLength(1);
  // Nothing that says a page is on its way.
  expect(screen.queryByTestId('viewer-cover')).toBeNull();
  expect(screen.queryByText(/token\.example/)).toBeNull();
  await act(async () => void fireEvent.press(screen.getByLabelText('ブラウザを閉じる')));
  expect(closed).toHaveBeenCalledTimes(1);
});
