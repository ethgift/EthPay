/**
 * The points of a note (the owner's decision D11 of 2026-12-24): each has its dot in the middle of its first line at any text
 * size. The height of that line is the phone's to say: worked out as the line height times `fontScale` it is too high on
 * Android 14 and later, which let large text grow by less, and the dot stood too low (found 2026-12-24).
 */
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet, type TextStyle, type ViewStyle } from 'react-native';

import { Points } from '../Points';

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }) }));

const STYLE = { fontSize: 13, lineHeight: 22, fontWeight: '600' as const };
const styleOf = (part: { props: { style?: object } } | null) => (StyleSheet.flatten(part?.props.style) ?? {}) as ViewStyle & TextStyle;

it.each([1, 2])('text %i times as large: the dot is in the middle of a line that the phone itself lays out', async (fontScale) => {
  mockFontScale = fontScale;
  await render(<Points items={['一つ目', '二つ目']} color="#111111" style={STYLE} />);
  const dots = screen.getAllByTestId('point');
  expect(dots).toHaveLength(2);
  for (const dot of dots) {
    const { position, top, height, marginTop, width } = styleOf(dot);
    expect({ position, top, height, marginTop }).toEqual({ position: 'absolute', top: '50%', height: 4, marginTop: -2 });
    // What it is in the middle of: one line, of the points' own style, and not stretched to the height of a point of two.
    const line = dot.parent!;
    expect(styleOf(line)).toEqual({ width, alignSelf: 'flex-start' });
    expect(styleOf(within(line).getByText(' ', { normalizer: (x) => x }))).toEqual(STYLE);
  }
});
