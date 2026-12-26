import type { TextStyle } from 'react-native';

/**
 * Text styles. Japanese text uses the system font (Hiragino on iOS,
 * Noto Sans CJK on Android) so bold weights render correctly. Numbers,
 * amounts, addresses and Latin words use Outfit: round, clear digits with a
 * little character (design v2; v1 used Inter).
 */
export const fonts = {
  /** Big amounts. */
  numeric: 'Outfit_700Bold',
  /** Addresses, symbols, small numbers. */
  latinBold: 'Outfit_600SemiBold',
  /** The wordmark. */
  display: 'Outfit_800ExtraBold',
} as const;

export const textStyles = {
  /** Screen heading. */
  h1: { fontSize: 28, fontWeight: '800', letterSpacing: -0.5, lineHeight: 38 },
  title: { fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  /** Body text never goes below 16px (docs/SCREENS.md). */
  body: { fontSize: 16, fontWeight: '600', lineHeight: 24 },
  bodyBold: { fontSize: 17, fontWeight: '800' },
  label: { fontSize: 18, fontWeight: '800' },
  button: { fontSize: 18, fontWeight: '800', letterSpacing: 0.2 },
  small: { fontSize: 14, fontWeight: '700' },
  caption: { fontSize: 13, fontWeight: '700' },
  /** Large amounts, around 60px. */
  amount: { fontFamily: fonts.numeric, fontSize: 62, letterSpacing: -1, lineHeight: 68 },
  /** Small numbers and addresses inline with text. */
  num: { fontFamily: fonts.latinBold, letterSpacing: 0.2 },
  key: { fontFamily: fonts.latinBold, fontSize: 30 },
  tab: { fontSize: 12, fontWeight: '800' },
} satisfies Record<string, TextStyle>;
