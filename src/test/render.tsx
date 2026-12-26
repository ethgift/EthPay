import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ThemeProvider, type ThemePreference } from '@/theme';

/** Renders inside the same providers as the app's root layout. */
export function renderWithTheme(ui: ReactElement, preference: ThemePreference = 'light') {
  return render(
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider initialPreference={preference}>{ui}</ThemeProvider>
    </GestureHandlerRootView>,
  );
}
