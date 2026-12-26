/** Spacing, corner radii and part sizes taken from the mockups. */

export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  /**
   * The side margin of every page and bar: 14, about 6/10 of the 24 it was (owner, 2026-12-17: one narrower margin
   * everywhere, Home and the tab bar too). Inner padding of cards, rows and sheets is not this.
   */
  screen: 14,
} as const;

export const radius = {
  sm: 14,
  md: 18,
  lg: 24,
  card: 28,
  hero: 36,
  pill: 999,
} as const;

export const size = {
  /** Minimum height of anything tappable (docs/SCREENS.md). */
  touch: 44,
  button: 62,
  buttonSecondary: 58,
  pill: 44,
  back: 48,
  field: 72,
  key: 64,
  swipe: 76,
  swipeKnob: 62,
  switchWidth: 60,
  switchHeight: 36,
  segment: 52,
  tabBar: 68,
  icon: 26,
} as const;
