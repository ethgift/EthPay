import { base64 } from '@scure/base';

/**
 * A レジ's icon (docs/SHOP.md, 「レジのアイコン」): a photo the owner chose,
 * cut square, made small and written again by the app as a plain JPEG,
 * kept as a data URI on this phone only (wallet/registerIconState). It is
 * never sent anywhere: not in the payment QR, not in a backup.
 *
 * Whatever the photo carried besides its pixels (EXIF with the place it was
 * taken, the camera, the time; a thumbnail; comments) is taken out here, in
 * JavaScript, whatever the platform's encoder did: only the segments a
 * picture needs to be drawn are kept.
 */

/** The side of a kept icon, in pixels: sharp at the largest place it is shown (72 points) on most screens. */
export const REGISTER_ICON_SIDE = 256;
/** A kept icon larger than this is not kept (a 256 px JPEG is usually 10 to 40 kB). */
export const MAX_REGISTER_ICON_BYTES = 120_000;
/** What a kept icon starts with: only a JPEG the app wrote. */
export const REGISTER_ICON_PREFIX = 'data:image/jpeg;base64,';

/**
 * The part of a picture to keep: the largest square in its middle. Null when
 * its size is not known (the platform said 0).
 */
export function middleSquare(width: number, height: number): { originX: number; originY: number; width: number; height: number } | null {
  if (!(width > 0 && height > 0)) return null;
  const side = Math.floor(Math.min(width, height));
  return { originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side };
}

/** Markers that stand alone, with no length after them. */
const standalone = (m: number) => m === 0x01 || (m >= 0xd0 && m <= 0xd7);

/**
 * The same JPEG with only what drawing it needs: every APPn segment (EXIF,
 * XMP, ICC, the JFIF thumbnail, maker notes) and every comment is left out;
 * the tables, the frame and the scan are kept as they are. Null when it is
 * not a JPEG or its segments do not add up.
 */
export function stripJpegMetadata(b: Uint8Array): Uint8Array | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  let frame = false;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes before a marker.
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const m = b[i];
    const at = i - 1;
    i++;
    if (m === 0xd9) {
      parts.push(b.subarray(at, i));
      return frame ? join(parts) : null;
    }
    if (standalone(m)) {
      parts.push(b.subarray(at, i));
      continue;
    }
    if (i + 2 > b.length) return null;
    const len = (b[i] << 8) | b[i + 1];
    if (len < 2 || i + len > b.length) return null;
    const end = i + len;
    if (m === 0xda) {
      // The scan: kept with everything after it (the entropy-coded data, any further scans and the end).
      if (!frame) return null;
      parts.push(b.subarray(at));
      return join(parts);
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) frame = true;
    const metadata = (m >= 0xe0 && m <= 0xef) || m === 0xfe;
    if (!metadata) parts.push(b.subarray(at, end));
    i = end;
  }
  return null;
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Whether a JPEG still carries any APPn segment or comment before its scan. */
export function jpegHasMetadata(b: Uint8Array): boolean {
  const clean = stripJpegMetadata(b);
  return !clean || clean.length !== b.length;
}

/**
 * The icon to keep from what the encoder wrote (base64, as expo-image-manipulator gives it): its metadata taken
 * out, as a data URI. Null when it is not a JPEG or is too large.
 */
export function registerIconFromJpeg(encoded: string): string | null {
  let bytes: Uint8Array;
  try {
    bytes = base64.decode(encoded.replace(/\s+/g, ''));
  } catch {
    return null;
  }
  const clean = stripJpegMetadata(bytes);
  if (!clean || clean.length > MAX_REGISTER_ICON_BYTES) return null;
  return REGISTER_ICON_PREFIX + base64.encode(clean);
}

/** Whether a kept value is an icon this app wrote: a JPEG data URI of the right size, with nothing but the picture. */
export function isRegisterIconUri(v: unknown): v is string {
  if (typeof v !== 'string' || !v.startsWith(REGISTER_ICON_PREFIX)) return false;
  const body = v.slice(REGISTER_ICON_PREFIX.length);
  if (body.length > Math.ceil(MAX_REGISTER_ICON_BYTES / 3) * 4) return false;
  try {
    const bytes = base64.decode(body);
    return !jpegHasMetadata(bytes);
  } catch {
    return false;
  }
}
