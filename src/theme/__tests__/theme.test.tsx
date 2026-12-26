import { fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import { WATERMARK } from '@/components/ui/GemBackdrop';

import appConfig from '../../../app.json';
import {
  alpha,
  backdropSign,
  BLACK_SIGN,
  brandFlow,
  colorOfHue,
  dangerFlow,
  edgeOn,
  type Flow,
  flowSign,
  flowStrip,
  gradients,
  hueOfId,
  makeTheme,
  mixRamp,
  night,
  provideLogoColours,
  radialGradient,
  resolveScheme,
  ThemeProvider,
  TOKEN_BLACK,
  TOKEN_DEEP,
  TOKEN_GRAPHITE,
  TOKEN_HUES,
  TOKEN_LIGHT,
  TOKEN_NEUTRALS,
  TOKEN_PALETTE,
  TOKEN_SLATE,
  tokenColourName,
  tokenAccent,
  tokenColor,
  tokenFace,
  tokenFlow,
  tokenSky,
  tokenSkyImage,
  useTheme,
  useThemePreference,
} from '..';

describe('gradients', () => {
  it('builds radial gradients from stops', () => {
    expect(radialGradient([{ offset: 0, color: '#000' }], 'circle at center')).toBe(
      'radial-gradient(circle at center, #000 0%)',
    );
  });
});

describe('makeTheme', () => {
  it('keeps the pale chrome and never makes solid controls black', () => {
    const lightTheme = makeTheme('light');
    const darkTheme = makeTheme('dark');
    expect(lightTheme.colors).toMatchObject({ bg: '#EEF4FB', surface: '#FFFFFF', ink: '#0A1222', action: '#1F5BFF', onAction: '#FFFFFF' });
    expect(darkTheme.colors).toMatchObject({ ink: '#F3F7FF', onAction: '#FFFFFF' });
    for (const theme of [lightTheme, darkTheme]) {
      expect(theme.colors.action).not.toBe(theme.colors.ink);
      expect(theme.flow.brand).toBe(brandFlow);
    }
  });

  it('draws no line around a surface in either scheme', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const { soft, float, sheet } = makeTheme(scheme).shadows;
      for (const s of [soft, float, sheet]) expect(s).not.toMatch(/0 0 0 \d/);
    }
  });
});

describe('the dark scheme', () => {
  const c = makeTheme('dark').colors;

  /** The two faint lights at the top of a screen, each at its strongest, on the top of the night sky. */
  const lights = [...gradients.screenGlowDark.matchAll(/rgba\((\d+),(\d+),(\d+),(0\.\d+)\) 0%/g)].map((m) => over(m.slice(1, 4).map(Number), Number(m[4]), night.top));

  it('is brightest at the top of the sky, and bluest', () => {
    const [top, upper, middle, foot] = [night.top, night.upper, night.middle, night.foot].map(luminance);
    expect(top).toBeGreaterThan(upper);
    expect(upper).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(foot);
    expect(lights).toHaveLength(2);
  });

  it('makes a card the brighter one below the top of the sky', () => {
    for (const ground of [night.foot, night.middle, c.bg]) {
      expect(luminance(c.surface)).toBeGreaterThan(luminance(ground));
      expect(contrast(ground, c.surface)).toBeGreaterThanOrEqual(1.08);
    }
  });

  it('keeps steps above a card: a raised part, a muted one', () => {
    expect(contrast(c.surface, c.raise)).toBeGreaterThanOrEqual(1.15);
    expect(contrast(c.raise, c.mute)).toBeGreaterThanOrEqual(1.35);
  });

  it("gives a currency's screens a sky of its own colour, with text that can be read and its faint sign in sight, whatever the colour", () => {
    for (const code of [...TOKEN_PALETTE, ...Array.from({ length: 72 }, (_, i) => i * 5)]) {
      const k = colorOfHue(code);
      const sky = tokenSky(k);
      // Text stands at the level of the heading and below it.
      for (const on of [sky.top, sky.upper]) for (const text of ['ink', 'sub', 'accent', 'danger', 'ok', 'warn'] as const) expect(contrast(c[text], on)).toBeGreaterThanOrEqual(4.5);
      const sign = backdropSign(k, 'dark');
      const signRgb = [1, 3, 5].map((i) => parseInt(sign.color.slice(i, i + 2), 16));
      expect(sign.opacity).toBeLessThan(0.61);
      const signOn = over(signRgb, sign.opacity, sky.upper);
      expect(contrast(signOn, sky.upper)).toBeGreaterThanOrEqual(1.35);
      expect(contrast(c.sub, signOn)).toBeGreaterThanOrEqual(4.5);
      // The light theme is as it was.
      expect(backdropSign(k, 'light')).toEqual({ color: k.sign ?? k.main, opacity: k.sign ? 0.26 : 0.14 });
    }
  });

  it.each(['ink', 'sub', 'accent', 'danger', 'ok', 'warn'] as const)('keeps %s readable on every surface and on the sky', (text) => {
    for (const on of [c.bg, c.surface, c.raise, c.accentSoft, c.dangerSoft, c.okSoft, c.warnSoft, night.foot, night.middle, night.upper, night.top, ...lights]) {
      expect(contrast(c[text], on)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("shows the app's gem on the brightest part of the sky, with quiet text over it still readable", () => {
    const rgb = [1, 3, 5].map((i) => parseInt(c.watermark.slice(i, i + 2), 16));
    for (const ground of [night.top, night.upper]) {
      const gem = over(rgb, WATERMARK, ground);
      expect(contrast(gem, ground)).toBeGreaterThanOrEqual(1.35);
      expect(contrast(c.sub, gem)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('has the ground of the start picture in the colour of the flat ground', () => {
    const splash = appConfig.expo.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen') as [string, { dark: { backgroundColor: string } }];
    expect(splash[1].dark.backgroundColor).toBe(c.bg);
  });

  it('draws the night sky on every screen, and the sky of a currency in the same shape', () => {
    const shape = (s: { top: string; upper: string; middle: string; foot: string }) => `linear-gradient(180deg, ${s.top} 0%, ${s.upper} 15%, ${s.middle} 45%, ${s.foot} 100%)`;
    expect(makeTheme('dark').gradients.screen.endsWith(shape(night))).toBe(true);
    const k = colorOfHue(TOKEN_PALETTE[0]);
    expect(tokenSkyImage(k)).toBe(shape(tokenSky(k)));
    expect(makeTheme('light').gradients.screen).toBe(gradients.screenGlow);
  });
});

describe('token colours', () => {
  /** A logo colour for some ids, as the app hands them over at start. */
  const LOGOS: Record<string, string> = {
    'ethereum:COINU': '#E6B745',
    'ethereum:0xgreen': '#3CA03C',
    'ethereum:0xnavy': '#101840',
    'ethereum:0xodd': 'gold',
  };
  beforeEach(() => provideLogoColours((token) => LOGOS[token.id] ?? null));
  afterAll(() => provideLogoColours(() => null));

  const COINU = { id: 'ethereum:COINU', symbol: 'COINU' };

  it('gives each known currency its own colour and readable text on it', () => {
    expect(tokenColor({ id: 'ethereum:JPYC', symbol: 'JPYC' })).toMatchObject({ main: '#1F5BFF', on: '#FFFFFF' });
    expect(tokenColor(COINU)).toMatchObject({ main: '#0B0B0D', on: '#FFFFFF' });
    expect(tokenColor({ id: 'local:ETH', symbol: 'ETH' }).main).toBe(tokenColor({ id: 'ethereum:ETH', symbol: 'ETH' }).main);
  });

  it('gives added tokens a stable colour', () => {
    const a = tokenColor({ id: 'ethereum:0xabc', symbol: 'TUSD' });
    expect(tokenColor({ id: 'ethereum:0xabc', symbol: 'TUSD' })).toEqual(a);
    expect(a.main).toMatch(/^#[0-9A-F]{6}$/);
    expect(alpha('#1F5BFF', 0.5)).toBe('rgba(31,91,255,0.5)');
  });

  it('never lends a listed currency\'s colour to an added token of the same symbol', () => {
    // A fake "JPYC" or "COINU" must not look like the real one.
    const fakeJpyc = tokenColor({ id: 'ethereum:0x1111111111111111111111111111111111111111', symbol: 'JPYC' });
    const fakeCoinu = tokenColor({ id: 'ethereum:0x2222222222222222222222222222222222222222', symbol: 'COINU' });
    expect(fakeJpyc.main).not.toBe('#1F5BFF');
    expect(fakeCoinu.main).not.toBe(tokenColor(COINU).main);
    expect(fakeCoinu.sign).toBeUndefined();
    expect(fakeCoinu.night).toBeUndefined();
  });

  it("COINU's black is the black any token can have: nothing about it is COINU's own", () => {
    provideLogoColours(() => null);
    const black = colorOfHue(TOKEN_BLACK);
    expect(tokenColor(COINU)).toBe(black);
    expect(tokenColor({ ...COINU, hue: TOKEN_BLACK })).toBe(black);
    expect(tokenColor({ id: 'ethereum:0xabc', symbol: 'TUSD', hue: TOKEN_BLACK })).toBe(black);
    // The owner can give COINU another colour, as any token.
    expect(tokenColor({ ...COINU, hue: 44 })).toEqual(colorOfHue(44));
  });

  it("black takes its sign, its hairline and its small marks on the dark background from the token's logo", () => {
    for (const token of [COINU, { ...COINU, hue: TOKEN_BLACK }]) {
      const c = tokenColor(token);
      expect(c).toMatchObject({ main: '#0B0B0D', on: '#FFFFFF', sign: '#E6B745' });
      expect(tokenFace(c)).toMatchObject({ main: c.main, on: '#FFFFFF', bar: 'light', sign: { color: '#E6B745' }, edge: alpha('#E6B745', 0.32) });
      expect(tokenFlow(c)).toMatchObject({ on: '#FFFFFF', sign: '#E6B745', edge: alpha('#E6B745', 0.32), glow: c.main });
      expect(flowSign(tokenFlow(c), { white: 0.1, pale: 0.2, own: 0.3 })).toEqual({ color: '#E6B745', opacity: 0.3 });
      // The card and the button stay black: the logo's colour is not in them.
      expect(tokenFace(c).gradient).toContain('#000000');
      expect(tokenFace(c).gradient).not.toContain('#E6B745');
      expect(tokenFlow(c).stops).toEqual(colorOfHue(TOKEN_BLACK).flow);
      // Small marks: black on the light background, the logo's colour on the dark one, with letters that read on it.
      expect(tokenAccent(c, 'light')).toBe(c);
      const night = tokenAccent(c, 'dark');
      expect(night).toMatchObject({ main: '#E6B745', on: '#0A1222' });
      expect(night.ramp[1]).toBe('#E6B745');
      expect(night.flow).toEqual(c.flow);
      for (const shade of [night.deep, night.light, night.soft, ...night.ramp]) expect(shade).toMatch(/^#[0-9A-F]{6}$/);
    }
    // The same for any token: one the owner added, with a green logo, in black.
    const green = tokenColor({ id: 'ethereum:0xgreen', symbol: 'PEPE', hue: TOKEN_BLACK });
    expect(green.sign).toBe('#3CA03C');
    expect(tokenFace(green).edge).toBe(alpha('#3CA03C', 0.32));
    // The same token asked twice is the same colour, not a new one each time.
    expect(tokenColor({ id: 'ethereum:0xgreen', symbol: 'PEPE', hue: TOKEN_BLACK })).toBe(green);
  });

  it('black is in light grey when the token has no logo, when the logo is dark too, or when the owner chose the letter', () => {
    const grey = colorOfHue(TOKEN_BLACK);
    expect(BLACK_SIGN).toBe('#C7CCD6');
    expect(grey.sign).toBe(BLACK_SIGN);
    expect(tokenFace(grey).edge).toBe(alpha(BLACK_SIGN, 0.32));
    expect(tokenFlow(grey)).toMatchObject({ sign: BLACK_SIGN, edge: alpha(BLACK_SIGN, 0.32) });
    expect(tokenAccent(grey, 'dark')).toMatchObject({ main: BLACK_SIGN, on: '#0A1222' });
    // No logo.
    expect(tokenColor({ id: 'ethereum:0xabc', symbol: 'TUSD', hue: TOKEN_BLACK })).toBe(grey);
    expect(tokenColor({ id: 'ethereum:JPYC', symbol: 'JPYC', hue: TOKEN_BLACK })).toBe(grey);
    // A logo that is dark itself would be seen no better than the black.
    expect(tokenColor({ id: 'ethereum:0xnavy', symbol: 'NAVY', hue: TOKEN_BLACK })).toBe(grey);
    // The letter in place of the logo: there is no logo to take a colour from.
    expect(tokenColor({ ...COINU, noImage: true })).toBe(grey);
    expect(tokenColor({ id: 'ethereum:0xgreen', symbol: 'PEPE', hue: TOKEN_BLACK, noImage: true })).toBe(grey);
    // Something that is not a colour is not used as one.
    expect(tokenColor({ id: 'ethereum:0xodd', symbol: 'ODD', hue: TOKEN_BLACK })).toBe(grey);
  });

  it('a logo colour changes nothing for a token that is not in black', () => {
    expect(tokenColor({ id: 'ethereum:0xgreen', symbol: 'PEPE', hue: 218 })).toEqual(colorOfHue(218));
    expect(tokenColor({ ...COINU, hue: TOKEN_SLATE })).toBe(colorOfHue(TOKEN_SLATE));
    expect(tokenColor({ ...COINU, hue: 618 })).toEqual(colorOfHue(618));
  });

  it('the hairline is drawn on the dark background only', () => {
    const edge = tokenFace(tokenColor(COINU)).edge;
    expect(edgeOn('dark', edge)).toBe(edge);
    expect(edgeOn('light', edge)).toBeNull();
    expect(edgeOn('dark', null)).toBeNull();
    expect(edgeOn('dark', undefined)).toBeNull();
  });

  it("makes a currency's cards and buttons of its colour, with a white sign", () => {
    const jpyc = tokenColor({ id: 'ethereum:JPYC', symbol: 'JPYC' });
    expect(tokenFace(jpyc)).toMatchObject({ main: jpyc.main, on: '#FFFFFF', bar: 'light', edge: null, sign: { color: '#FFFFFF' } });
    expect(tokenFace(jpyc).gradient).toContain(jpyc.main);
    // Stronger where the letters are dark.
    const flow = tokenFlow(jpyc);
    expect(flow).toMatchObject({ on: '#FFFFFF', glow: '#1F5BFF' });
    expect(flow.sign).toBeUndefined();
    expect(flow.edge).toBeUndefined();
    expect(flowSign(flow, { white: 0.1, pale: 0.2, own: 0.3 })).toEqual({ color: '#FFFFFF', opacity: 0.1 });
    expect(flowSign(tokenFlow(colorOfHue(44)), { white: 0.1, pale: 0.2, own: 0.3 })).toEqual({ color: '#FFFFFF', opacity: 0.2 });
    // A colour that can be seen on both backgrounds is itself on both.
    expect(tokenAccent(jpyc, 'dark')).toBe(jpyc);
    expect(tokenAccent(jpyc, 'light')).toBe(jpyc);
  });

  it('gold chosen for a token is a gold card with dark letters', () => {
    const added = tokenColor({ id: 'ethereum:0x2222222222222222222222222222222222222222', symbol: 'COINU', hue: 44 });
    expect(added.sign).toBeUndefined();
    expect(tokenFace(added)).toMatchObject({ main: added.main, on: '#0A1222', bar: 'dark', edge: null });
    expect(colorOfHue(218).on).toBe('#FFFFFF');
  });

  it('takes the colour the owner chose, for an added token and for a listed currency alike', () => {
    const id = 'ethereum:0xabc';
    expect(tokenColor({ id, symbol: 'TUSD', hue: 140 })).toEqual(colorOfHue(140));
    expect(tokenColor({ id, symbol: 'TUSD' })).toEqual(colorOfHue(hueOfId(id)));
    // A listed currency keeps its own colour until the owner chooses another (7-9 編集).
    expect(tokenColor({ id: 'ethereum:JPYC', symbol: 'JPYC' }).main).toBe('#1F5BFF');
    expect(tokenColor({ id: 'ethereum:JPYC', symbol: 'JPYC', hue: 140 })).toEqual(colorOfHue(140));
    // Still never by the symbol alone: an added token that calls itself JPYC does not get JPYC's blue.
    expect(tokenColor({ id, symbol: 'JPYC' }).main).not.toBe('#1F5BFF');
  });

  it("an added token's own hue is any of the circle: none is kept back for one currency", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const h = hueOfId(`ethereum:0x${i.toString(16).padStart(40, '0')}`);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
      seen.add(h);
    }
    // Yellows and golds among them, which used to be kept away from.
    expect([...seen].some((h) => h > 35 && h < 65)).toBe(true);
  });

  it("offers twenty-four colours with the app's own, most of them bright or light", () => {
    expect(new Set(TOKEN_PALETTE).size).toBe(TOKEN_PALETTE.length);
    expect(TOKEN_PALETTE).toHaveLength(23);
    expect(TOKEN_PALETTE).toEqual([...TOKEN_HUES, ...TOKEN_LIGHT, ...TOKEN_DEEP, ...TOKEN_NEUTRALS]);
    expect(new Set(TOKEN_HUES).size).toBe(TOKEN_HUES.length);
    expect(TOKEN_HUES).toContain(44);
    expect(TOKEN_NEUTRALS).toContain(TOKEN_BLACK);
    // Dark ones are few: the deep tones, black and a grey.
    expect(TOKEN_DEEP.length + TOKEN_NEUTRALS.length).toBeLessThanOrEqual(5);
    expect(TOKEN_HUES.length + TOKEN_LIGHT.length).toBeGreaterThanOrEqual(18);
    expect(tokenColourName(140)).toBe('色 140');
    expect(tokenColourName(540)).toBe('濃い色 140');
    expect(tokenColourName(1200)).toBe('明るい色 200');
    expect(tokenColourName(TOKEN_BLACK)).toBe('黒');
  });

  it('every colour offered has letters on it that can be read', () => {
    for (const code of TOKEN_PALETTE) {
      const c = colorOfHue(code);
      expect(['#FFFFFF', '#0A1222']).toContain(c.on);
    }
    for (const code of [...TOKEN_LIGHT, ...TOKEN_DEEP, ...TOKEN_NEUTRALS]) {
      const c = colorOfHue(code);
      expect(contrast(c.main, c.on)).toBeGreaterThan(4.5);
    }
  });

  it('a light tone is the same hue lighter, with dark letters; on the light background it shows in its bright tone', () => {
    for (const code of TOKEN_LIGHT) {
      const c = colorOfHue(code);
      const bright = colorOfHue(code - 1000);
      expect(c.on).toBe('#0A1222');
      expect(luminance(c.main)).toBeGreaterThan(luminance(bright.main));
      expect(tokenAccent(c, 'light').main).toBe(bright.main);
      expect(tokenAccent(c, 'dark').main).toBe(c.main);
      expect(tokenFace(c)).toMatchObject({ on: '#0A1222', bar: 'dark', edge: null });
      for (const stop of c.flow) expect(contrast(stop, c.on)).toBeGreaterThan(4.5);
    }
  });

  it('a deep tone is the same hue darker, with white letters that read well; on the dark background it shows in its bright tone', () => {
    for (const code of [...TOKEN_DEEP, 400, 475, 685]) {
      const c = colorOfHue(code);
      const bright = colorOfHue(code - 400);
      expect(c.on).toBe('#FFFFFF');
      expect(contrast(c.main, c.on)).toBeGreaterThan(4.5);
      expect(luminance(c.main)).toBeLessThan(luminance(bright.main));
      expect(tokenAccent(c, 'dark').main).toBe(bright.main);
      expect(tokenAccent(c, 'light').main).toBe(c.main);
      // No hairline: it is seen on the dark background as it is.
      expect(tokenFace(c).edge).toBeNull();
    }
  });

  it('the greys have white letters that read well; a grey no longer offered still gives its colour', () => {
    for (const code of [TOKEN_GRAPHITE, TOKEN_SLATE]) {
      const c = colorOfHue(code);
      expect(contrast(c.main, c.on)).toBeGreaterThan(4.5);
      expect(tokenFace(c).edge).toBeNull();
    }
    expect(TOKEN_PALETTE).not.toContain(TOKEN_GRAPHITE);
    expect(tokenAccent(colorOfHue(TOKEN_GRAPHITE), 'dark').main).toBe('#9AA1AE');
  });

  it('reads a number that is no colour of the palette as a hue', () => {
    expect(colorOfHue(360)).toEqual(colorOfHue(0));
    expect(colorOfHue(999)).toEqual(colorOfHue(999 % 360));
    expect(colorOfHue(1500)).toEqual(colorOfHue(1500 % 360));
  });
});

/** WCAG relative luminance of '#RRGGBB'. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A colour laid over an opaque one with strength `a`, as '#RRGGBB'. */
function over(rgb: number[], a: number, ground: string): string {
  const n = parseInt(ground.slice(1), 16);
  const under = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return `#${rgb.map((v, i) => Math.round(v * a + under[i] * (1 - a)).toString(16).padStart(2, '0')).join('')}`;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('flowing fills', () => {
  const flows: [string, Flow][] = [
    ['brand', brandFlow],
    ['danger', dangerFlow],
    ...['JPYC', 'COINU', 'ETH', 'POL'].map((symbol): [string, Flow] => [symbol, tokenFlow(tokenColor({ id: `ethereum:${symbol}`, symbol }))]),
  ];

  it.each(flows)('keeps the label readable on every colour of the %s flow', (_name, flow) => {
    // Button labels are large bold text: 3:1 is the bar (WCAG AA, large text).
    for (const stop of flow.stops) expect(contrast(stop, flow.on)).toBeGreaterThanOrEqual(3);
  });

  it('builds a strip that repeats after two thirds, so sliding it loops without a seam', () => {
    const stops = flowStrip(brandFlow)
      .replace(/^linear-gradient\(90deg, |\)$/g, '')
      .split(', ')
      .map((x) => x.split(' '));
    const at = (pct: string) => stops.find(([, p]) => p === pct)?.[0];
    expect(at('0.00%')).toBe(brandFlow.stops[0]);
    expect(at('33.33%')).toBe(brandFlow.stops[2]);
    expect(at('66.67%')).toBe(at('0.00%'));
    expect(at('100.00%')).toBe(at('33.33%'));
  });

  it('mixes along a three-colour ramp', () => {
    const ramp = ['#000000', '#808080', '#FFFFFF'] as const;
    expect(mixRamp(ramp, 0)).toBe('#000000');
    expect(mixRamp(ramp, 0.5)).toBe('#808080');
    expect(mixRamp(ramp, 1)).toBe('#FFFFFF');
    expect(mixRamp(ramp, 0.25)).toBe('#404040');
    expect(mixRamp(ramp, 7)).toBe('#FFFFFF');
  });
});

describe('resolveScheme', () => {
  it('follows the device only for the system preference', () => {
    expect(resolveScheme('system', 'dark')).toBe('dark');
    expect(resolveScheme('system', null)).toBe('light');
    expect(resolveScheme('light', 'dark')).toBe('light');
    expect(resolveScheme('dark', 'light')).toBe('dark');
  });
});

function Probe() {
  const t = useTheme();
  const { setPreference } = useThemePreference();
  return (
    <Pressable onPress={() => setPreference('dark')}>
      <Text>{t.scheme}</Text>
    </Pressable>
  );
}

describe('ThemeProvider', () => {
  it('switches the theme and reports the change', async () => {
    const onChange = jest.fn();
    await render(
      <ThemeProvider initialPreference="light" onPreferenceChange={onChange}>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByText('light')).toBeTruthy();
    await fireEvent.press(screen.getByText('light'));
    expect(screen.getByText('dark')).toBeTruthy();
    expect(onChange).toHaveBeenCalledWith('dark');
  });
});
