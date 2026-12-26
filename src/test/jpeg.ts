import { base64 } from '@scure/base';

import { REGISTER_ICON_PREFIX } from '@/core/shop/registerIcon';

/** One marker segment: FF, the marker, its length (which counts itself) and its body. */
export const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** The parts of a small JPEG that drawing it needs: tables, the frame, the scan header, some scan data and the end. */
export const DQT = segment(0xdb, [0x00, ...new Array<number>(64).fill(1)]);
export const SOF0 = segment(0xc0, [8, 0, 16, 0, 16, 1, 1, 0x11, 0]);
export const DHT = segment(0xc4, [0x00, 1, ...new Array<number>(15).fill(0), 0x00]);
export const SOS = segment(0xda, [1, 1, 0x00, 0, 63, 0]);
/** Scan data with a stuffed FF 00 and a restart marker in it, which are kept as they are. */
export const SCAN = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];
/** What the photo carried: a JFIF header with its thumbnail field, EXIF with a GPS tag in it, XMP and a comment. */
export const APP0 = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
export const EXIF = segment(0xe1, [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, ...ascii('GPS 35.68N 139.76E')]);
export const XMP = segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/ <x:xmpmeta/>'));
export const COMMENT = segment(0xfe, ascii('taken at home'));

/** A JPEG as a phone's encoder might write it, with its metadata, or (`clean`) as the app keeps it. */
export function jpeg({ clean = false } = {}): Uint8Array {
  const meta = clean ? [] : [...APP0, ...EXIF, ...XMP, ...COMMENT];
  return Uint8Array.from([0xff, 0xd8, ...meta, ...DQT, ...SOF0, ...DHT, ...SOS, ...SCAN, 0xff, 0xd9]);
}

/** A register icon as the app keeps it. */
export const ICON = REGISTER_ICON_PREFIX + base64.encode(jpeg({ clean: true }));
