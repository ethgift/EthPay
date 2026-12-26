import { type ColorScheme } from './colors';

/**
 * Shadows as CSS `box-shadow` strings (React Native 0.88 `boxShadow`): one
 * soft ambient shadow for surfaces and one deeper one for things that
 * float. No gloss, no inner highlights. Controls of flowing colour cast a
 * light of their own colour instead (`flowGlow` in flow.ts).
 */
export type Shadows = {
  /** Plain surfaces such as cards, pills and keys. */
  soft: string;
  /** Floating parts such as the tab bar and the selected segment. */
  float: string;
  /** Focus ring of inputs. */
  focus: string;
  /** Knob of switches and sliders. */
  knob: string;
  /** Bottom sheet. */
  sheet: string;
  none: string;
};

const none = '0 0 0 transparent';

export const shadows: Record<ColorScheme, Shadows> = {
  light: {
    soft: '0 6px 20px rgba(24,72,150,0.07)',
    float: '0 14px 34px rgba(10,24,60,0.20)',
    focus: '0 0 0 3px rgba(31,91,255,0.40)',
    knob: '0 2px 8px rgba(10,18,34,0.22)',
    sheet: '0 -12px 40px rgba(5,10,22,0.22)',
    none,
  },
  dark: {
    // No shadow is seen on a dark ground, and no line is drawn: colour alone separates surfaces there.
    soft: none,
    float: '0 14px 34px rgba(0,0,0,0.6)',
    focus: '0 0 0 3px rgba(111,191,255,0.45)',
    knob: '0 2px 8px rgba(0,0,0,0.4)',
    sheet: '0 -12px 40px rgba(0,0,0,0.5)',
    none,
  },
};
