import { screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useOnSheet } from '@/components/motion/surface';
import { ToastProvider } from '@/components/motion/Toast';
import { renderWithTheme } from '@/test/render';
import { gemFlow, offFlow, themes } from '@/theme';

import { browserLook } from '../sheetLook';

// The sheet reaches these through the notices it draws over itself.
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), router: { back: jest.fn(), push: jest.fn() } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

/** Says what the part it is drawn in is told it sits on. */
function Where() {
  return <Text>{useOnSheet() ? 'on a sheet' : 'on a screen'}</Text>;
}

const inside = () => StyleSheet.flatten(screen.getByTestId('sheet-outline').props.style) as { backgroundColor: string; backgroundImage?: string };

describe("the look of the browser's sheets", () => {
  it("has the gem's colours flowing round a connected site's sheets, and still greys round the others", () => {
    expect(browserLook('light', true)).toEqual({ ground: 'screen', outline: gemFlow, outlineStill: false });
    expect(browserLook('light', false)).toEqual({ ground: 'screen', outline: offFlow('light'), outlineStill: true });
    expect(browserLook('dark', false).outline).toBe(offFlow('dark'));
  });

  it("is made of the bar's ground, and its parts are drawn as on a screen", async () => {
    await renderWithTheme(
      <ToastProvider>
        <BottomSheet visible onClose={() => {}} {...browserLook('light', false)}>
          <Where />
        </BottomSheet>
      </ToastProvider>,
    );
    expect(inside().backgroundColor).toBe(themes.light.colors.bg);
    expect(inside().backgroundImage).toBe(themes.light.gradients.screen);
    expect(screen.getByText('on a screen')).toBeTruthy();
  });

  it('leaves a sheet anywhere else white, its parts on a sheet', async () => {
    await renderWithTheme(
      <ToastProvider>
        <BottomSheet visible onClose={() => {}} outline={gemFlow}>
          <Where />
        </BottomSheet>
      </ToastProvider>,
    );
    expect(inside().backgroundColor).toBe(themes.light.colors.surface);
    expect(inside().backgroundImage).toBeUndefined();
    expect(screen.getByText('on a sheet')).toBeTruthy();
  });
});
