import { base64 } from '@scure/base';

import { fitWithin, readPng, writePng, type Pixels } from '@/core/image/png';

import { parseWebUrl } from './siteUrl';

/**
 * A site's icon as the app keeps it: a PNG the app wrote itself from the
 * site's picture, as a data URI (so the home screen never has to contact
 * the site again), and whether the picture fills its whole square.
 *
 * The site's own bytes never reach the phone's image decoders, which run
 * inside the wallet's process, outside the WebView's sandbox (audit
 * R2-L3): only a PNG is taken (alone, or inside an .ico), read in
 * JavaScript (core/image/png), made no larger than ICON_SIDE, and written
 * again in the plainest form. GIF, WebP, BMP, JPEG and an .ico of bitmaps
 * are not taken: the site's initial stands in.
 */
export type SiteIconData = {
  uri: string;
  /**
   * True when the picture is opaque to its corners (an app-style icon):
   * it is shown edge to edge. Otherwise it is a shape on a clear ground
   * and is shown on a white plate with some room around it.
   */
  bleed: boolean;
};

/** Icons larger than this are not kept. */
export const MAX_ICON_BYTES = 200_000;
/** The largest edge of a kept icon, in pixels: enough for the largest tile (72 points) on most screens. */
export const ICON_SIDE = 96;
/** A site's picture larger than this on either edge is not read (reading is done in JavaScript, on the app's thread). */
const MAX_READ_SIDE = 512;
/** What a kept icon starts with: only a PNG the app wrote (siteMetaState checks it again when reading). */
export const ICON_PREFIX = 'data:image/png;base64,';

export type IconMime = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' | 'image/x-icon' | 'image/bmp';

const starts = (b: Uint8Array, sig: number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** The picture format by its first bytes (never by what the server says). SVG and anything unknown is null. */
export function sniffImage(b: Uint8Array): IconMime | null {
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(b, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (starts(b, [0x00, 0x00, 0x01, 0x00]) && b.length > 22 && b[4] > 0) return 'image/x-icon';
  if (starts(b, [0x42, 0x4d])) return 'image/bmp';
  return null;
}

/** Whether a picture is opaque at its four corners and the middle of its four edges. */
function fillsSquare(px: Pixels): boolean {
  const lx = px.width - 1;
  const ly = px.height - 1;
  const mx = px.width >> 1;
  const my = px.height >> 1;
  const points: [number, number][] = [[0, 0], [lx, 0], [0, ly], [lx, ly], [mx, 0], [mx, ly], [0, my], [lx, my]];
  return points.every(([x, y]) => px.at(x, y)[3] >= 250);
}

/**
 * Whether a PNG is opaque at its four corners and the middle of its four
 * edges. Null when that cannot be told (interlaced, unusual depth, too
 * large, damaged).
 */
export function pngFillsSquare(b: Uint8Array): boolean | null {
  try {
    const px = readPng(b);
    return px ? fillsSquare(px) : null;
  } catch {
    return null;
  }
}

/** The largest PNG picture inside an .ico file, or null when it holds none (old .ico files hold bitmaps). */
export function pngInsideIco(b: Uint8Array): Uint8Array | null {
  if (sniffImage(b) !== 'image/x-icon') return null;
  const count = b[4] | (b[5] << 8);
  let best: Uint8Array | null = null;
  let bestSide = 0;
  for (let i = 0; i < Math.min(count, 32); i++) {
    const e = 6 + i * 16;
    if (e + 16 > b.length) break;
    const side = b[e] || 256;
    const size = (b[e + 8] | (b[e + 9] << 8) | (b[e + 10] << 16) | (b[e + 11] << 24)) >>> 0;
    const offset = (b[e + 12] | (b[e + 13] << 8) | (b[e + 14] << 16) | (b[e + 15] << 24)) >>> 0;
    if (!size || offset + size > b.length) continue;
    const data = b.subarray(offset, offset + size);
    if (sniffImage(data) === 'image/png' && side > bestSide) {
      best = data;
      bestSide = side;
    }
  }
  return best;
}

/**
 * A downloaded file → what the app keeps: a PNG of the app's own making, or null when the file is not a PNG (or an
 * .ico holding one) that core/image/png reads.
 */
export function describeIcon(file: Uint8Array): SiteIconData | null {
  if (!file.length || file.length > MAX_ICON_BYTES) return null;
  const bytes = pngInsideIco(file) ?? file;
  if (sniffImage(bytes) !== 'image/png' || bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(16) > MAX_READ_SIDE || view.getUint32(20) > MAX_READ_SIDE) return null;
  try {
    const px = readPng(bytes);
    if (!px) return null;
    return { uri: `${ICON_PREFIX}${base64.encode(writePng(fitWithin(px, ICON_SIDE)))}`, bleed: fillsSquare(px) };
  } catch {
    return null;
  }
}

/** What a page says about its icons (the <link> tags), as text. */
export type IconLink = { href: string; rel: string; sizes: string; type: string };

/** The size the home screen shows icons at, in pixels on a dense screen. */
const IDEAL = 192;

function linkSize(l: IconLink): number {
  let best = 0;
  for (const m of l.sizes.matchAll(/(\d{1,4})x(\d{1,4})/gi)) best = Math.max(best, Math.min(Number(m[1]), Number(m[2])));
  if (best) return best;
  return /apple-touch-icon/i.test(l.rel) ? 180 : 32;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * Whether the app itself may ask this address for a picture: https, on a public name. Never plain http (Android's
 * expo/fetch reads `http://filesystem.local…` as a file of the app's own, audit R2-I3), never this phone or the
 * local network (an IP address, localhost, a name of one label, .local and the like).
 */
export function iconUrlAllowed(u: string): boolean {
  if (u.length > 2000) return false;
  const p = parseWebUrl(u);
  if (!p.ok || p.url.scheme !== 'https') return false;
  const h = p.url.host;
  if (h.startsWith('filesystem.local')) return false;
  if (IPV4.test(h) || h === 'localhost' || !h.includes('.')) return false;
  return !/\.(local|localhost|internal|home|lan|arpa)$/.test(h);
}

/**
 * Where to look for a site's icon, best first: the page's own links (the
 * one nearest the shown size, home-screen icons before small tab icons),
 * then the two usual places. Only https addresses on public names, the
 * site's own included (iconUrlAllowed); no SVG (the app cannot draw it
 * from a file).
 */
export function iconCandidates(origin: string, links: IconLink[] = []): string[] {
  const scored = links
    .filter((l) => /(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/i.test(l.rel))
    .filter((l) => !/svg/i.test(l.type) && !/\.svg([?#]|$)/i.test(l.href))
    .map((l, i) => {
      const size = linkSize(l);
      const touch = /apple-touch-icon/i.test(l.rel) ? 1 : 0;
      return { href: l.href, score: (size >= 120 ? 10_000 - Math.abs(size - IDEAL) : size) * 2 + touch, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((l) => l.href);
  const all = [...scored.slice(0, 4), `${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`];
  const ok = all.filter(iconUrlAllowed);
  return [...new Set(ok)];
}
