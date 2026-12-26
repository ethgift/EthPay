/** The average colour of a small PNG, as a token's logo is. */
import { deflateSync } from '@/core/browser/__fixtures__/deflate';

import { pngAverageColour } from '../png';

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (name: string, data: number[] | Uint8Array) => [...be32(data.length), ...[...name].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];

type Pixel = [number, number, number, number];
type Opts = { type?: 0 | 2 | 3 | 4 | 6; filter?: number; interlace?: number; depth?: number; trns?: number[]; plte?: number[] };

/** A PNG of `side`×`side` pixels. `filter` is the row filter to encode with (0 to 4). */
function png(side: number, pixel: (x: number, y: number) => number[], opts: Opts = {}): Uint8Array {
  const type = opts.type ?? 6;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const filter = opts.filter ?? 0;
  const stride = side * channels;
  const rows: number[] = [];
  let prev = new Array<number>(stride).fill(0);
  for (let y = 0; y < side; y++) {
    const line: number[] = [];
    for (let x = 0; x < side; x++) line.push(...pixel(x, y).slice(0, channels));
    rows.push(filter);
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      rows.push((line[i] - [0, a, b, (a + b) >> 1, paeth][filter]) & 255);
    }
    prev = line;
  }
  const idat = deflateSync(Uint8Array.from(rows));
  const cut = idat.length >> 1;
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be32(side), ...be32(side), opts.depth ?? 8, type, 0, 0, opts.interlace ?? 0]),
    ...(opts.plte ? chunk('PLTE', opts.plte) : []),
    ...(opts.trns ? chunk('tRNS', opts.trns) : []),
    ...chunk('IDAT', idat.subarray(0, cut)),
    ...chunk('IDAT', idat.subarray(cut)),
    ...chunk('IEND', []),
  ]);
}

const GOLD: Pixel = [230, 180, 60, 255];
const CLEAR: Pixel = [0, 0, 0, 0];
/** A gold disc on a clear ground, as a logo with no background of its own. */
const disc = (side: number) => (x: number, y: number): Pixel => ((x - side / 2 + 0.5) ** 2 + (y - side / 2 + 0.5) ** 2 < (side / 2.4) ** 2 ? GOLD : CLEAR);

describe('the average colour of a PNG', () => {
  it('is the one colour of a picture of one colour, whichever way its rows are packed', () => {
    for (const filter of [0, 1, 2, 3, 4]) {
      expect(pngAverageColour(png(12, () => [20, 90, 250, 255], { filter }))).toBe('#145AFA');
      expect(pngAverageColour(png(12, () => [20, 90, 250], { type: 2, filter }))).toBe('#145AFA');
    }
  });

  it('is the mean of the colours, half and half', () => {
    expect(pngAverageColour(png(10, (x) => (x < 5 ? [255, 0, 0, 255] : [0, 0, 255, 255])))).toBe('#800080');
    // The gradient of a picture is no trouble to the row filters.
    const ramp = png(16, (x, y) => [x * 16, y * 16, 128, 255], { filter: 4 });
    expect(pngAverageColour(ramp)).toBe('#787880');
  });

  it('does not count what is clear: a logo on a clear ground gives the colour of the logo', () => {
    expect(pngAverageColour(png(40, disc(40)))).toBe('#E6B43C');
    // Half-clear pixels count for half.
    expect(pngAverageColour(png(10, (x) => (x < 5 ? [255, 0, 0, 255] : [0, 0, 255, 85])))).toBe('#BF0040');
    // A clear pixel's own colour, whatever was left in it, is nothing.
    expect(pngAverageColour(png(10, (x) => (x < 5 ? GOLD : [255, 0, 255, 0])))).toBe('#E6B43C');
  });

  it('reads grey pictures, with and without alpha, and pictures of a palette', () => {
    expect(pngAverageColour(png(8, () => [100], { type: 0 }))).toBe('#646464');
    expect(pngAverageColour(png(8, (x) => (x < 4 ? [200, 255] : [10, 0]), { type: 4 }))).toBe('#C8C8C8');
    const plte = [255, 0, 0, 0, 0, 255];
    expect(pngAverageColour(png(8, (x) => [x < 4 ? 0 : 1], { type: 3, plte }))).toBe('#800080');
    // The palette's second colour is clear: only the first is left.
    expect(pngAverageColour(png(8, (x) => [x < 4 ? 0 : 1], { type: 3, plte, trns: [255, 0] }))).toBe('#FF0000');
    // One colour keyed out as clear, in a picture without alpha.
    expect(pngAverageColour(png(8, (x) => (x < 4 ? [255, 0, 0] : [0, 255, 0]), { type: 2, trns: [0, 0, 0, 255, 0, 0] }))).toBe('#FF0000');
  });

  it('takes a large picture at every few pixels, and gets the same', () => {
    expect(pngAverageColour(png(400, disc(400)))).toBe('#E6B43C');
  });

  it('gives nothing for a picture that is all but clear, or one it cannot read', () => {
    expect(pngAverageColour(png(20, () => CLEAR))).toBeNull();
    expect(pngAverageColour(png(20, (x, y) => (x === 3 && y === 3 ? GOLD : CLEAR)))).toBeNull();
    expect(pngAverageColour(png(8, () => GOLD, { interlace: 1 }))).toBeNull();
    expect(pngAverageColour(png(8, () => GOLD, { depth: 16 }))).toBeNull();
    expect(pngAverageColour(png(8, () => [0], { type: 3 }))).toBeNull();
    expect(pngAverageColour(new Uint8Array(0))).toBeNull();
    expect(pngAverageColour(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    const whole = png(12, () => GOLD);
    expect(pngAverageColour(whole.subarray(0, whole.length - 30))).toBeNull();
    const damaged = Uint8Array.from(whole);
    damaged[60] ^= 0xff;
    expect(() => pngAverageColour(damaged)).not.toThrow();
  });
});
