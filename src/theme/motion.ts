import { Easing } from 'react-native-reanimated';

/** Durations (ms) and curves. */
export const duration = {
  press: 90,
  fast: 150,
  toggle: 300,
  fade: 260,
  sheet: 460,
  pop: 450,
  shake: 400,
  ripple: 550,
  toast: 2200,
  shimmer: 1300,
  spin: 800,
} as const;

export const easing = {
  standard: Easing.bezier(0.25, 0.1, 0.25, 1),
  /** Sheets and the carousel: fast out, soft landing. */
  sheet: Easing.bezier(0.2, 0.9, 0.3, 1),
  /** A small overshoot. */
  overshoot: Easing.bezier(0.3, 1.5, 0.5, 1),
  out: Easing.out(Easing.quad),
} as const;

/** Springs (design v2): things bounce back a little when let go. */
export const spring = {
  /** Controls returning to rest after a press. */
  press: { damping: 14, stiffness: 320, mass: 0.6 },
  /** Things sliding into place (thumbs, capsules, knobs). */
  snap: { damping: 20, stiffness: 260, mass: 0.8 },
  /** Things popping in (dots, checks, digits). */
  pop: { damping: 11, stiffness: 240, mass: 0.7 },
  /** Sheets drawing up. */
  sheet: { damping: 26, stiffness: 240, mass: 0.9 },
} as const;
