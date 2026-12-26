/**
 * How much room a drawn screen (components/ui/Screen, `scroll`) takes on a phone, for a test: nothing is laid out there, so
 * the heights are added up from the styles. Not a layout engine: what these screens use, and rather too high than too low.
 */
import { screen } from '@testing-library/react-native';
import { StyleSheet, type TextStyle, type ViewStyle } from 'react-native';

/** A phone: its screen, its bars, its text size, and how wide a Japanese character is, of its font's size. */
export type Phone = { width: number; height: number; top: number; bottom: number; em: number; fontScale: number };

/** Apple's font (0.9234, measured on macOS 15), and Android's. */
const APPLE = 0.9234;
const NOTO = 1;
export const PHONES = {
  'iPhone 17 (402 x 874)': { width: 402, height: 874, top: 62, bottom: 34, em: APPLE, fontScale: 1 },
  'iPhone 16 (393 x 852)': { width: 393, height: 852, top: 59, bottom: 34, em: APPLE, fontScale: 1 },
  'iPhone 14 (390 x 844)': { width: 390, height: 844, top: 47, bottom: 34, em: APPLE, fontScale: 1 },
  'iPhone SE (375 x 667)': { width: 375, height: 667, top: 20, bottom: 0, em: APPLE, fontScale: 1 },
  'iPhone SE, zoomed (320 x 568)': { width: 320, height: 568, top: 20, bottom: 0, em: APPLE, fontScale: 1 },
  'Android, 412 x 915': { width: 412, height: 915, top: 39, bottom: 24, em: NOTO, fontScale: 1 },
  'Android, 360 x 780 with the three buttons': { width: 360, height: 780, top: 32, bottom: 48, em: NOTO, fontScale: 1 },
} satisfies Record<string, Phone>;

type Part = { type: string; props: { style?: object; contentContainerStyle?: object; numberOfLines?: number }; children: (Part | string)[] | null };
type Style = ViewStyle & TextStyle;

const num = (...v: unknown[]) => Number(v.find((x) => typeof x === 'number') ?? 0);
const styleOf = (n: Part) => (StyleSheet.flatten(n.props.style) ?? {}) as Style;
const words = (n: Part): string => (n.children ?? []).map((c) => (typeof c === 'string' ? c : words(c))).join('');
/** The parts that take room in it: not the words themselves, nor what lies over the others. */
const partsOf = (n: Part) => (n.children ?? []).filter((c): c is Part => typeof c !== 'string' && styleOf(c).position !== 'absolute');
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

const above = (s: Style) => num(s.marginTop, s.marginVertical, s.margin);
const below = (s: Style) => num(s.marginBottom, s.marginVertical, s.margin);
const beside = (s: Style) => num(s.marginLeft, s.marginHorizontal, s.margin) + num(s.marginRight, s.marginHorizontal, s.margin);
const top = (s: Style) => num(s.paddingTop, s.paddingVertical, s.padding);
const bottom = (s: Style) => num(s.paddingBottom, s.paddingVertical, s.padding);
const sides = (s: Style) => num(s.paddingLeft, s.paddingHorizontal, s.padding) + num(s.paddingRight, s.paddingHorizontal, s.padding);

/** How wide each part of `n` may be, `n` itself being `width` wide: in a row, what the others leave. */
function rooms(n: Part, width: number): number[] {
  const s = styleOf(n);
  const parts = partsOf(n);
  const inner = (num(s.width) || width) - sides(s);
  if (s.flexDirection !== 'row') return parts.map((c) => inner - beside(styleOf(c)));
  const fixed = sum(parts.map((c) => num(styleOf(c).width) + beside(styleOf(c)))) + num(s.gap) * Math.max(0, parts.length - 1);
  return parts.map((c) => num(styleOf(c).width) || inner - fixed);
}

/** The height of a part `width` wide, without its margins. */
function high(n: Part, width: number, phone: Phone): number {
  const s = styleOf(n);
  if (typeof s.height === 'number') return s.height;
  if (n.type === 'Text') {
    const char = num(s.fontSize) * phone.fontScale * phone.em;
    // Whole characters only; a Latin one is a little over half as wide.
    const inLine = Math.max(1, Math.floor(width / char));
    const lines = Math.max(1, Math.ceil(sum([...words(n)].map((c) => (/[\u3000-\uffef]/.test(c) ? 1 : 0.6))) / inLine));
    // Without a line height of its own a line is as high as its font: 1.26 of the size in Outfit, the highest the app uses.
    return Math.min(lines, n.props.numberOfLines ?? lines) * num(s.lineHeight, num(s.fontSize) * 1.26) * phone.fontScale;
  }
  const at = rooms(n, width);
  const each = partsOf(n).map((c, i) => above(styleOf(c)) + high(c, at[i], phone) + below(styleOf(c)));
  const content = s.flexDirection === 'row' ? Math.max(0, ...each) : sum(each) + num(s.gap) * Math.max(0, each.length - 1);
  return Math.max(num(s.minHeight), top(s) + content + bottom(s));
}

/** From the top of `n` to the end of the part that says just `text`: of the box around it, where that has a height of its own (a button). */
function endOf(n: Part, text: string, width: number, phone: Phone): number | null {
  const s = styleOf(n);
  if (words(n) === text && (n.type === 'Text' || typeof s.height === 'number')) return high(n, width, phone);
  let y = top(s);
  const at = rooms(n, width);
  for (const [i, c] of partsOf(n).entries()) {
    const inside = endOf(c, text, at[i], phone);
    if (inside !== null) return y + above(styleOf(c)) + inside;
    if (s.flexDirection !== 'row') y += above(styleOf(c)) + high(c, at[i], phone) + below(styleOf(c)) + num(s.gap);
  }
  return null;
}

/** The part of the screen that scrolls, as one part with its own padding, and what is pinned under it (null: nothing is). */
function split(): { scrolled: Part; pinned: Part | null } {
  const within = (n: Part): { scrolled: Part; pinned: Part | null } | null => {
    const parts = partsOf(n);
    const at = parts.findIndex((c) => c.type === 'RCTScrollView');
    if (at < 0) return parts.map(within).find(Boolean) ?? null;
    const scrolled = { type: 'View', props: { style: parts[at].props.contentContainerStyle }, children: partsOf(parts[at]).flatMap(partsOf) };
    return { scrolled, pinned: parts[at + 1] ?? null };
  };
  const found = [screen.toJSON() as unknown as Part | Part[]].flat().map(within).find(Boolean);
  if (!found) throw new Error('nothing scrolls on this screen');
  return found;
}

/** The height of what is pinned to the bottom of the screen, which does not scroll; 0: nothing is. */
export function pinnedHeight(phone: Phone): number {
  const { pinned } = split();
  return pinned ? high(pinned, phone.width, phone) : 0;
}

/**
 * How far the end of what says just `text` lies below what is in view before anyone scrolls: under what is pinned, or past
 * the screen's edge. 0: it is in view.
 */
export function hidden(text: string, phone: Phone): number {
  const end = endOf(split().scrolled, text, phone.width, phone);
  if (end === null) throw new Error(`not in the part that scrolls: ${text}`);
  return Math.max(0, Math.round(end - (phone.height - pinnedHeight(phone))));
}
