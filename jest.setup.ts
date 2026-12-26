import { setUpTests } from 'react-native-reanimated';

setUpTests();

jest.mock('react-native-safe-area-context', () =>
  jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

// Gesture Handler 3 installs bindings into the native UI runtime on start-up.
// That runtime does not exist under Jest (web builds of Worklets), so skip it.
for (const path of [
  'react-native-gesture-handler/src/handlers/gestures/installUIRuntimeBindings',
  'react-native-gesture-handler/lib/module/handlers/gestures/installUIRuntimeBindings',
]) {
  jest.mock(path, () => ({ installUIRuntimeBindings: () => {} }));
}

// There is no database under Jest: opening it fails, and what would be kept in it is kept in memory for the length
// of a test file (wallet/appDriver falls back to that by itself). Tests that look at what is kept mock appDriver.
jest.mock('expo-sqlite', () => {
  const none = () => {
    throw new Error('No database under Jest.');
  };
  return { openDatabaseSync: none, openDatabaseAsync: async () => none() };
});

// The phone's language under Jest: Japanese, the language the tests read the screens in (src/i18n starts in it too).
// Tests of other languages set it with setLanguage.
jest.mock('expo-localization', () => {
  const ja = { languageTag: 'ja-JP', languageCode: 'ja', languageScriptCode: null, regionCode: 'JP', textDirection: 'ltr' };
  return { getLocales: () => [ja], useLocales: () => [ja], getCalendars: () => [], useCalendars: () => [] };
});

// expo-network has no phone to ask under Jest: every test starts online, and src/test/fakeNetwork's setNetwork changes it.
jest.mock('expo-network', () => jest.requireActual('./src/test/fakeNetwork').fakeNetworkModule);
afterEach(() => jest.requireActual<typeof import('./src/test/fakeNetwork')>('./src/test/fakeNetwork').resetNetwork());

// A window that says when it is shown, as the phone's does.
jest.mock('react-native/Libraries/Modal/Modal', () => ({ __esModule: true, default: jest.requireActual('./src/test/shownModal').default }));
