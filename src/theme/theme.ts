import { palettes, type ColorScheme, type Palette } from './colors';
import { brandFlow, dangerFlow, type Flow } from './flow';
import { gradients } from './gradients';
import { radius, size, space } from './metrics';
import { shadows, type Shadows } from './shadows';
import { textStyles } from './typography';

export type Theme = {
  scheme: ColorScheme;
  colors: Palette;
  shadows: Shadows;
  gradients: {
    /** Glow at the top of every screen. */
    screen: string;
    /** The same light on the browser's bar (drawn over `bg`, as the screen's is). */
    bar: string;
    shimmer: string;
  };
  /** Flowing fills of solid controls (flow.ts). */
  flow: { brand: Flow; danger: Flow };
  space: typeof space;
  radius: typeof radius;
  size: typeof size;
  type: typeof textStyles;
};

export function makeTheme(scheme: ColorScheme): Theme {
  const colors = palettes[scheme];
  return {
    scheme,
    colors,
    shadows: shadows[scheme],
    gradients: {
      screen: scheme === 'dark' ? gradients.screenGlowDark : gradients.screenGlow,
      bar: scheme === 'dark' ? gradients.barGlowDark : gradients.barGlow,
      shimmer: gradients.shimmer(colors.raise, colors.mute),
    },
    flow: { brand: brandFlow, danger: dangerFlow },
    space,
    radius,
    size,
    type: textStyles,
  };
}

export const themes: Record<ColorScheme, Theme> = {
  light: makeTheme('light'),
  dark: makeTheme('dark'),
};
