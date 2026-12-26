import { decode as decodeJpeg, encode as encodeJpeg } from 'jpeg-js';

import { readPng, writePng } from '@/core/image/png';

import { MAX_MEGAPIXELS, prepareWebImage } from '../webImage';

/**
 * Review of the fixes, C5-1/C5-2: the time limit is checked all along the reading, not only in the scans, and the
 * size limit leaves a phone (no JIT) time to read an ordinary picture.
 */
const picture = (w: number, h: number) => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) data.set([(i >> 4) & 255, (i >> 9) & 255, (i >> 13) & 255, 255], i);
  return { width: w, height: h, data };
};

it('jpeg-js stops at once when the time is past, before and after the scans', () => {
  const file = encodeJpeg(picture(1000, 800), 85).data;
  const t0 = Date.now();
  expect(() => decodeJpeg(file, { useTArray: true, formatAsRGBA: true, deadline: Date.now() - 1 })).toThrow(/deadline/);
  expect(Date.now() - t0).toBeLessThan(200);
});

it('a PNG stops at once when the time is past, before its inflate is done', () => {
  const file = writePng(picture(1000, 800));
  const t0 = Date.now();
  expect(() => readPng(file, 4096, Date.now() - 1)).toThrow();
  expect(Date.now() - t0).toBeLessThan(200);
});

it('a picture over the size limit is not read; one at it is', () => {
  expect(MAX_MEGAPIXELS).toBeLessThanOrEqual(1.2);
  expect(prepareWebImage(encodeJpeg(picture(1600, 1000), 80).data)).toBeNull();
  expect(prepareWebImage(encodeJpeg(picture(1200, 1000), 80).data)).not.toBeNull();
});
