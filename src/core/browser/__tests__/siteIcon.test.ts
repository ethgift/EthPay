/** Icons as files: what kind they are, whether they fill their square, and where to look for them. */
import { base64 } from '@scure/base';

import { readPng } from '@/core/image/png';

import { describeIcon, ICON_SIDE, iconCandidates, iconUrlAllowed, MAX_ICON_BYTES, pngFillsSquare, pngInsideIco, sniffImage } from '../siteIcon';

import { deflateSync } from '../__fixtures__/deflate';

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (name: string, data: number[] | Uint8Array) => [...be32(data.length), ...[...name].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];

type Pixel = [number, number, number, number];

/** A PNG of `side`×`side` pixels. `filter` is the row filter to encode with (0 to 4). */
function png(side: number, pixel: (x: number, y: number) => Pixel, opts: { type?: 2 | 3 | 6; filter?: number; interlace?: number; trns?: number[] } = {}): Uint8Array {
  const type = opts.type ?? 6;
  const channels = type === 6 ? 4 : type === 2 ? 3 : 1;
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
      const predicted = [0, a, b, (a + b) >> 1, paeth][filter];
      rows.push((line[i] - predicted) & 255);
    }
    prev = line;
  }
  const idat = deflateSync(Uint8Array.from(rows));
  // Split the data over two IDAT chunks, as real files often are.
  const cut = idat.length >> 1;
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be32(side), ...be32(side), 8, type, 0, 0, opts.interlace ?? 0]),
    ...(type === 3 ? chunk('PLTE', [255, 0, 0, 0, 0, 255]) : []),
    ...(opts.trns ? chunk('tRNS', opts.trns) : []),
    ...chunk('IDAT', idat.subarray(0, cut)),
    ...chunk('IDAT', idat.subarray(cut)),
    ...chunk('IEND', []),
  ]);
}

const solid = (): Pixel => [20, 90, 250, 255];
/** A disc on a clear ground: corners are see-through. */
const disc = (side: number) => (x: number, y: number): Pixel => {
  const r = side / 2;
  return Math.hypot(x + 0.5 - r, y + 0.5 - r) <= r ? [250, 190, 30, 255] : [0, 0, 0, 0];
};

describe('sniffImage', () => {
  it('goes by the first bytes', () => {
    expect(sniffImage(png(4, solid))).toBe('image/png');
    expect(sniffImage(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffImage(Uint8Array.from([...'GIF89a'].map((c) => c.charCodeAt(0))))).toBe('image/gif');
    expect(sniffImage(Uint8Array.from([...'RIFF....WEBPVP8 '].map((c) => c.charCodeAt(0))))).toBe('image/webp');
  });

  it('knows nothing else: no SVG, no HTML error page', () => {
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('<!doctype html><title>Not found</title>'))).toBeNull();
    expect(sniffImage(new Uint8Array(0))).toBeNull();
  });
});

describe('pngFillsSquare', () => {
  it('is true for a picture that is opaque to its corners, with every row filter', () => {
    for (const filter of [0, 1, 2, 3, 4]) expect(pngFillsSquare(png(24, solid, { filter }))).toBe(true);
    expect(pngFillsSquare(png(24, solid, { type: 2 }))).toBe(true);
  });

  it('is false for a shape on a clear ground, with every row filter', () => {
    for (const filter of [0, 1, 2, 3, 4]) expect(pngFillsSquare(png(24, disc(24), { filter }))).toBe(false);
  });

  it('is false when only an edge is clear', () => {
    expect(pngFillsSquare(png(24, (x, y) => (y === 0 && x > 6 && x < 18 ? [0, 0, 0, 0] : solid())))).toBe(false);
  });

  it('reads palette pictures with clear entries', () => {
    const corners = (x: number, y: number): Pixel => [(x === 0 || x === 15) && (y === 0 || y === 15) ? 1 : 0, 0, 0, 0];
    expect(pngFillsSquare(png(16, corners, { type: 3, trns: [255, 0] }))).toBe(false);
    expect(pngFillsSquare(png(16, corners, { type: 3, trns: [255, 255] }))).toBe(true);
    expect(pngFillsSquare(png(16, corners, { type: 3 }))).toBe(true);
  });

  it('says it cannot tell rather than guess', () => {
    expect(pngFillsSquare(png(8, solid, { interlace: 1 }))).toBeNull();
    expect(pngFillsSquare(Uint8Array.of(1, 2, 3))).toBeNull();
    const cut = png(24, solid);
    expect(pngFillsSquare(cut.subarray(0, cut.length - 30))).toBeNull();
  });
});

describe('pngInsideIco', () => {
  const ico = (images: { side: number; data: Uint8Array }[]) => {
    let offset = 6 + images.length * 16;
    const dir: number[] = [];
    for (const im of images) {
      const n = im.data.length;
      dir.push(im.side & 255, im.side & 255, 0, 0, 1, 0, 32, 0, n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, offset & 255, (offset >> 8) & 255, (offset >> 16) & 255, 0);
      offset += n;
    }
    return Uint8Array.from([0, 0, 1, 0, images.length, 0, ...dir, ...images.flatMap((im) => [...im.data])]);
  };

  it('takes the largest PNG out of an .ico', () => {
    const small = png(16, solid);
    const large = png(32, disc(32));
    const file = ico([{ side: 16, data: small }, { side: 32, data: large }]);
    expect(sniffImage(file)).toBe('image/x-icon');
    expect(pngInsideIco(file)).toEqual(large);
    expect(describeIcon(file)?.uri.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('R2-L3: an .ico of bitmaps is not kept (it would go to the phone\'s BMP decoder)', () => {
    const file = ico([{ side: 16, data: Uint8Array.from([40, 0, 0, 0, 16, 0, 0, 0, 32, 0, 0, 0, 1, 0, 32, 0]) }]);
    expect(pngInsideIco(file)).toBeNull();
    expect(describeIcon(file)).toBeNull();
  });
});

/** The chunks of a PNG, with whether each one's CRC is right. */
function chunks(b: Uint8Array): { name: string; crcOk: boolean }[] {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (d: Uint8Array) => {
    let c = 0xffffffff;
    for (const v of d) c = table[(c ^ v) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const out: { name: string; crcOk: boolean }[] = [];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 8; at < b.length; ) {
    const len = view.getUint32(at);
    const name = String.fromCharCode(...b.subarray(at + 4, at + 8));
    out.push({ name, crcOk: view.getUint32(at + 8 + len) === crc(b.subarray(at + 4, at + 8 + len)) });
    at += 12 + len;
  }
  return out;
}
const fileOf = (uri: string) => base64.decode(uri.slice(uri.indexOf(',') + 1));

describe('describeIcon', () => {
  it('keeps a PNG as a data URI and says whether it fills its square', () => {
    expect(describeIcon(png(24, solid))).toMatchObject({ bleed: true });
    expect(describeIcon(png(24, disc(24)))).toMatchObject({ bleed: false });
  });

  it("R2-L3: what is kept is a PNG the app wrote itself, never the site's bytes", () => {
    const site = png(24, solid, { filter: 4 });
    const kept = describeIcon(site)!;
    expect(kept.uri.startsWith('data:image/png;base64,')).toBe(true);
    const file = fileOf(kept.uri);
    expect(file).not.toEqual(site);
    expect(chunks(file)).toEqual([
      { name: 'IHDR', crcOk: true },
      { name: 'IDAT', crcOk: true },
      { name: 'IEND', crcOk: true },
    ]);
    const px = readPng(file)!;
    expect([px.width, px.height]).toEqual([24, 24]);
    expect(px.at(5, 7)).toEqual([20, 90, 250, 255]);
  });

  it('R2-L3: a large picture is made no larger than ICON_SIDE, the clear ground kept clear', () => {
    const kept = describeIcon(png(512, disc(512)))!;
    const px = readPng(fileOf(kept.uri))!;
    expect([px.width, px.height]).toEqual([ICON_SIDE, ICON_SIDE]);
    expect(px.at(0, 0)[3]).toBe(0);
    expect(px.at(48, 48)).toEqual([250, 190, 30, 255]);
  });

  it('R2-L3: GIF, WebP, BMP and JPEG are not kept, whatever follows their first bytes', () => {
    const tail = new Uint8Array(64).fill(7);
    const gif = Uint8Array.from([...[...'GIF89a'].map((c) => c.charCodeAt(0)), ...tail]);
    const webp = Uint8Array.from([...[...'RIFF'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0, ...[...'WEBPVP8 '].map((c) => c.charCodeAt(0)), ...tail]);
    const bmp = Uint8Array.from([0x42, 0x4d, ...tail]);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...tail]);
    for (const f of [gif, webp, bmp, jpeg]) expect(describeIcon(f)).toBeNull();
  });

  it('R2-L3: a PNG it cannot read (interlaced, damaged, larger than 512) is not kept either', () => {
    expect(describeIcon(png(513, solid))).toBeNull();
    expect(describeIcon(png(8, solid, { interlace: 1 }))).toBeNull();
    const cut = png(24, solid);
    expect(describeIcon(cut.subarray(0, cut.length - 30))).toBeNull();
  });

  it('refuses what is not a picture, and anything too large', () => {
    expect(describeIcon(new TextEncoder().encode('<html>blocked</html>'))).toBeNull();
    expect(describeIcon(new Uint8Array(0))).toBeNull();
    const huge = new Uint8Array(MAX_ICON_BYTES + 1);
    huge.set(png(4, solid));
    expect(describeIcon(huge)).toBeNull();
  });
});

describe('iconCandidates', () => {
  const origin = 'https://app.example.org';

  it('tries the two usual places when the page says nothing', () => {
    expect(iconCandidates(origin)).toEqual([`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`]);
  });

  it('prefers the link nearest the shown size, home-screen icons first', () => {
    const list = iconCandidates(origin, [
      { href: 'https://cdn.example.org/favicon.png', rel: 'shortcut icon', sizes: '', type: 'image/png' },
      { href: 'https://cdn.example.org/512.png', rel: 'apple-touch-icon', sizes: '512x512', type: '' },
      { href: 'https://cdn.example.org/192.png', rel: 'apple-touch-icon', sizes: '192x192', type: '' },
      { href: 'https://cdn.example.org/192i.png', rel: 'icon', sizes: '192x192', type: 'image/png' },
    ]);
    expect(list.slice(0, 4)).toEqual([
      'https://cdn.example.org/192.png',
      'https://cdn.example.org/192i.png',
      'https://cdn.example.org/512.png',
      'https://cdn.example.org/favicon.png',
    ]);
    expect(list.slice(-2)).toEqual([`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`]);
  });

  it('skips SVG, other kinds of link, and addresses that are not https', () => {
    const list = iconCandidates(origin, [
      { href: `${origin}/icon.svg`, rel: 'icon', sizes: 'any', type: 'image/svg+xml' },
      { href: `${origin}/mask.svg?v=2`, rel: 'icon', sizes: '', type: '' },
      { href: `${origin}/style.css`, rel: 'stylesheet', sizes: '', type: '' },
      { href: 'http://tracker.example.com/pixel.png', rel: 'icon', sizes: '64x64', type: '' },
      { href: 'file:///data/secret.png', rel: 'icon', sizes: '64x64', type: '' },
      { href: `${origin}/favicon.ico`, rel: 'shortcut icon', sizes: '', type: '' },
    ]);
    expect(list).toEqual([`${origin}/favicon.ico`, `${origin}/apple-touch-icon.png`]);
  });

  it('R2-I3: a plain-http site gets no icon, not even its own (http://filesystem.local… is a file of the app)', () => {
    const local = 'http://localhost:8090';
    expect(iconCandidates(local, [{ href: `${local}/icon.png`, rel: 'icon', sizes: '', type: '' }])).toEqual([]);
    const fs = 'http://filesystem.local';
    expect(iconCandidates(fs, [{ href: `${fs}/data/user/0/app/files/x.png`, rel: 'icon', sizes: '', type: '' }])).toEqual([]);
  });

  it('R2-I3: only https on a public name, never this phone or the local network', () => {
    for (const bad of [
      'http://filesystem.local/data/x.png',
      'https://filesystem.local/x.png',
      'https://filesystem.localhost.example.com/x.png',
      'https://127.0.0.1/x.png',
      'https://192.168.1.1/favicon.ico',
      'https://localhost/x.png',
      'https://router/x.png',
      'https://printer.local/x.png',
      'https://nas.home.arpa/x.png',
      'https://user@cdn.example.org/x.png',
      'HTTP://cdn.example.org/x.png',
      'file:///data/x.png',
    ])
      expect([bad, iconUrlAllowed(bad)]).toEqual([bad, false]);
    for (const ok of ['https://cdn.example.org/x.png', 'HTTPS://CDN.example.org/x.png', 'https://xn--r8jz45g.jp/favicon.ico'])
      expect([ok, iconUrlAllowed(ok)]).toEqual([ok, true]);
  });
});
