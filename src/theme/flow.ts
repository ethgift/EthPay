import { alpha, type ColorScheme } from './colors';

/**
 * Flowing fills (design v3, "空と光"): solid controls are made of light, not
 * of ink. A primary button, the swipe knob and the send button carry three
 * close colours that drift slowly through each other; a soft light of the
 * same colour falls under them. No gloss, no bevel: the life is in the
 * movement.
 */
export type Flow = {
  /** The three colours the fill drifts through. Text in `on` is readable on each. */
  stops: readonly [string, string, string];
  /** Text and icons on the fill. */
  on: string;
  /** Colour of the soft light under the control. */
  glow: string;
  /**
   * The colour of the faint sign set in the fill (the currency's coin, the
   * gem), when it is not white: black's (theme/tokenColors).
   */
  sign?: string;
  /** A hairline round the control, for a dark fill that would sink into a dark screen. Drawn in the dark scheme only (edgeOn). */
  edge?: string;
};

/**
 * The faint sign set in a flowing control (the currency's coin, the gem):
 * its colour and its strength. White on a colour, stronger where the fill
 * is pale and its letters dark; the fill's own sign colour on a dark fill.
 * The three strengths are for those three cases, since a small sign under
 * an arrow needs more than a large one under a label.
 */
export function flowSign(f: Flow, strength: { white: number; pale: number; own: number }): { color: string; opacity: number } {
  if (f.sign) return { color: f.sign, opacity: strength.own };
  return { color: '#FFFFFF', opacity: f.on === '#FFFFFF' ? strength.white : strength.pale };
}

/** Sky: the app's own colour, for actions that are not about one currency. */
export const brandFlow: Flow = { stops: ['#2A8CFF', '#1F5BFF', '#5B5BFF'], on: '#FFFFFF', glow: '#1F5BFF' };

/**
 * The run of colours down the gem of the app icon (sky, blue, violet):
 * wider apart than the brand's, for thin lines where the drift has to be
 * seen (the step bars, the line round the browser's sheets).
 */
export const gemFlow: Flow = { stops: ['#4CC3FF', '#1F5BFF', '#8D63FF'], on: '#FFFFFF', glow: '#4C7DFF' };

/**
 * The cover over a page of the browser while it loads: greys drifting
 * through each other, so the eye is not met by the white of an empty
 * page. From black to a dark grey on the dark theme, from a light to a
 * dark grey on the light one (the owner's choice, 2026-12-08). Nothing is
 * written on it.
 */
const loadingFlows: Record<ColorScheme, Flow> = {
  light: { stops: ['#E3E6EB', '#B3B9C4', '#7D8592'], on: '#FFFFFF', glow: '#B3B9C4' },
  dark: { stops: ['#000000', '#15171C', '#2B2E36'], on: '#FFFFFF', glow: '#15171C' },
};
export function loadingFlow(scheme: ColorScheme): Flow {
  return loadingFlows[scheme];
}

/**
 * The gem's colours gone: greys, for the browser's own parts on a site that
 * is not connected (the wallet button's gem, the line round its sheets).
 * They do not drift: nothing is live there.
 */
const offFlows: Record<ColorScheme, Flow> = {
  light: { stops: ['#BCC6D4', '#99A5B7', '#7C889C'], on: '#FFFFFF', glow: '#99A5B7' },
  dark: { stops: ['#7A8598', '#59647A', '#404A5E'], on: '#FFFFFF', glow: '#59647A' },
};
export function offFlow(scheme: ColorScheme): Flow {
  return offFlows[scheme];
}

/** Red, for refusing and deleting. */
export const dangerFlow: Flow = { stops: ['#F4573E', '#E03A2B', '#D42A5A'], on: '#FFFFFF', glow: '#E03A2B' };

/** Samples per half wave: enough that the eye sees a curve, not straight pieces. */
const SAMPLES = 12;

/**
 * Colour stops for `halves` half waves of the flow. The colours swing
 * a → c → a like a slow wave (a cosine), so there is no crease where the
 * direction turns; straight pieces between three stops would show one.
 */
function waveStops(f: Flow, halves: number): string {
  return flowWave(f, halves)
    .map((s) => `${s.color} ${(s.offset * 100).toFixed(2)}%`)
    .join(', ');
}

/**
 * The same stops as values (offset 0 to 1), for a gradient that is not
 * written as CSS: the gem drawn alone (FlowGem), whose fill is an SVG's.
 */
export function flowWave(f: Flow, halves: number): { offset: number; color: string }[] {
  const n = SAMPLES * halves;
  const stops: { offset: number; color: string }[] = [];
  for (let i = 0; i <= n; i++) {
    const along = (1 - Math.cos((i / SAMPLES) * Math.PI)) / 2;
    stops.push({ offset: i / n, color: mixRamp(f.stops, along) });
  }
  return stops;
}

/** The fill at rest: the three colours side by side. */
export function flowGradient(f: Flow, angle = 90): string {
  return `linear-gradient(${angle}deg, ${waveStops(f, 1)})`;
}

/**
 * The strip that slides behind a control, three times as wide as the
 * control. Its pattern repeats after two widths, so sliding it by two
 * widths loops without a seam.
 */
export function flowStrip(f: Flow): string {
  return `linear-gradient(90deg, ${waveStops(f, 3)})`;
}

/**
 * The colours laid along the diagonal, to the lower right, `halves` half
 * waves from corner to corner: for the gem of the app icon, which carries
 * one half wave from one edge of the gem to the other (BrandMark).
 */
export function flowDiagonal(f: Flow, halves: number): string {
  return `linear-gradient(135deg, ${waveStops(f, halves)})`;
}

/** The light a flowing control casts on the surface under it. */
export function flowGlow(f: Flow, scheme: ColorScheme): string {
  return scheme === 'dark' ? `0 8px 28px ${alpha(f.glow, 0.5)}` : `0 12px 26px ${alpha(f.glow, 0.34)}`;
}

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `hex` mixed with white by `k` (0 to 1): for coloured text on the dark background. */
export function lighten(hex: string, k: number): string {
  return `#${channels(hex)
    .map((v) => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
}

/** The colour at `f` (0 to 1) along a three-colour ramp, as '#RRGGBB'. */
export function mixRamp(ramp: readonly [string, string, string], f: number): string {
  const x = Math.min(1, Math.max(0, f)) * 2;
  const [from, to] = x < 1 ? [ramp[0], ramp[1]] : [ramp[1], ramp[2]];
  const k = x < 1 ? x : x - 1;
  const a = channels(from);
  const b = channels(to);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
