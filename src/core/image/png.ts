import { inflateZlib } from '@/core/browser/inflate';

/**
 * Reading the colours of a small PNG (a token's logo, a site's icon)
 * without any native help: enough of the format for what logos and icons
 * are saved as, and nothing more. 8 bits a channel, not interlaced; grey,
 * RGB, palette, with or without alpha. Anything else, or anything
 * damaged, gives null. And writing one back in the plainest form, so a
 * site's icon reaches the phone's decoder only as the app's own file
 * (audit R2-L3).
 */
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SIDE = 1024;
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

export type Pixels = { width: number; height: number; at: (x: number, y: number) => [number, number, number, number] };

/** Thrown when reading a picture runs past the time it was given (a picture made to be slow, audit A4-WD-3). */
export class TooSlow extends Error {
  constructor() {
    super('The picture took too long to read.');
  }
}
/** Throws TooSlow once `deadline` (a Date.now() time) has passed. */
export const checkDeadline = (deadline: number | undefined) => {
  if (deadline !== undefined && Date.now() > deadline) throw new TooSlow();
};

/**
 * A PNG's pixels, read in JavaScript (no native decoder sees the bytes); null for anything it does not read.
 * `maxSide` raises or lowers the largest edge read (1024 unless said); the caller then answers for the memory.
 * `deadline`: a Date.now() time past which reading stops with TooSlow (pictures from the web; icons have none).
 */
export function readPng(b: Uint8Array, maxSide = MAX_SIDE, deadline?: number): Pixels | null {
  if (b.length < 33 || !SIGNATURE.every((v, i) => b[i] === v)) return null;
  const width = u32(b, 16);
  const height = u32(b, 20);
  const depth = b[24];
  const type = b[25];
  const interlace = b[28];
  if (!width || !height || width > maxSide || height > maxSide || interlace !== 0 || depth !== 8) return null;
  const channels = type === 0 ? 1 : type === 2 ? 3 : type === 3 ? 1 : type === 4 ? 2 : type === 6 ? 4 : 0;
  if (!channels) return null;

  const parts: Uint8Array[] = [];
  let total = 0;
  let palette: Uint8Array | null = null;
  let clear: Uint8Array | null = null;
  for (let at = 8; at + 12 <= b.length; ) {
    const len = u32(b, at);
    const name = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
    const data = b.subarray(at + 8, at + 8 + len);
    if (data.length !== len) return null;
    if (name === 'IDAT') {
      parts.push(data);
      total += len;
    } else if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') clear = data;
    else if (name === 'IEND') break;
    at += 12 + len;
  }
  if (type === 3 && !palette) return null;

  const zlib = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    zlib.set(p, o);
    o += p.length;
  }
  const stride = width * channels;
  checkDeadline(deadline);
  const raw = inflateZlib(zlib, (stride + 1) * height, deadline === undefined ? undefined : () => checkDeadline(deadline));
  if (raw.length !== (stride + 1) * height) return null;

  // Undo the row filters in place.
  for (let y = 0; y < height; y++) {
    if ((y & 15) === 0) checkDeadline(deadline);
    const row = y * (stride + 1) + 1;
    const up = row - (stride + 1);
    const filter = raw[row - 1];
    if (filter > 4) return null;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? raw[row + x - channels] : 0;
      const c = y > 0 ? raw[up + x] : 0;
      const d = y > 0 && x >= channels ? raw[up + x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = c;
      else if (filter === 3) add = (a + c) >> 1;
      else if (filter === 4) {
        const p = a + c - d;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - c);
        const pc = Math.abs(p - d);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? c : d;
      }
      raw[row + x] = (raw[row + x] + add) & 0xff;
    }
  }

  // One colour may be keyed out as clear in a picture without alpha (tRNS: 16-bit samples, the low byte is the value).
  const keyGrey = type === 0 && clear && clear.length >= 2 ? clear[1] : -1;
  const keyRgb = type === 2 && clear && clear.length >= 6 ? [clear[1], clear[3], clear[5]] : null;
  const at = (x: number, y: number): [number, number, number, number] => {
    const px = y * (stride + 1) + 1 + x * channels;
    if (type === 0) return [raw[px], raw[px], raw[px], raw[px] === keyGrey ? 0 : 255];
    if (type === 4) return [raw[px], raw[px], raw[px], raw[px + 1]];
    if (type === 2) {
      const keyed = !!keyRgb && raw[px] === keyRgb[0] && raw[px + 1] === keyRgb[1] && raw[px + 2] === keyRgb[2];
      return [raw[px], raw[px + 1], raw[px + 2], keyed ? 0 : 255];
    }
    if (type === 6) return [raw[px], raw[px + 1], raw[px + 2], raw[px + 3]];
    const i = raw[px];
    const pal = palette as Uint8Array;
    if (i * 3 + 2 >= pal.length) return [0, 0, 0, 0];
    return [pal[i * 3], pal[i * 3 + 1], pal[i * 3 + 2], clear && i < clear.length ? clear[i] : 255];
  };
  return { width, height, at };
}

const hex = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');

/**
 * The average colour of a PNG as '#RRGGBB': the mean of its pixels, each
 * counted by how opaque it is, so a logo on a clear ground gives the
 * colour of the logo. Null when the picture cannot be read or is all but
 * clear. A large picture is read at every second or fourth pixel: an
 * average does not need them all.
 */
export function pngAverageColour(file: Uint8Array): string | null {
  try {
    const png = readPng(file);
    if (!png) return null;
    const step = Math.max(1, Math.floor(Math.max(png.width, png.height) / 160));
    let r = 0;
    let g = 0;
    let b = 0;
    let weight = 0;
    let seen = 0;
    for (let y = 0; y < png.height; y += step) {
      for (let x = 0; x < png.width; x += step) {
        const [pr, pg, pb, pa] = png.at(x, y);
        r += pr * pa;
        g += pg * pa;
        b += pb * pa;
        weight += pa;
        seen += 1;
      }
    }
    // Less than a fiftieth of it drawn: nothing to take a colour from.
    if (!seen || weight < seen * 255 * 0.02) return null;
    return `#${hex(r / weight)}${hex(g / weight)}${hex(b / weight)}`.toUpperCase();
  } catch {
    return null;
  }
}

/** Straight RGBA, four bytes a pixel, row after row. */
export type Rgba = { width: number; height: number; data: Uint8Array };

/**
 * The picture made no larger than `side` on either edge (never larger than it was): each new pixel is the mean of
 * the pixels it covers, counted by how opaque they are, so a shape's edge on a clear ground does not darken.
 */
export function fitWithin(px: Pixels, side: number, deadline?: number): Rgba {
  const scale = Math.min(1, side / Math.max(px.width, px.height));
  const width = Math.max(1, Math.round(px.width * scale));
  const height = Math.max(1, Math.round(px.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    checkDeadline(deadline);
    const y0 = Math.floor((y * px.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * px.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * px.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * px.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const [pr, pg, pb, pa] = px.at(sx, sy);
          r += pr * pa;
          g += pg * pa;
          b += pb * pa;
          a += pa;
          n += 1;
        }
      }
      const o = (y * width + x) * 4;
      if (a > 0) {
        data[o] = Math.round(r / a);
        data[o + 1] = Math.round(g / a);
        data[o + 2] = Math.round(b / a);
      }
      data[o + 3] = Math.round(a / n);
    }
  }
  return { width, height, data };
}

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(b: Uint8Array): number {
  let a = 1;
  let s = 0;
  for (let i = 0; i < b.length; i++) {
    a = (a + b[i]) % 65521;
    s = (s + a) % 65521;
  }
  return ((s << 16) | a) >>> 0;
}

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A zlib stream of stored (uncompressed) blocks: the simplest form any reader takes. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const out = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const part = raw.subarray(i * 65535, Math.min(raw.length, (i + 1) * 65535));
    out[o++] = i === blocks - 1 ? 1 : 0;
    out[o++] = part.length & 0xff;
    out[o++] = part.length >>> 8;
    out[o++] = ~part.length & 0xff;
    out[o++] = (~part.length >>> 8) & 0xff;
    out.set(part, o);
    o += part.length;
  }
  out.set(be32(adler32(raw)), o);
  return out;
}

function pngChunk(name: string, data: Uint8Array): Uint8Array {
  const body = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) body[i] = name.charCodeAt(i);
  body.set(data, 4);
  const out = new Uint8Array(8 + data.length + 4);
  out.set(be32(data.length), 0);
  out.set(body, 4);
  out.set(be32(crc32(body)), 8 + data.length);
  return out;
}

/**
 * A PNG the app writes itself from straight RGBA: 8 bits a channel, no filter, stored blocks, nothing but IHDR,
 * IDAT and IEND. What the phone's decoder is given is then only ever this plain form (audit R2-L3).
 */
export function writePng(img: Rgba): Uint8Array {
  const stride = img.width * 4;
  const raw = new Uint8Array((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) raw.set(img.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const parts = [
    Uint8Array.from(SIGNATURE),
    pngChunk('IHDR', Uint8Array.from([...be32(img.width), ...be32(img.height), 8, 6, 0, 0, 0])),
    pngChunk('IDAT', zlibStored(raw)),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
