import { render, screen } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { ThemeProvider } from '@/theme';

import { BrowserBar } from '../BrowserBar';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));

// Where the keyboard's top is: null while it is closed.
let mockKeyboardTop: number | null = null;
jest.mock('@/components/ui/useKeyboardTop', () => ({ useKeyboardTop: () => mockKeyboardTop }));

const noop = () => {};
const bar = () => (
  <GestureHandlerRootView style={{ flex: 1 }}>
    <ThemeProvider initialPreference="light">
      <BrowserBar screenHeight={2000} canGoBack tabs={1} connected={false} busy={0} warning={false} domain="" loading={false} onQuit={noop} onBack={noop} onTabs={noop} onReload={noop} onAddress={noop} onWallet={noop} />
    </ThemeProvider>
  </GestureHandlerRootView>
);

describe('BrowserBar and the keyboard (owner, 2026-12-16)', () => {
  afterEach(() => {
    mockKeyboardTop = null;
  });

  it('is there while the keyboard is closed', async () => {
    await render(bar());
    expect(screen.getByTestId('browser-bar')).toBeTruthy();
  });

  it('goes away while the keyboard is up, and comes back when it closes', async () => {
    const view = await render(bar());
    mockKeyboardTop = 1200;
    await view.rerender(bar());
    expect(screen.queryByTestId('browser-bar')).toBeNull();
    // What the keyboard covers is kept free under the page, which so ends just above it (the owner, 2026-12-27).
    expect(screen.getByTestId('keyboard-room')).toHaveStyle({ height: 800 });
    mockKeyboardTop = null;
    await view.rerender(bar());
    expect(screen.getByTestId('browser-bar')).toBeTruthy();
    expect(screen.queryByTestId('keyboard-room')).toBeNull();
  });
});
