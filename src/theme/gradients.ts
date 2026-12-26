/**
 * Gradients as CSS strings (React Native 0.88 `backgroundImage`). Design v2
 * keeps gradients for light and colour washes only: the sky glow behind
 * every screen, currency cards (tokenColors.ts) and avatars. Controls are
 * solid.
 */
export type GradientStop = { offset: number; color: string };

export function radialGradient(stops: GradientStop[], shape = '110% 120% at 20% 10%'): string {
  const list = stops.map((s) => `${s.color} ${Math.round(s.offset * 100)}%`).join(', ');
  return `radial-gradient(${shape}, ${list})`;
}

/**
 * The ground of the dark theme from the top of a screen to its foot: a
 * night sky, a vivid deep blue at the top edge that falls off behind the
 * first card (`upper`) and is nearly black below.
 */
export const night = { top: '#0A1E84', upper: '#091A58', middle: '#070F26', foot: '#040814' } as const;
const nightSky = `linear-gradient(180deg, ${night.top} 0%, ${night.upper} 15%, ${night.middle} 45%, ${night.foot} 100%)`;

export const gradients = {
  /**
   * Soft glow at the top of every screen, drawn over `bg`: sky blue on the
   * left and lavender on the right, the two colours of the gem on the app
   * icon. On the top edge: React Native ignores positions outside 0–100%.
   */
  screenGlow:
    'radial-gradient(95% 36% at 24% 0%, rgba(90,205,255,0.36) 0%, rgba(90,205,255,0) 100%), radial-gradient(95% 36% at 84% 0%, rgba(176,150,255,0.30) 0%, rgba(176,150,255,0) 100%)',
  /** The dark one: two faint blue lights on the night sky. */
  screenGlowDark: `radial-gradient(95% 36% at 24% 0%, rgba(50,120,255,0.06) 0%, rgba(50,120,255,0) 100%), radial-gradient(95% 36% at 84% 0%, rgba(60,90,255,0.08) 0%, rgba(60,90,255,0) 100%), ${nightSky}`,
  /**
   * The light on the browser's bar, drawn over `bg`: the ground of the app
   * icon on a low, wide strip. Sky blue comes in from the left end and
   * lavender from the right, as strong as on the icon; the middle, where
   * the gem stands, is the plain pale ground.
   */
  barGlow:
    'radial-gradient(46% 220% at 0% 0%, rgba(90,205,255,0.58) 0%, rgba(90,205,255,0) 100%), radial-gradient(46% 220% at 100% 0%, rgba(176,150,255,0.48) 0%, rgba(176,150,255,0) 100%)',
  /** The same on the dark background: from black to a blue grey, as the screens are. */
  barGlowDark:
    'radial-gradient(46% 220% at 0% 0%, rgba(70,150,255,0.30) 0%, rgba(70,150,255,0) 100%), radial-gradient(46% 220% at 100% 0%, rgba(130,100,255,0.26) 0%, rgba(130,100,255,0) 100%)',
  /** Skeleton shimmer band (horizontal). Colors are filled per scheme. */
  shimmer: (base: string, peak: string) => `linear-gradient(90deg, ${base} 0%, ${peak} 50%, ${base} 100%)`,
} as const;

/** Six avatar colours for addresses and contacts: a diagonal two-tone wash each. */
const AVATAR: Record<string, [string, string]> = {
  blue: ['#0A36D6', '#4F8BFF'],
  violet: ['#6D28D9', '#A78BFA'],
  pink: ['#DB2777', '#FB7BB8'],
  red: ['#DC2626', '#FF8A5C'],
  olive: ['#B7791F', '#F6C343'],
  green: ['#047857', '#34D399'],
};

export function avatarGradient(color: string): string {
  const [a, b] = AVATAR[color] ?? AVATAR.blue;
  return `linear-gradient(135deg, ${a} 0%, ${b} 100%)`;
}
