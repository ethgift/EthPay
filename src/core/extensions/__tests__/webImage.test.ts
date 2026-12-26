import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { decode as decodeJpeg, encode as encodeJpeg } from 'jpeg-js';

import { writePng, type Rgba } from '@/core/image/png';

import {
  isKeptWebImage,
  jpegFrameSize,
  KEPT_SIDE,
  MAX_DECODE_MEMORY_MB,
  MAX_JPEG_SCANS,
  MAX_KEPT_BYTES,
  MAX_MEGAPIXELS,
  MAX_WEB_IMAGE_BYTES,
  prepareWebImage,
  webImageDataUri,
} from '../webImage';

/** A picture of smooth colour with a little noise (a seeded generator, so each run is the same). */
function picture(width: number, height: number, alpha = 255, noise = 24): Rgba {
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      data[o] = Math.min(255, Math.round((x / width) * 200 + rnd() * noise));
      data[o + 1] = Math.min(255, Math.round((y / height) * 200 + rnd() * noise));
      data[o + 2] = Math.min(255, Math.round(128 + rnd() * noise));
      data[o + 3] = alpha;
    }
  }
  return { width, height, data };
}

const jpegOf = (img: Rgba, quality = 85, extra: { exifBuffer?: Uint8Array; comments?: string[] } = {}) =>
  encodeJpeg({ ...img, ...extra }, quality).data;

/** The markers before the first scan, e.g. ['D8', 'E0', 'DB', 'C0', 'C4', 'DA']. */
function headerMarkers(b: Uint8Array): string[] {
  const out = ['D8'];
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const m = b[at + 1];
    out.push(m.toString(16).toUpperCase());
    if (m === 0xda) break;
    at += 2 + ((b[at + 2] << 8) | b[at + 3]);
  }
  return out;
}

function expectFreshJpeg(out: ReturnType<typeof prepareWebImage>) {
  expect(out).not.toBeNull();
  const { jpeg, width, height, sha256: hash } = out!;
  expect(Object.getPrototypeOf(jpeg)).toBe(Uint8Array.prototype); // not a Node Buffer
  expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  expect([...jpeg.subarray(-2)]).toEqual([0xff, 0xd9]);
  expect(Math.max(width, height)).toBeLessThanOrEqual(KEPT_SIDE);
  expect(jpeg.length).toBeLessThanOrEqual(MAX_KEPT_BYTES);
  expect(hash).toBe(bytesToHex(sha256(jpeg)));
  // The app's own plain form: JFIF, tables, baseline frame, no EXIF (E1) and no comment (FE).
  expect(headerMarkers(jpeg)).toEqual(['D8', 'E0', 'DB', 'C0', 'C4', 'DA']);
  const back = decodeJpeg(jpeg, { useTArray: true, tolerantDecoding: false });
  expect([back.width, back.height]).toEqual([width, height]);
  return { jpeg, width, height, pixels: back.data };
}

const setU16 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v >> 8;
  b[at + 1] = v & 0xff;
};
const setU32 = (b: Uint8Array, at: number, v: number) => new DataView(b.buffer, b.byteOffset).setUint32(at, v);
/** Where a JPEG's SOF0 segment starts (its 0xFF). */
const sofAt = (b: Uint8Array) => {
  for (let i = 2; i < b.length - 1; i++) if (b[i] === 0xff && b[i + 1] === 0xc0) return i;
  throw new Error('no SOF0');
};

describe('prepareWebImage: PNG', () => {
  it('reads a PNG and writes a smaller JPEG of the same shape', () => {
    const png = writePng(picture(900, 450));
    expect(png.length).toBeLessThan(MAX_WEB_IMAGE_BYTES);
    const { width, height } = expectFreshJpeg(prepareWebImage(png));
    expect([width, height]).toEqual([720, 360]);
  });

  it('keeps a small PNG at its own size', () => {
    const { width, height } = expectFreshJpeg(prepareWebImage(writePng(picture(40, 30))));
    expect([width, height]).toEqual([40, 30]);
  });

  it('lays clear and half-clear pixels on white', () => {
    const clear = picture(16, 16, 0);
    const { pixels } = expectFreshJpeg(prepareWebImage(writePng(clear)));
    for (let i = 0; i < pixels.length; i += 4) expect(Math.min(pixels[i], pixels[i + 1], pixels[i + 2])).toBeGreaterThan(245);

    const half: Rgba = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) };
    for (let i = 0; i < half.data.length; i += 4) half.data[i + 3] = 128; // black at half
    const grey = expectFreshJpeg(prepareWebImage(writePng(half))).pixels;
    for (let i = 0; i < grey.length; i += 4) expect(Math.abs(grey[i] - 127)).toBeLessThan(8);
  });

  it('refuses a small PNG that claims a huge picture, before reading it', () => {
    for (const [w, h] of [
      [100_000, 100_000],
      [5000, 10],
      [4000, 4000], // within the side limit, past MAX_MEGAPIXELS
    ]) {
      const png = writePng(picture(2, 2));
      setU32(png, 16, w);
      setU32(png, 20, h);
      const t = Date.now();
      expect(prepareWebImage(png)).toBeNull();
      expect(Date.now() - t).toBeLessThan(50);
    }
  });

  it('refuses a cut or damaged PNG', () => {
    const png = writePng(picture(64, 64));
    expect(prepareWebImage(png.subarray(0, png.length >> 1))).toBeNull();
    expect(prepareWebImage(png.subarray(0, 40))).toBeNull();
    const broken = png.slice();
    broken[41] ^= 0xff; // the zlib header inside IDAT
    expect(prepareWebImage(broken)).toBeNull();
  });
});

describe('prepareWebImage: JPEG', () => {
  it('reads a JPEG and writes a fresh smaller one', () => {
    const { width, height, jpeg } = expectFreshJpeg(prepareWebImage(jpegOf(picture(1200, 800))));
    expect([width, height]).toEqual([720, 480]);
    // Written again: a different file from its own output read once more, but the same size.
    const again = expectFreshJpeg(prepareWebImage(jpeg));
    expect([again.width, again.height]).toEqual([720, 480]);
  });

  it('keeps the picture: a flat colour stays that colour', () => {
    const flat: Rgba = { width: 1000, height: 250, data: new Uint8Array(1000 * 250 * 4) };
    for (let i = 0; i < flat.data.length; i += 4) flat.data.set([200, 40, 90, 255], i);
    const { pixels, width, height } = expectFreshJpeg(prepareWebImage(jpegOf(flat, 95)));
    expect([width, height]).toEqual([720, 180]);
    const mid = ((height >> 1) * width + (width >> 1)) * 4;
    expect(Math.abs(pixels[mid] - 200)).toBeLessThan(6);
    expect(Math.abs(pixels[mid + 1] - 40)).toBeLessThan(6);
    expect(Math.abs(pixels[mid + 2] - 90)).toBeLessThan(6);
  });

  it('drops the EXIF and comments of the file it was given', () => {
    const exif = new Uint8Array(64).fill(7);
    const src = jpegOf(picture(64, 48), 85, { exifBuffer: exif, comments: ['hello'] });
    expect(headerMarkers(src)).toEqual(expect.arrayContaining(['E1', 'FE']));
    expectFreshJpeg(prepareWebImage(src)); // its own header check: no E1, no FE
  });

  it('refuses a small JPEG that claims a huge picture, before decoding it', () => {
    for (const [w, h] of [
      [65_000, 65_000],
      [8000, 8],
      [4096, 4096], // within the side limit, past MAX_MEGAPIXELS
    ]) {
      const jpeg = jpegOf(picture(16, 16));
      const sof = sofAt(jpeg);
      setU16(jpeg, sof + 5, h);
      setU16(jpeg, sof + 7, w);
      expect(jpegFrameSize(jpeg)).toEqual({ width: w, height: h });
      const t = Date.now();
      expect(prepareWebImage(jpeg)).toBeNull();
      expect(Date.now() - t).toBeLessThan(50);
    }
  });

  it('jpeg-js itself refuses a picture past the limits given to it', () => {
    const jpeg = jpegOf(picture(16, 16));
    const sof = sofAt(jpeg);
    setU16(jpeg, sof + 5, 4096);
    setU16(jpeg, sof + 7, 4096);
    expect(() =>
      decodeJpeg(jpeg, { useTArray: true, tolerantDecoding: false, maxResolutionInMP: MAX_MEGAPIXELS, maxMemoryUsageInMB: MAX_DECODE_MEMORY_MB }),
    ).toThrow(/maxResolutionInMP/);
  });

  it('refuses a cut or damaged JPEG', () => {
    const jpeg = jpegOf(picture(64, 64));
    expect(prepareWebImage(jpeg.subarray(0, jpeg.length - 2))).toBeNull(); // no end marker
    expect(prepareWebImage(jpeg.subarray(0, jpeg.length >> 1))).toBeNull();
    expect(prepareWebImage(jpeg.subarray(0, 20))).toBeNull();
    const badLength = jpeg.slice();
    setU16(badLength, sofAt(badLength) + 2, 0xfff0); // SOF segment longer than the file
    expect(prepareWebImage(badLength)).toBeNull();
    const twelveBit = jpeg.slice();
    twelveBit[sofAt(twelveBit) + 4] = 12;
    expect(prepareWebImage(twelveBit)).toBeNull();
  });

  it('never throws on noise in the coded data: null, or a fresh JPEG', () => {
    const jpeg = jpegOf(picture(64, 64));
    const sos = headerMarkers(jpeg).length; // just to be sure the header parsed
    expect(sos).toBeGreaterThan(4);
    let seed = 7;
    for (let k = 0; k < 20; k++) {
      const bad = jpeg.slice();
      for (let i = 0; i < 30; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const at = jpeg.length - 400 + (seed % 380);
        bad[at] = seed & 0xfe; // never 0xFF: the markers stay where they were
      }
      const out = prepareWebImage(bad);
      if (out) expectFreshJpeg(out);
    }
  });

  it('refuses lossless and arithmetic-coded JPEGs', () => {
    for (const marker of [0xc3, 0xc9, 0xca, 0xcb]) {
      const jpeg = jpegOf(picture(16, 16));
      jpeg[sofAt(jpeg) + 1] = marker;
      expect(prepareWebImage(jpeg)).toBeNull();
    }
  });
});

describe('jpegFrameSize', () => {
  /** SOI, a progressive frame, `scans` minimal scans with one coded byte each, EOI. */
  function progressive(scans: number): Uint8Array {
    const parts = [0xff, 0xd8, 0xff, 0xc2, 0x00, 0x0b, 8, 0x00, 0x10, 0x00, 0x20, 1, 1, 0x11, 0];
    // A DC scan (Ss = Se = 0) each: the only kind a progressive scan of all components may be.
    for (let i = 0; i < scans; i++) parts.push(0xff, 0xda, 0x00, 0x08, 1, 1, 0x00, 0, 0, 0, 0x12);
    parts.push(0xff, 0xd9);
    return Uint8Array.from(parts);
  }

  it('reads the frame of a progressive file and counts its scans', () => {
    expect(jpegFrameSize(progressive(10))).toEqual({ width: 32, height: 16 });
    expect(jpegFrameSize(progressive(MAX_JPEG_SCANS))).toEqual({ width: 32, height: 16 });
    expect(jpegFrameSize(progressive(MAX_JPEG_SCANS + 1))).toBeNull();
    expect(jpegFrameSize(progressive(0))).toBeNull();
  });

  it('skips stuffed bytes and restart markers inside the coded data', () => {
    const b = Uint8Array.from([
      ...[0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 8, 0x00, 0x08, 0x00, 0x08, 1, 1, 0x11, 0],
      ...[0xff, 0xda, 0x00, 0x08, 1, 1, 0x00, 0, 63, 0],
      ...[0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0xd9],
    ]);
    expect(jpegFrameSize(b)).toEqual({ width: 8, height: 8 });
  });

  it('refuses a file of two frames', () => {
    const one = progressive(1);
    const two = Uint8Array.from([...one.subarray(0, 15), ...one.subarray(2, 15), ...one.subarray(15)]);
    expect(jpegFrameSize(two)).toBeNull();
  });

  it('refuses a frame of no height (set later by DNL) and a scan before the frame', () => {
    const noHeight = progressive(1);
    noHeight[7] = 0;
    noHeight[8] = 0;
    expect(jpegFrameSize(noHeight)).toBeNull();
    expect(jpegFrameSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 63, 0, 0xff, 0xd9]))).toBeNull();
  });
});

describe('prepareWebImage: other formats', () => {
  const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  it.each([
    ['SVG', ascii('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')],
    ['SVG with an XML header', ascii('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['GIF', Uint8Array.from([...ascii('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b])],
    ['WebP', Uint8Array.from([...ascii('RIFF'), 30, 0, 0, 0, ...ascii('WEBPVP8 '), ...new Array(22).fill(0)])],
    ['BMP', Uint8Array.from([...ascii('BM'), ...new Array(60).fill(0)])],
    ['ICO', Uint8Array.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0, ...new Array(40).fill(0)])],
    ['HTML', ascii('<!doctype html><html></html>')],
    ['empty', new Uint8Array(0)],
  ])('refuses %s', (_name, bytes) => {
    expect(prepareWebImage(bytes)).toBeNull();
  });

  it('refuses a file larger than MAX_WEB_IMAGE_BYTES, whatever it is', () => {
    const png = writePng(picture(2, 2));
    const big = new Uint8Array(MAX_WEB_IMAGE_BYTES + 1);
    big.set(png);
    expect(prepareWebImage(big)).toBeNull();
  });

  it('never throws on things that are not byte arrays', () => {
    expect(prepareWebImage(null as unknown as Uint8Array)).toBeNull();
    expect(prepareWebImage('data' as unknown as Uint8Array)).toBeNull();
  });
});

describe('isKeptWebImage and webImageDataUri', () => {
  const kept = prepareWebImage(writePng(picture(30, 20)))!;

  it('takes what prepareWebImage made', () => {
    expect(isKeptWebImage(kept.jpeg, kept.sha256)).toBe(true);
    expect(isKeptWebImage(kept.jpeg, kept.sha256.toUpperCase())).toBe(true);
  });

  it('refuses a changed byte, a wrong hash, or a file that is not a whole JPEG', () => {
    const changed = kept.jpeg.slice();
    changed[changed.length >> 1] ^= 1;
    expect(isKeptWebImage(changed, kept.sha256)).toBe(false);
    expect(isKeptWebImage(kept.jpeg, '00'.repeat(32))).toBe(false);
    expect(isKeptWebImage(kept.jpeg, 'not a hash')).toBe(false);
    const cut = kept.jpeg.subarray(0, kept.jpeg.length - 1);
    expect(isKeptWebImage(cut, bytesToHex(sha256(cut)))).toBe(false);
    const png = writePng(picture(4, 4));
    expect(isKeptWebImage(png, bytesToHex(sha256(png)))).toBe(false);
  });

  it('makes a JPEG data URI', () => {
    const uri = webImageDataUri(kept.jpeg);
    expect(uri.startsWith('data:image/jpeg;base64,/9j/')).toBe(true);
    expect(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(uri)).toBe(true);
  });
});
