import { fitWithin, readPng, TooSlow, writePng, type Rgba } from '@/core/image/png';

import { jpegFrameSize, MAX_JPEG_SCANS, prepareWebImage } from '../webImage';

/**
 * Pictures made to hurt (review of 2026-12-16, reviewer C): a small JPEG that held the phone's JavaScript for hours
 * (A4-WD-1), a JPEG read one way by the check and another by the decoder (A4-WD-2), a slow PNG (A4-WD-3) and a
 * picture of a hair or a ribbon (A4-WD-8). Each is refused before it is decoded, or given up on in time.
 */
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const seg = (marker: number, body: number[]) => [0xff, marker, ...u16(body.length + 2), ...body];
const DQT = seg(0xdb, [0x00, ...new Array(64).fill(1)]);
const SOF2 = (w: number, h: number, comps = 1) => seg(0xc2, [8, ...u16(h), ...u16(w), comps, ...Array.from({ length: comps }, (_, i) => [i + 1, 0x11, 0]).flat()]);
/** AC table 0 with one code: EOB runs. DC table 0 with one code: no change. */
const DHT_EOB = seg(0xc4, [0x10, 1, ...new Array(15).fill(0), 0xe0]);
const DHT_DC0 = seg(0xc4, [0x00, 1, ...new Array(15).fill(0), 0x00]);
/** A scan: (component, tables) pairs, then Ss, Se and Ah/Al; one coded byte. */
const scan = (comps: number[], ss: number, se: number, ahal = 0) => [...seg(0xda, [comps.length, ...comps.flatMap((c) => [c, 0x00]), ss, se, ahal]), 0x12];
const file = (...parts: number[][]) => Uint8Array.from([0xff, 0xd8, ...parts.flat(), 0xff, 0xd9]);
const head = (w = 64, h = 64, comps = 1) => [...DQT, ...SOF2(w, h, comps), ...DHT_EOB, ...DHT_DC0];

describe('jpegFrameSize: scans checked one by one (A4-WD-1)', () => {
  it('takes a DC scan of all components and an AC scan of one', () => {
    expect(jpegFrameSize(file(head(64, 64, 3), scan([1, 2, 3], 0, 0), scan([1], 1, 63), scan([2], 1, 5, 0x01)))).toEqual({ width: 64, height: 64 });
  });

  it.each([
    ['a component named twice (jpeg-js reads it 255 times if asked)', scan([1, 1], 0, 0)],
    ['a component the frame does not have', scan([9], 0, 0)],
    ['more components than the frame', scan([1, 2], 0, 0)],
    ['a spectral end past 63', scan([1], 1, 255)],
    ['a start past the end', scan([1], 9, 5)],
    ['a DC start with an AC end', scan([1], 0, 63)],
    ['an AC scan of two components', scan([1, 2], 1, 63), 3],
    ['a successive approximation past 13', scan([1], 1, 63, 0xe0)],
    ['a table id past 3', [...seg(0xda, [1, 1, 0x40, 0, 0, 0]), 0x12]],
  ] as [string, number[], number?][])('refuses %s', (_, bad, comps = 1) => {
    expect(jpegFrameSize(file(head(64, 64, comps), bad))).toBeNull();
  });

  it(`refuses more than ${MAX_JPEG_SCANS} scans`, () => {
    const many = (n: number) => file(head(), ...Array.from({ length: n }, () => scan([1], 0, 0)));
    expect(jpegFrameSize(many(MAX_JPEG_SCANS))).not.toBeNull();
    expect(jpegFrameSize(many(MAX_JPEG_SCANS + 1))).toBeNull();
  });

  it('refuses a baseline scan that is not whole', () => {
    const base = [...DQT, ...seg(0xc0, [8, ...u16(8), ...u16(8), 1, 1, 0x11, 0]), ...DHT_EOB, ...DHT_DC0];
    expect(jpegFrameSize(file(base, scan([1], 0, 63)))).not.toBeNull();
    expect(jpegFrameSize(file(base, scan([1], 0, 0)))).toBeNull();
  });

  it('refuses a frame of 2 or 4 components, or sampled past 4', () => {
    expect(jpegFrameSize(file([...DQT, ...SOF2(8, 8, 2)], scan([1], 0, 0)))).toBeNull();
    expect(jpegFrameSize(file([...DQT, ...seg(0xc2, [8, 0, 8, 0, 8, 1, 1, 0x51, 0])], scan([1], 0, 0)))).toBeNull();
  });
});

describe('jpegFrameSize: segments read as the decoder reads them (A4-WD-2)', () => {
  it('refuses a quantization table shorter than its length says', () => {
    // jpeg-js reads 65 bytes whatever the length: what the check would skip next, the decoder reads as markers.
    expect(jpegFrameSize(file([0xff, 0xdb, 0x00, 0x03, 0x00], head(), scan([1], 0, 0)))).toBeNull();
  });

  it('refuses a Huffman table whose counts do not fill its length', () => {
    const short = seg(0xc4, [0x10, 2, ...new Array(15).fill(0), 0xe0]);
    expect(jpegFrameSize(file(head(), short, scan([1], 0, 0)))).toBeNull();
  });

  it('refuses markers the decoder would read its own way, and a lone restart marker', () => {
    expect(jpegFrameSize(file(head(), seg(0xcc, [0, 0]), scan([1], 0, 0)))).toBeNull(); // arithmetic tables
    expect(jpegFrameSize(file(head(), seg(0xdc, [0, 8]), scan([1], 0, 0)))).toBeNull(); // DNL
    expect(jpegFrameSize(file(head(), [0xff, 0xd0], scan([1], 0, 0)))).toBeNull();
  });

  it('reads APPn and comments by length', () => {
    expect(jpegFrameSize(file(seg(0xe1, [1, 2, 3]), seg(0xfe, [0x41]), head(), scan([1], 0, 0)))).toEqual({ width: 64, height: 64 });
  });

  it('refuses a file with no end marker', () => {
    const b = file(head(), scan([1], 0, 0));
    expect(jpegFrameSize(b.subarray(0, b.length - 2))).toBeNull();
  });
});

describe('pictures are given up on in time (A4-WD-1, A4-WD-3)', () => {
  const img = (w: number, h: number): Rgba => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(200) });

  it('readPng and fitWithin stop with TooSlow once the deadline has passed', () => {
    const png = writePng(img(64, 64));
    expect(readPng(png, 4096)).not.toBeNull();
    expect(() => readPng(png, 4096, Date.now() - 1)).toThrow(TooSlow);
    expect(() => fitWithin(readPng(png, 4096)!, 32, Date.now() - 1)).toThrow(TooSlow);
  });

  it('jpeg-js stops too (EthPay patch: opts.deadline)', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { decode, encode } = require('jpeg-js') as typeof import('jpeg-js');
    const jpeg = encode({ width: 64, height: 64, data: img(64, 64).data }, 80).data;
    expect(decode(jpeg, { useTArray: true }).width).toBe(64);
    expect(() => decode(jpeg, { useTArray: true, deadline: Date.now() - 1 })).toThrow(/deadline/);
  });
});

describe('the shape of a kept picture (A4-WD-8)', () => {
  it('refuses a hair or a ribbon, takes up to 4:1', () => {
    expect(prepareWebImage(writePng({ width: 1, height: 600, data: new Uint8Array(600 * 4).fill(255) }))).toBeNull();
    expect(prepareWebImage(writePng({ width: 500, height: 100, data: new Uint8Array(500 * 100 * 4).fill(255) }))).toBeNull();
    expect(prepareWebImage(writePng({ width: 400, height: 100, data: new Uint8Array(400 * 100 * 4).fill(255) }))).not.toBeNull();
  });

  it('refuses a picture too small to see', () => {
    expect(prepareWebImage(writePng({ width: 6, height: 6, data: new Uint8Array(6 * 6 * 4).fill(255) }))).toBeNull();
  });
});
