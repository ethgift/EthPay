/**
 * The colours of the fee sheet. The meter's five bands run from quiet to busy: green, sea, sky, amber, red (each a
 * fifth of the last 30 days' hours). The fee slider runs from cheap to fast: green, sky, violet (the app's own
 * colours on the fast side, so that "fast" does not read as a warning).
 */
export const BAND_COLORS = ['#19B97B', '#3FCBC2', '#4CB4FF', '#FFAE42', '#F25141'] as const;

export const FEE_RAMP = ['#19B97B', '#4CB4FF', '#7A5CFF'] as const;
