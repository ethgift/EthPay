/** Every digit of an amount is on the screen, whatever its length (audit A4, C273). */
import { screen } from '@testing-library/react-native';
import { StyleSheet, type TextStyle } from 'react-native';

import { renderWithTheme } from '@/test/render';

import { AmountText, fitAmount } from '../AmountText';

let mockWindow = { width: 360, height: 780, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));

// Outfit Bold's own widths (hmtx / 1000), as in the font file.
const EM: Record<string, number> = { '0': 0.666, '1': 0.378, '2': 0.564, '3': 0.559, '4': 0.609, '5': 0.56, '6': 0.573, '7': 0.527, '8': 0.562, '9': 0.573, '.': 0.3, ',': 0.283, '’': 0.261 };
const widthOf = (text: string, s: TextStyle) => [...text].reduce((w, c) => w + EM[c] * s.fontSize! + (s.letterSpacing ?? 0), 0);
const styleAt = (size: number) => ({ fontSize: size, lineHeight: size + 6, letterSpacing: -1 });

const LONG = ['1.274244691674735913', '128,450.333333333333333333', '128,450.000000000000000001', '115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457.584007913129639935'];

const drawn = async (text: string, size: number, margin?: number) => {
  const view = await renderWithTheme(<AmountText text={text} color="#000" style={styleAt(size)} margin={margin} />);
  const chars = screen.getByLabelText(text).children as unknown as { props: { style: TextStyle; allowFontScaling?: boolean }; children: string[] }[];
  const out = { text: chars.map((c) => c.children.join('')).join(''), style: StyleSheet.flatten(chars[0].props.style)!, scales: chars.some((c) => c.props.allowFontScaling !== false) };
  await view.unmount();
  return out;
};

it.each([320, 360, 375, 411, 430])('a long amount is drawn whole, smaller, between the margins of a screen %s wide', async (width) => {
  mockWindow = { ...mockWindow, width, fontScale: 1 };
  for (const text of LONG) {
    const got = await drawn(text, 42);
    expect(got.text).toBe(text);
    expect(widthOf(text, got.style)).toBeLessThanOrEqual(width - 28 + 0.01);
  }
  expect((await drawn(LONG[1], 42)).style.fontSize).toBeGreaterThan(20);
});

it('the amounts people type stay as large as they were', () => {
  for (const [text, size] of [['0', 68], ['1,050', 68], ['128,450', 68], ['1,234,567', 52], ['100,000.06', 52], ['12,345.67890', 42]] as const) {
    const style = styleAt(size);
    expect(fitAmount(text, style, 360 - 28)).toBe(style);
  }
});

it.each([1.353, 2.143, 3.571])('an iPhone with text %s: larger, but never past the edges', async (fontScale) => {
  mockWindow = { ...mockWindow, width: 375, fontScale };
  for (const text of ['0', '128,450', '1,234,567', ...LONG]) {
    const got = await drawn(text, 68);
    expect(got.scales).toBe(false);
    expect(widthOf(text, got.style)).toBeLessThanOrEqual(375 - 28 + 0.01);
  }
  expect((await drawn('0', 68)).style.fontSize).toBeCloseTo(68 * 1.35, 0);
});
