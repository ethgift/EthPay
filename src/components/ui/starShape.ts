/** The box the icons are drawn in (Icon). */
export const STAR_BOX = { width: 24, height: 24 } as const;

/** The star of a bookmark (Icon's `star` and `starLine`), as SVG path data in STAR_BOX. */
export const STAR_PATH = 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z';

/**
 * Where a fill laid along the diagonal to the lower right meets the star and leaves it (p = (x + y) / Math.SQRT2):
 * its left point (3.5, 9.7) first, its lower right point (17.2, 19.7) last, each with the half of its 2.2 line
 * round it (1.1 out along the diagonal, 1.1 * Math.SQRT2 in x + y).
 */
const EDGE = 1.1 * Math.SQRT2;
export const STAR_RUN = { start: (13.2 - EDGE) / Math.SQRT2, length: (36.9 - 13.2 + 2 * EDGE) / Math.SQRT2 } as const;
