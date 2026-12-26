import { t } from '@/i18n';

import { alpha, dark, type ColorScheme } from './colors';
import type { Flow } from './flow';
import { night } from './gradients';

/**
 * 色＝お金: every currency has its own colour, and the screen takes it on
 * wherever that currency is the subject (its card on Home, the amount, the
 * confirmation, the QR frame, the swipe, the "sent" screen). The colour is
 * how people tell currencies apart without reading.
 */
export type TokenColor = {
  /** The currency's colour. */
  main: string;
  /** Darker end of the card gradient. */
  deep: string;
  /** Lighter end of the card gradient. */
  light: string;
  /** Text and icons on the colour. */
  on: string;
  /** Pale tint for chips on the neutral background (light scheme). */
  soft: string;
  /** Buttons and knobs in this currency: three close colours that drift (flow.ts). */
  flow: readonly [string, string, string];
  /** The amount slider: the colour it starts in, passes through, and ends in at "everything". */
  ramp: readonly [string, string, string];
  /**
   * The colour of the currency's sign where it is set faint in the colour
   * (the coin in a card, in a button, behind a screen), when that is not
   * white. Only black has one: the average colour of the token's logo,
   * or a light grey (tokenColor). On the dark background such a colour
   * also gets a hairline in this colour round its cards and buttons, not
   * to sink into it.
   */
  sign?: string;
  /**
   * What stands for the colour in small marks on the dark background
   * (dots, rings, chips, the slider), for a colour too dark to be seen
   * there: see tokenAccent.
   */
  night?: Accent;
  /** The same on the light background, for a colour too pale to be seen there. */
  day?: Accent;
};

type Accent = Pick<TokenColor, 'main' | 'deep' | 'light' | 'on' | 'soft' | 'ramp'>;

const INK = '#0A1222';

export const TOKEN_BLACK = 900;
export const TOKEN_GRAPHITE = 901;
export const TOKEN_SLATE = 902;

/** The colour a listed currency has until its owner picks another: its own, or one of the palette by its number. */
const KNOWN: Record<string, TokenColor | number> = {
  // Blue, as on JPYC's own mark.
  JPYC: {
    main: '#1F5BFF',
    deep: '#0A36D6',
    light: '#5C8DFF',
    on: '#FFFFFF',
    soft: '#E0EAFF',
    flow: ['#2A8CFF', '#1F5BFF', '#4A4FF0'],
    ramp: ['#4CCBFF', '#1F5BFF', '#8A3DFF'],
  },
  // Black, as any token's black: the owner's choice for COINU (2026-12-07). Nothing else about it is COINU's own.
  COINU: TOKEN_BLACK,
  ETH: {
    main: '#6366F1',
    deep: '#4338CA',
    light: '#8E90FF',
    on: '#FFFFFF',
    soft: '#E6E7FF',
    flow: ['#7484FF', '#6366F1', '#8B4DF0'],
    ramp: ['#7CC8FF', '#6366F1', '#C04DFF'],
  },
  POL: {
    main: '#8B5CF6',
    deep: '#6D28D9',
    light: '#AE8CFF',
    on: '#FFFFFF',
    soft: '#EDE5FF',
    flow: ['#A07BFF', '#8B5CF6', '#B44AE0'],
    ramp: ['#C3A6FF', '#8B5CF6', '#F04FB0'],
  },
};

function hsl(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

/** The hue the app gives a token the owner added: it comes from the id, so it is always the same. */
export function hueOfId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

/**
 * The colours the owner can pick for a token, as the numbers kept with
 * the token (its `hue`):
 *
 * - 0 to 359: a hue, in its bright tone;
 * - 400 to 759: the same hue (the number less 400) in a deep tone;
 * - 900 and up: black and the greys;
 * - 1000 to 1359: the same hue (the number less 1000) in a light tone.
 *
 * Twenty-three are offered (TOKEN_PALETTE): with the app's own colour
 * for the token that makes twenty-four, four rows of six. Most are bright
 * or light; only a few are dark (the owner's wish, 2026-12-08). A number
 * that is not offered still gives its colour, so a choice made in another
 * version of the app is kept.
 */
export const TOKEN_HUES = [0, 18, 32, 44, 100, 140, 172, 196, 218, 238, 255, 285, 325, 345] as const;

const LIGHT = 1000;
/** The light tones offered: pink, mint, sky, lavender. */
export const TOKEN_LIGHT = [345, 150, 200, 265].map((h) => LIGHT + h);

const DEEP = 400;
/** The deep tones offered: wine, forest, navy. */
export const TOKEN_DEEP = [345, 140, 218].map((h) => DEEP + h);

/** Black and one grey are offered. Graphite is no longer, but a token that has it keeps it. */
export const TOKEN_NEUTRALS = [TOKEN_BLACK, TOKEN_SLATE] as const;

/** Every colour offered for a token, in the order shown (7-8 ②, 7-9 編集). */
export const TOKEN_PALETTE: readonly number[] = [...TOKEN_HUES, ...TOKEN_LIGHT, ...TOKEN_DEEP, ...TOKEN_NEUTRALS];

/** What a colour of the palette is called, for a screen reader. */
export function tokenColourName(code: number): string {
  if (code === TOKEN_BLACK) return t('黒');
  if (code === TOKEN_GRAPHITE) return t('濃いグレー');
  if (code === TOKEN_SLATE) return t('グレー');
  if (code >= LIGHT && code < LIGHT + 360) return t('明るい色 {hue}', { hue: code - LIGHT });
  return code >= DEEP && code < DEEP + 360 ? t('濃い色 {hue}', { hue: code - DEEP }) : t('色 {hue}', { hue: code });
}

/**
 * The light grey that black carries its sign and its hairline in when
 * the token's logo gives no colour for them: there is no logo, or the
 * logo is dark itself (tokenColor).
 */
export const BLACK_SIGN = '#C7CCD6';

const NEUTRAL: Record<number, TokenColor> = {
  [TOKEN_BLACK]: {
    main: '#0B0B0D',
    deep: '#000000',
    light: '#24262C',
    on: '#FFFFFF',
    soft: '#E4E4EA',
    flow: ['#24262C', '#0B0B0D', '#000000'],
    ramp: ['#8A8A93', '#2A2A30', '#000000'],
    sign: BLACK_SIGN,
    night: { main: BLACK_SIGN, deep: '#9AA1AE', light: '#E6E9EF', on: INK, soft: '#EEF0F4', ramp: ['#F1F3F7', BLACK_SIGN, '#7F8794'] },
  },
  [TOKEN_GRAPHITE]: {
    main: '#3A3F4B',
    deep: '#23262E',
    light: '#5A6070',
    on: '#FFFFFF',
    soft: '#E6E8ED',
    flow: ['#4A5060', '#3A3F4B', '#2A2E38'],
    ramp: ['#9AA1AE', '#3A3F4B', '#15171C'],
    night: { main: '#9AA1AE', deep: '#7F8794', light: BLACK_SIGN, on: INK, soft: '#EEF0F4', ramp: ['#E6E9EF', '#9AA1AE', '#5A6070'] },
  },
  [TOKEN_SLATE]: {
    main: '#667085',
    deep: '#4A5263',
    light: '#8A93A6',
    on: '#FFFFFF',
    soft: '#E9ECF1',
    flow: ['#77819A', '#667085', '#525B6E'],
    ramp: ['#B3BAC8', '#667085', '#3A3F4B'],
  },
};

const accentOf = (c: TokenColor): Accent => ({ main: c.main, deep: c.deep, light: c.light, on: c.on, soft: c.soft, ramp: c.ramp });

/**
 * A hue in its light tone, with dark letters on it. On the light
 * background its small marks are in the bright tone, to be seen there.
 */
function pale(h: number): TokenColor {
  const main = hsl(h, 90, 74);
  return {
    main,
    deep: hsl(h, 84, 64),
    light: hsl(h, 96, 84),
    on: INK,
    soft: hsl(h, 90, 94),
    flow: [hsl((h + 346) % 360, 90, 78), main, hsl((h + 16) % 360, 86, 68)],
    ramp: [hsl((h + 330) % 360, 96, 84), main, hsl((h + 40) % 360, 86, 60)],
    day: accentOf(colorOfHue(h)),
  };
}

/** A hue in its deep tone. On the dark background its small marks are in the bright tone, to be seen there. */
function deep(h: number): TokenColor {
  const main = hsl(h, 62, 30);
  const bright = colorOfHue(h);
  return {
    main,
    deep: hsl(h, 70, 20),
    light: hsl(h, 58, 44),
    on: '#FFFFFF',
    soft: hsl(h, 50, 92),
    flow: [hsl((h + 346) % 360, 60, 35), main, hsl((h + 18) % 360, 64, 24)],
    ramp: [hsl((h + 330) % 360, 70, 56), main, hsl((h + 40) % 360, 70, 26)],
    night: accentOf(bright),
  };
}

/** Yellows and golds: too light for white letters, so they get dark ones. */
const isSunny = (h: number) => h > 35 && h < 65;

function sunny(h: number): TokenColor {
  const main = hsl(h, 100, 55);
  return {
    main,
    deep: hsl(h - 5, 100, 50),
    light: hsl(h + 3, 100, 68),
    on: INK,
    soft: hsl(h + 3, 100, 90),
    flow: [hsl(h + 5, 100, 65), main, hsl(h - 9, 100, 52)],
    ramp: [hsl(h + 9, 100, 70), main, hsl(h - 26, 100, 55)],
  };
}

/**
 * Every shade a token needs, from the number kept with it: a hue, a hue
 * in its deep or its light tone, or black or a grey (see TOKEN_HUES). A number that is
 * none of these is read as a hue, so a colour from a newer version of the
 * app still gives some colour.
 */
export function colorOfHue(code: number): TokenColor {
  if (NEUTRAL[code]) return NEUTRAL[code];
  if (code >= DEEP && code < DEEP + 360) return deep(code - DEEP);
  if (code >= LIGHT && code < LIGHT + 360) return pale(code - LIGHT);
  const h = ((code % 360) + 360) % 360;
  if (isSunny(h)) return sunny(h);
  const main = hsl(h, 70, 50);
  return {
    main,
    deep: hsl(h, 76, 38),
    light: hsl(h, 80, 64),
    on: '#FFFFFF',
    soft: hsl(h, 80, 93),
    flow: [hsl((h + 342) % 360, 74, 54), main, hsl((h + 22) % 360, 72, 46)],
    ramp: [hsl((h + 320) % 360, 90, 68), main, hsl((h + 45) % 360, 85, 55)],
  };
}

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `hex` mixed with `other` by `k` (0 to 1). */
function mix(hex: string, other: string, k: number): string {
  const a = channels(hex);
  const b = channels(other);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** WCAG relative luminance of '#RRGGBB', 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How far two colours stand apart, 1 (the same) to 21 (black and white), as WCAG counts it. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * What tokenColor is told about a token. `imitates`: an added token, or an added network's own currency (audit A2-L51),
 * that reads as a listed currency (registry).
 */
type Coloured = { id: string; symbol: string; hue?: number; noImage?: boolean; imitates?: string; sameAs?: string };

let logoColourOf: (token: Coloured) => string | null = () => null;

/**
 * Where the average colour of a token's logo comes from ('#RRGGBB', or
 * null without a logo). The app hands this over once at start
 * (app/_layout.tsx): the pictures are kept by the wallet, and the theme
 * does not reach for them itself. Until then, and in tests, no token has
 * a logo colour.
 */
export function provideLogoColours(of: (token: Coloured) => string | null) {
  logoColourOf = of;
}

const inLogoColour = new Map<string, TokenColor>();

/**
 * Black with the token's logo: the sign, the hairline and the small
 * marks on the dark background take the logo's average colour. A logo
 * that is dark itself (less than 3 to 1 against the black) would not be
 * seen there any better than the black, so it leaves the light grey.
 */
function withLogoColour(c: TokenColor, logo: string | null): TokenColor {
  if (!logo || !/^#[0-9A-Fa-f]{6}$/.test(logo) || contrast(logo, c.main) < 3) return c;
  const key = `${c.main}${logo.toUpperCase()}`;
  let made = inLogoColour.get(key);
  if (!made) {
    made = {
      ...c,
      sign: logo,
      night: {
        main: logo,
        deep: mix(logo, '#000000', 0.2),
        light: mix(logo, '#FFFFFF', 0.4),
        on: contrast(logo, INK) >= contrast(logo, '#FFFFFF') ? INK : '#FFFFFF',
        soft: mix(logo, '#FFFFFF', 0.82),
        ramp: [mix(logo, '#FFFFFF', 0.45), logo, mix(logo, '#000000', 0.3)],
      },
    };
    inLogoColour.set(key, made);
  }
  return made;
}

/**
 * A currency's colour. The listed currencies have their own (JPYC blue,
 * COINU black…), and only they do: a token the owner added is never given
 * one of those for having the same symbol, or a fake "JPYC" would look
 * like the real one. It gets the hue the owner chose, or one from its id.
 *
 * Black, for whichever token and however it came to it, cannot be seen
 * on the dark background. So its sign, its hairline and its small marks
 * there are in the average colour of the token's logo; in a light grey
 * when it has no logo, when its owner chose the letter over the logo, or
 * when the logo is dark too.
 */
export function tokenColor(token: Coloured | undefined | null): TokenColor {
  if (!token) return KNOWN.JPYC as TokenColor;
  const c = plainColor(token);
  return c.sign && !token.noImage ? withLogoColour(c, logoColourOf(token)) : c;
}

function plainColor(token: Coloured): TokenColor {
  // An added token, or an added network's own currency (audit A2-L51), that reads as a listed currency is grey, whatever
  // was chosen for it: never dressed as the real one (audit L11).
  // So is JPYC on a network the owner added, which only the endpoint they typed says it is (audit A4-L20).
  if (token.imitates || token.sameAs) return colorOfHue(TOKEN_SLATE);
  // The colour the owner chose comes first, also for a listed currency (7-9).
  if (token.hue !== undefined) return colorOfHue(token.hue);
  // A listed currency's id ends in its symbol (`ethereum:JPYC`); an added token's ends in its address.
  const listed = token.id.endsWith(`:${token.symbol}`) ? KNOWN[token.symbol] : undefined;
  if (typeof listed === 'number') return colorOfHue(listed);
  return listed ?? colorOfHue(hueOfId(token.id));
}

/** The card fill: a diagonal wash from the deep to the light end of the colour. */
export function tokenGradient(c: TokenColor): string {
  return `linear-gradient(135deg, ${c.deep} 0%, ${c.main} 55%, ${c.light} 100%)`;
}

/** A card of a currency (its card on Home, the card on the confirmation, the screen it fills after a send). */
export type TokenFace = {
  /** What the card is filled with. */
  gradient: string;
  /** The flat colour of the face. */
  main: string;
  /** Text and icons on it. */
  on: string;
  /** Text on a part that is itself filled with `on` (the button on the screen after a send). */
  onOn: string;
  /** The currency's sign, large and faint behind the amount: its colour, and its strength on a card and over a whole screen. */
  sign: { color: string; card: number; screen: number };
  /** A pale patch on the face (behind a chip or the small mark; the track of a ring): its colour and strength. */
  patch: { color: string; opacity: number };
  /** The status bar over a screen filled with it. */
  bar: 'light' | 'dark';
  /** A hairline round the card, for a dark face that would sink into a dark screen. Drawn in the dark scheme only (edgeOn). */
  edge: string | null;
  /** The shadow under the card. */
  glow: string;
};

/**
 * How a currency's cards look: the colour itself, with white or ink on
 * it and its sign faint in white. Black carries its sign in a colour of
 * its own (TokenColor.sign) and has a hairline in it, which is drawn on
 * the dark background only: on the light one black is plain to see.
 */
export function tokenFace(c: TokenColor): TokenFace {
  const white = c.on === '#FFFFFF';
  const base = {
    gradient: tokenGradient(c),
    main: c.main,
    on: c.on,
    onOn: white ? c.deep : c.main,
    glow: tokenGlow(c),
  };
  if (c.sign) {
    return {
      ...base,
      onOn: c.main,
      sign: { color: c.sign, card: 0.22, screen: 0.16 },
      patch: { color: '#FFFFFF', opacity: 0.16 },
      bar: 'light',
      edge: alpha(c.sign, 0.32),
    };
  }
  return {
    ...base,
    sign: { color: '#FFFFFF', card: white ? 0.16 : 0.3, screen: white ? 0.1 : 0.22 },
    patch: { color: white ? '#FFFFFF' : INK, opacity: white ? 0.22 : 0.1 },
    bar: white ? 'light' : 'dark',
    edge: null,
  };
}

/** The hairline of a dark card or control, where it is drawn: on the dark background only. */
export function edgeOn(scheme: ColorScheme, edge: string | null | undefined): string | null {
  return scheme === 'dark' && edge ? edge : null;
}

/**
 * The currency's colour for small marks on the neutral background: dots,
 * rings, chips, the amount slider, a tick. It is the colour itself, but
 * for a colour too dark to be seen on the dark background (black, the
 * deep tones) or too pale on the light one (the light tones), which is
 * drawn there in a colour that stands for it. Cards, buttons and the
 * light of a screen do not use this: they are the colour itself in both
 * schemes.
 */
export function tokenAccent(c: TokenColor, scheme: ColorScheme): TokenColor {
  const other = scheme === 'dark' ? c.night : c.day;
  return other ? { ...c, ...other } : c;
}

/** Coloured shadow under a card or knob of that colour. */
export function tokenGlow(c: TokenColor, strength = 0.34): string {
  return `0 14px 30px ${alpha(c.main, strength)}`;
}

/**
 * The currency's colour as a flowing fill for buttons and knobs. Black
 * carries its sign in a colour of its own and has a hairline, as its
 * cards do.
 */
export function tokenFlow(c: TokenColor): Flow {
  const flow: Flow = { stops: c.flow, on: c.on, glow: c.main };
  return c.sign ? { ...flow, sign: c.sign, edge: alpha(c.sign, 0.32) } : flow;
}

/** Soft halo in the currency's colour at the top of the screen in the light theme (drawn over `bg`). */
export function tokenHalo(c: TokenColor, strength = 0.3): string {
  return `radial-gradient(120% 38% at 50% 0%, ${alpha(c.main, strength)} 0%, ${alpha(c.main, 0)} 100%)`;
}

const linear = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const encoded = (v: number) => Math.round(255 * (v <= 0.0030402 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** How much of a colour's brightness is its blue, 0 to 1. */
const blueShare = (hex: string) => (0.0722 * linear(channels(hex)[2])) / luminance(hex);

/**
 * `hex` darkened to be as full a colour as the blue `like`, its hue kept;
 * one that is darker already stays. Blue looks full while it is dark, and
 * yellow or green of the same brightness looks brown or grey: the less
 * blue a colour has, the brighter it may be, up to a third more. A grey has
 * no colour to show and gets none of that.
 */
function darkenedTo(hex: string, like: string): string {
  const rgb = channels(hex).map(linear);
  const fullness = 1 - Math.min(...rgb) / Math.max(...rgb);
  const more = 1 + 0.35 * fullness * (1 - Math.min(1, blueShare(hex) / blueShare(like)));
  const k = Math.min(1, (luminance(like) * more) / luminance(hex));
  return `#${rgb.map((v) => encoded(v * k).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/**
 * The night sky of a currency's screens in the dark theme (色＝お金): the
 * sky of the other screens (gradients.ts) in the currency's own colour,
 * each part as full as the blue is there. It is the darker, fuller end of
 * the currency's cards, darkened further; a colour whose dark end is darker
 * than the sky (black, the deep tones) gives a lighter one of its own. A
 * pale colour gives the full tone of its hue.
 */
export function tokenSky(c: TokenColor): { top: string; upper: string; middle: string; foot: string } {
  const { deep, main, light } = c.day ?? c;
  const from = [deep, main].find((x) => luminance(x) >= luminance(night.upper)) ?? light;
  // Under the top edge black soon is black.
  const upper = from === light ? mix(light, main, 0.5) : from;
  return { top: darkenedTo(from, night.top), upper: darkenedTo(upper, night.upper), middle: darkenedTo(from, night.middle), foot: night.foot };
}

/** That sky as a gradient. It is opaque: over another one it hides it. */
export function tokenSkyImage(c: TokenColor): string {
  const s = tokenSky(c);
  return `linear-gradient(180deg, ${s.top} 0%, ${s.upper} 15%, ${s.middle} 45%, ${s.foot} 100%)`;
}

/** How much a currency's faint sign stands out from the night sky under it, as a contrast. */
const SIGN_CONTRAST = 1.6;

/**
 * The currency's sign behind a whole screen (TokenBackdrop): its colour
 * and its strength. In the dark theme the strength is what it takes to be
 * seen, so a sign of any colour stands out alike; it stops where quiet
 * text over the sign would be hard to read as high up as there is any,
 * beside the heading, half way between `top` and `upper`.
 */
export function backdropSign(c: TokenColor, scheme: ColorScheme): { color: string; opacity: number } {
  if (scheme === 'light') return { color: c.sign ?? c.main, opacity: c.sign ? 0.26 : 0.14 };
  const color = c.sign ?? c.light;
  const sky = tokenSky(c);
  const seen = (opacity: number) => contrast(mix(sky.upper, color, opacity), sky.upper) >= SIGN_CONTRAST;
  const beside = mix(sky.top, sky.upper, 0.5);
  const readable = (opacity: number) => contrast(dark.sub, mix(beside, color, opacity)) >= 4.55;
  let opacity = 0.05;
  while (opacity < 0.6 && !seen(opacity) && readable(opacity + 0.005)) opacity += 0.005;
  return { color, opacity };
}
