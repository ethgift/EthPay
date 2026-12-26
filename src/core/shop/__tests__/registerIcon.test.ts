import { base64 } from '@scure/base';

import { isRegisterIconUri, jpegHasMetadata, MAX_REGISTER_ICON_BYTES, middleSquare, REGISTER_ICON_PREFIX, registerIconFromJpeg, stripJpegMetadata } from '@/core/shop/registerIcon';
import { COMMENT, DHT, DQT, EXIF, ICON, jpeg, SCAN, segment, SOF0, SOS } from '@/test/jpeg';

/** A レジ's icon (docs/SHOP.md): only the picture is kept, never what the photo carried. */
describe('stripJpegMetadata', () => {
  it('leaves out every APPn segment and comment, and keeps the tables, the frame and the scan as they are', () => {
    const out = stripJpegMetadata(jpeg());
    expect(out).toEqual(jpeg({ clean: true }));
    expect(String.fromCharCode(...out!)).not.toMatch(/Exif|GPS|xmpmeta|taken at home|JFIF/);
  });

  it('keeps a JPEG with nothing to take out byte for byte', () => {
    expect(stripJpegMetadata(jpeg({ clean: true }))).toEqual(jpeg({ clean: true }));
    expect(jpegHasMetadata(jpeg({ clean: true }))).toBe(false);
    expect(jpegHasMetadata(jpeg())).toBe(true);
  });

  it('takes out metadata that comes after the tables too (APP14, a comment between the frame and the scan)', () => {
    const app14 = segment(0xee, [0x41, 0x64, 0x6f, 0x62, 0x65]);
    const b = Uint8Array.from([0xff, 0xd8, ...DQT, ...app14, ...SOF0, ...COMMENT, ...DHT, ...EXIF, ...SOS, ...SCAN, 0xff, 0xd9]);
    expect(stripJpegMetadata(b)).toEqual(jpeg({ clean: true }));
  });

  it('refuses what is not a JPEG, or whose segments do not add up', () => {
    expect(stripJpegMetadata(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(stripJpegMetadata(Uint8Array.from([0xff, 0xd8]))).toBeNull();
    // A segment longer than the file.
    expect(stripJpegMetadata(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00, 1, 2, 3]))).toBeNull();
    // No frame before the scan.
    expect(stripJpegMetadata(Uint8Array.from([0xff, 0xd8, ...DQT, ...SOS, ...SCAN, 0xff, 0xd9]))).toBeNull();
    // A stray byte where a marker should be.
    expect(stripJpegMetadata(Uint8Array.from([0xff, 0xd8, 0x00, ...SOF0, ...SOS, 0xff, 0xd9]))).toBeNull();
  });
});

describe('registerIconFromJpeg and isRegisterIconUri', () => {
  it('makes a data URI of the JPEG without its metadata, and that is an icon', () => {
    const icon = registerIconFromJpeg(base64.encode(jpeg()));
    expect(icon).toBe(ICON);
    expect(icon!.startsWith(REGISTER_ICON_PREFIX)).toBe(true);
    expect(isRegisterIconUri(icon)).toBe(true);
  });

  it('takes no icon from what is not a JPEG, is not base64, or is too large', () => {
    expect(registerIconFromJpeg(base64.encode(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])))).toBeNull();
    expect(registerIconFromJpeg('***')).toBeNull();
    const big = Uint8Array.from([0xff, 0xd8, ...DQT, ...SOF0, ...SOS, ...new Array<number>(MAX_REGISTER_ICON_BYTES).fill(0x11), 0xff, 0xd9]);
    expect(registerIconFromJpeg(base64.encode(big))).toBeNull();
  });

  it('does not take as an icon anything the app would not have written', () => {
    expect(isRegisterIconUri(null)).toBe(false);
    expect(isRegisterIconUri('https://example.com/a.jpg')).toBe(false);
    expect(isRegisterIconUri('data:image/png;base64,' + base64.encode(jpeg({ clean: true })))).toBe(false);
    // A JPEG that still has its EXIF (written outside the app).
    expect(isRegisterIconUri(REGISTER_ICON_PREFIX + base64.encode(jpeg()))).toBe(false);
    expect(isRegisterIconUri(REGISTER_ICON_PREFIX + '%%%')).toBe(false);
    expect(isRegisterIconUri(REGISTER_ICON_PREFIX + 'A'.repeat(MAX_REGISTER_ICON_BYTES * 2))).toBe(false);
  });
});

describe('middleSquare', () => {
  it('is the largest square in the middle', () => {
    expect(middleSquare(800, 600)).toEqual({ originX: 100, originY: 0, width: 600, height: 600 });
    expect(middleSquare(600, 801)).toEqual({ originX: 0, originY: 100, width: 600, height: 600 });
    expect(middleSquare(256, 256)).toEqual({ originX: 0, originY: 0, width: 256, height: 256 });
  });

  it('is null when the size is not known', () => {
    expect(middleSquare(0, 600)).toBeNull();
    expect(middleSquare(600, Number.NaN)).toBeNull();
  });
});
