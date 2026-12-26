/**
 * Color tokens. The chrome is pale (sky, white) and text is ink, so that
 * each currency's own colour (tokenColors.ts) carries meaning ("色＝お金").
 * Solid controls are sky blue, never black: primary buttons and knobs use
 * the flowing fills of flow.ts, and `action` is their flat stand-in for
 * small parts. Earlier looks: git tag `design-v1` (glossy blue) and
 * `design-v2` (ink controls).
 */
export type ColorScheme = 'light' | 'dark';

export type Palette = {
  bg: string;
  surface: string;
  raise: string;
  mute: string;
  ink: string;
  sub: string;
  /** Interactive blue: links, selection, focus, switches. */
  accent: string;
  accentSoft: string;
  onAccent: string;
  /** Small solid controls (chips, number badges). Big ones use the flowing fill of flow.ts. */
  action: string;
  onAction: string;
  /** Floating tab bar and the capsule under its active tab. */
  nav: string;
  navInk: string;
  navOn: string;
  navOnInk: string;
  /** Text and icons on a vivid colour (token cards, danger buttons). */
  onGrad: string;
  danger: string;
  /** Solid fill for danger buttons and the red swipe. */
  dangerFill: string;
  dangerSoft: string;
  ok: string;
  /** Solid fill for "done" marks, with a white tick on it. */
  okFill: string;
  okSoft: string;
  warn: string;
  warnSoft: string;
  /** Dimmed backdrop behind bottom sheets. */
  scrim: string;
  /** Thumb of switches and sliders. Always white. */
  knob: string;
  /**
   * The faint gem of the app icon behind neutral screens and empty lists
   * (GemMark): one pale blue, laid on thinly, so the ground's own light
   * still shows through it.
   */
  watermark: string;
};

export const light: Palette = {
  bg: '#EEF4FB',
  surface: '#FFFFFF',
  raise: '#E2EBF7',
  mute: '#C7D4E7',
  ink: '#0A1222',
  sub: '#566379',
  accent: '#1F5BFF',
  accentSoft: '#E0EAFF',
  onAccent: '#FFFFFF',
  action: '#1F5BFF',
  onAction: '#FFFFFF',
  nav: '#FFFFFF',
  navInk: '#6B7890',
  navOn: '#E0EAFF',
  navOnInk: '#1F5BFF',
  onGrad: '#FFFFFF',
  danger: '#C8281C',
  dangerFill: '#E03A2B',
  dangerSoft: '#FDE8E5',
  ok: '#0B7A4B',
  okFill: '#10A967',
  okSoft: '#DDF3E8',
  warn: '#9A3F06',
  warnSoft: '#FDEEDD',
  scrim: 'rgba(5,10,22,0.52)',
  knob: '#FFFFFF',
  watermark: '#3D9BFF',
};

/**
 * Deep blue night: quiet dark cards on a night sky, which is a vivid deep
 * blue at the top and nearly black below (gradients.ts). No line is drawn
 * around a card. Near the top it is told from the sky by its colour, the
 * sky being the brighter one there, and further down by its brightness.
 * The owner chose this by eye (2026-12-24) over brighter cards. The text
 * on each surface is measured in theme.test.tsx. `bg` is a colour from the
 * middle of that sky, for what is flat: wells inside a card, a screen that
 * is still loading, the bar over a scrolled page. The start picture's own
 * ground (app.json) is the same colour, and changes only with a new build.
 */
export const dark: Palette = {
  ...light,
  bg: '#081127',
  surface: '#14223D',
  raise: '#1E3052',
  mute: '#324872',
  ink: '#F3F7FF',
  sub: '#A5B4CD',
  accent: '#77C2FF',
  accentSoft: '#153264',
  onAccent: '#04122B',
  action: '#2F6BFF',
  onAction: '#FFFFFF',
  nav: '#1E3052',
  navInk: 'rgba(243,247,255,0.67)',
  navOn: 'rgba(111,191,255,0.18)',
  navOnInk: '#ABD9FF',
  danger: '#FF8C80',
  dangerFill: '#E5483A',
  dangerSoft: '#471916',
  ok: '#53E2A0',
  okFill: '#14B870',
  okSoft: '#0F3A28',
  warn: '#FFB570',
  warnSoft: '#452B13',
  scrim: 'rgba(0,0,0,0.62)',
  watermark: '#6FA8FF',
};

export const palettes: Record<ColorScheme, Palette> = { light, dark };

/** '#RRGGBB' → 'rgba(r,g,b,a)'. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
