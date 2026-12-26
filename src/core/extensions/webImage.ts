import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { decode as decodeJpeg, encode as encodeJpeg } from 'jpeg-js';

import { sniffImage } from '@/core/browser/siteIcon';
import { checkDeadline, fitWithin, readPng, type Rgba } from '@/core/image/png';

/**
 * A picture from the web, kept for an information page: a JPEG the app
 * wrote itself.
 *
 * The web's own bytes never reach the phone's image decoders, which run
 * inside the wallet's process (audit R2-L3, see core/browser/siteIcon):
 * only a PNG (core/image/png) or a JPEG (jpeg-js, patched to need no
 * Buffer) is taken, told by its first bytes, read in JavaScript, made no
 * larger than KEPT_SIDE, laid on white, and written again by jpeg-js's
 * encoder (a plain baseline JPEG: JFIF header, no EXIF, no comments).
 * GIF, WebP, BMP, ICO, SVG and anything unknown are refused.
 *
 * Each size is checked from the file's header before anything large is
 * made, so a small file that claims a huge picture (a decompression bomb)
 * is refused at once; jpeg-js is given its own limits as well.
 */

/** Files larger than this are not read. */
export const MAX_WEB_IMAGE_BYTES = 2_000_000;
/** A picture longer than this on either edge is not read. */
export const MAX_SOURCE_SIDE = 4096;
/**
 * A picture of more than this many million pixels is not read (1280 x 960 is 1.2). Kept pictures are 720 pixels at
 * most: a larger source only costs time (audit A4-WD-1, A4-WD-3). The phone reads pictures in JavaScript with no
 * JIT, several times slower than a computer: at 3.2 an ordinary photo could take the whole time below and be refused
 * (review of the fixes, C5-2).
 */
export const MAX_MEGAPIXELS = 1.2;
/**
 * What jpeg-js may set aside while reading, in MB. It counts about 22 bytes a pixel for a JPEG without
 * chroma subsampling (its 8x8 blocks, the planes and the RGBA result), so MAX_MEGAPIXELS fits within it. (What it
 * really holds is about 1.6 times its count: some 45 MB at the limit, C5-7.)
 */
export const MAX_DECODE_MEMORY_MB = 32;
/** A progressive JPEG of more scans than this is not read: each scan walks the whole picture again. */
export const MAX_JPEG_SCANS = 32;
/**
 * The longest reading a picture may take (ms): past it, it is given up on. A small file can be made to take minutes
 * (audit A4-WD-1); the phone's JavaScript does nothing else meanwhile. It is checked all along the way: in the scans,
 * the colour step after them, a PNG's inflate and the shrinking (C5-1), so a reading stops soon after this time.
 */
export const MAX_READ_MS = 5_000;
/** Kept pictures are no longer than this many times their width, nor wider than this many times their height. */
export const MAX_ASPECT = 4;
/** The shorter edge of a kept picture is at least this (pixels): a hair-thin picture is no picture. */
export const MIN_KEPT_SIDE = 8;
/** The longest edge of a kept picture, in pixels. */
export const KEPT_SIDE = 720;
/** The quality the kept JPEG is written at. */
export const JPEG_QUALITY = 80;
/** A kept picture larger than this (after writing) is not kept. */
export const MAX_KEPT_BYTES = 400_000;

export type WebImage = { jpeg: Uint8Array; width: number; height: number; sha256: string };

const MAX_PIXELS = MAX_MEGAPIXELS * 1_000_000;
const sizeOk = (w: number, h: number) => w > 0 && h > 0 && w <= MAX_SOURCE_SIDE && h <= MAX_SOURCE_SIDE && w * h <= MAX_PIXELS;

/**
 * A JPEG's frame size, read from its markers without decoding, or null when the file is not a JPEG this takes:
 * one frame, baseline (SOF0), extended (SOF1) or progressive (SOF2) Huffman coding, 8 bits, 1 or 3 components
 * sampled 1 to 4, a known height, at least one scan and no more than MAX_JPEG_SCANS, and an end marker (a cut file
 * is refused). Lossless, hierarchical and arithmetic-coded files are refused.
 *
 * Every segment is read as jpeg-js reads it, and must end exactly where its length says (audit A4-WD-2: a table
 * shorter than its length would make the decoder read markers this check skipped). Only the markers jpeg-js knows
 * are taken. Each scan names components of the frame, once each, with a spectral range inside one block and a
 * successive approximation that makes sense (audit A4-WD-1: a scan naming one component 255 times, or a range past
 * 63, makes a tiny file take hours).
 */
export function jpegFrameSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let frame: { width: number; height: number; progressive: boolean; ids: number[] } | null = null;
  let scans = 0;
  let ended = false;
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1];
    if (m === 0xff) {
      at += 1; // fill byte
      continue;
    }
    at += 2;
    if (m === 0xd9) {
      ended = true; // EOI
      break;
    }
    // Restart markers belong inside a scan's data, a second SOI nowhere: neither stands alone between segments.
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) return null;
    if (at + 2 > b.length) return null;
    const len = (b[at] << 8) | b[at + 1];
    if (len < 2 || at + len > b.length) return null;
    const seg = b.subarray(at + 2, at + len);
    if (m >= 0xe0 && m <= 0xef) {
      // APPn, read by length.
    } else if (m === 0xfe) {
      // A comment, read by length.
    } else if (m === 0xdb) {
      // Quantization tables: 65 bytes each at 8 bits, 129 at 16; ids 0 to 3.
      let i = 0;
      while (i < seg.length) {
        const pq = seg[i] >> 4;
        if (pq > 1 || (seg[i] & 15) > 3) return null;
        i += pq ? 129 : 65;
      }
      if (i !== seg.length || !seg.length) return null;
    } else if (m === 0xc4) {
      // Huffman tables: 17 bytes, then as many values as the 16 counts say; DC or AC, ids 0 to 3.
      let i = 0;
      while (i < seg.length) {
        if (i + 17 > seg.length || seg[i] >> 4 > 1 || (seg[i] & 15) > 3) return null;
        let n = 0;
        for (let k = 1; k <= 16; k++) n += seg[i + k];
        if (n > 256) return null;
        i += 17 + n;
      }
      if (i !== seg.length || !seg.length) return null;
    } else if (m === 0xdd) {
      if (seg.length !== 2) return null; // restart interval
    } else if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      if (frame || seg.length < 6 || seg[0] !== 8) return null;
      const height = (seg[1] << 8) | seg[2];
      const width = (seg[3] << 8) | seg[4];
      const n = seg[5];
      if (!width || !height || (n !== 1 && n !== 3) || seg.length !== 6 + 3 * n) return null;
      const ids: number[] = [];
      for (let k = 0; k < n; k++) {
        const id = seg[6 + 3 * k];
        const h = seg[7 + 3 * k] >> 4;
        const v = seg[7 + 3 * k] & 15;
        if (ids.includes(id) || h < 1 || h > 4 || v < 1 || v > 4 || seg[8 + 3 * k] > 3) return null;
        ids.push(id);
      }
      frame = { width, height, progressive: m === 0xc2, ids };
    } else if (m === 0xda) {
      if (!frame || ++scans > MAX_JPEG_SCANS) return null;
      const ns = seg[0];
      if (!ns || ns > frame.ids.length || seg.length !== 4 + 2 * ns) return null;
      const named: number[] = [];
      for (let k = 0; k < ns; k++) {
        const id = seg[1 + 2 * k];
        if (!frame.ids.includes(id) || named.includes(id) || seg[2 + 2 * k] >> 4 > 3 || (seg[2 + 2 * k] & 15) > 3) return null;
        named.push(id);
      }
      const ss = seg[1 + 2 * ns];
      const se = seg[2 + 2 * ns];
      const ah = seg[3 + 2 * ns] >> 4;
      const al = seg[3 + 2 * ns] & 15;
      if (frame.progressive) {
        if (ss > se || se > 63 || (ss === 0) !== (se === 0) || ah > 13 || al > 13) return null;
        // An AC scan is of one component (ITU T.81 G.1.1.1.1).
        if (ss > 0 && ns !== 1) return null;
      } else if (ss !== 0 || se !== 63 || ah !== 0 || al !== 0) return null;
    } else return null; // DNL, DHP, EXP, arithmetic tables, anything else jpeg-js would read its own way
    at += len;
    if (m === 0xda) {
      // Skip the coded data: it ends at the first 0xFF that is not a stuffed zero or a restart marker.
      while (at < b.length) {
        if (b[at] === 0xff) {
          const n = b[at + 1];
          if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) {
            at += 2;
            continue;
          }
          if (n !== 0xff) break;
        }
        at += 1;
      }
    }
  }
  return frame && scans && ended ? { width: frame.width, height: frame.height } : null;
}

/** Straight RGBA without alpha (all 255) made no larger than `side`: each new pixel is the mean of those it covers. */
function shrinkOpaque(src: Uint8Array, w: number, h: number, side: number, deadline: number): Rgba {
  const scale = Math.min(1, side / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const x0s = new Int32Array(width);
  const x1s = new Int32Array(width);
  for (let x = 0; x < width; x++) {
    x0s[x] = Math.floor((x * w) / width);
    x1s[x] = Math.max(x0s[x] + 1, Math.floor(((x + 1) * w) / width));
  }
  const data = new Uint8Array(width * height * 4);
  const sum = new Float64Array(width * 3);
  for (let y = 0; y < height; y++) {
    if ((y & 15) === 0) checkDeadline(deadline);
    const y0 = Math.floor((y * h) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / height));
    sum.fill(0);
    for (let sy = y0; sy < y1; sy++) {
      const row = sy * w * 4;
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let bl = 0;
        for (let p = row + x0s[x] * 4, end = row + x1s[x] * 4; p < end; p += 4) {
          r += src[p];
          g += src[p + 1];
          bl += src[p + 2];
        }
        sum[x * 3] += r;
        sum[x * 3 + 1] += g;
        sum[x * 3 + 2] += bl;
      }
    }
    for (let x = 0; x < width; x++) {
      const n = (y1 - y0) * (x1s[x] - x0s[x]);
      const o = (y * width + x) * 4;
      data[o] = Math.round(sum[x * 3] / n);
      data[o + 1] = Math.round(sum[x * 3 + 1] / n);
      data[o + 2] = Math.round(sum[x * 3 + 2] / n);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Straight RGBA laid on white, in place: every pixel opaque afterwards. */
function onWhite(img: Rgba): Rgba {
  const d = img.data;
  for (let o = 0; o < d.length; o += 4) {
    const a = d[o + 3];
    if (a === 255) continue;
    const back = 255 * (255 - a);
    d[o] = Math.round((d[o] * a + back) / 255);
    d[o + 1] = Math.round((d[o + 1] * a + back) / 255);
    d[o + 2] = Math.round((d[o + 2] * a + back) / 255);
    d[o + 3] = 255;
  }
  return img;
}

/** A kept picture's shape: neither a hair nor a ribbon (audit A4-WD-8). */
const shapeOk = (w: number, h: number) => Math.min(w, h) * MAX_ASPECT >= Math.max(w, h);

function readSmall(file: Uint8Array, deadline: number): Rgba | null {
  const kind = sniffImage(file);
  if (kind === 'image/png') {
    if (file.length < 33) return null;
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const [w, h] = [view.getUint32(16), view.getUint32(20)];
    if (!sizeOk(w, h) || !shapeOk(w, h)) return null;
    const px = readPng(file, MAX_SOURCE_SIDE, deadline);
    return px ? fitWithin(px, KEPT_SIDE, deadline) : null;
  }
  if (kind === 'image/jpeg') {
    const frame = jpegFrameSize(file);
    if (!frame || !sizeOk(frame.width, frame.height) || !shapeOk(frame.width, frame.height)) return null;
    const img = decodeJpeg(file, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: false,
      maxResolutionInMP: MAX_MEGAPIXELS,
      maxMemoryUsageInMB: MAX_DECODE_MEMORY_MB,
      // EthPay's patch to jpeg-js: the decoder gives up past this time, in the scans and after them
      // (patches/jpeg-js+0.4.4.patch).
      deadline,
    });
    if (img.width !== frame.width || img.height !== frame.height || img.data.length !== img.width * img.height * 4) return null;
    checkDeadline(deadline);
    return shrinkOpaque(img.data, img.width, img.height, KEPT_SIDE, deadline);
  }
  return null;
}

/**
 * A downloaded file → the picture the app keeps: a JPEG of the app's own making, its longest edge no more than
 * KEPT_SIDE, any clear parts laid on white, with its SHA-256 (hex). Null for anything else, never an error.
 */
export function prepareWebImage(file: Uint8Array): WebImage | null {
  try {
    if (!(file instanceof Uint8Array) || !file.length || file.length > MAX_WEB_IMAGE_BYTES) return null;
    const deadline = Date.now() + MAX_READ_MS;
    const small = readSmall(file, deadline);
    if (!small || Math.min(small.width, small.height) < MIN_KEPT_SIDE) return null;
    checkDeadline(deadline);
    const { data: jpeg } = encodeJpeg(onWhite(small), JPEG_QUALITY);
    if (!(jpeg instanceof Uint8Array) || !jpeg.length || jpeg.length > MAX_KEPT_BYTES) return null;
    return { jpeg, width: small.width, height: small.height, sha256: bytesToHex(sha256(jpeg)) };
  } catch {
    return null;
  }
}

/** Whether kept bytes are what prepareWebImage made: the hash matches, and it is a whole JPEG (SOI … EOI). */
export function isKeptWebImage(bytes: Uint8Array, hash: string): boolean {
  try {
    const n = bytes.length;
    if (n < 4 || n > MAX_KEPT_BYTES || !/^[0-9a-f]{64}$/i.test(hash)) return false;
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes[n - 2] !== 0xff || bytes[n - 1] !== 0xd9) return false;
    return bytesToHex(sha256(bytes)) === hash.toLowerCase();
  } catch {
    return false;
  }
}

/** A kept picture as a data URI for an <Image>. */
export function webImageDataUri(bytes: Uint8Array): string {
  return `data:image/jpeg;base64,${base64.encode(bytes)}`;
}
