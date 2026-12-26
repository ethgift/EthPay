import { base64 } from '@scure/base';

import { deflateSync } from '@/core/browser/__fixtures__/deflate';
import { memoryDriver } from '@/store/settings/drivers';

import { downloadImage } from '../downloadImage';
import { provideTokenIconStorage, refreshTokenIcon, tokenIconColour } from '../tokenIconState';

jest.mock('../downloadImage', () => ({ downloadImage: jest.fn() }));
const download = downloadImage as jest.MockedFunction<typeof downloadImage>;

// PEPE on Ethereum: a public token contract.
const PEPE = { id: 'ethereum:0x6982508145454ce325ddbe47a25d4ec3d2311933', symbol: 'PEPE', network: 'ethereum' as const, address: '0x6982508145454ce325ddbe47a25d4ec3d2311933' };
const KEY = `tokenIcon.v1:${PEPE.id}`;

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (name: string, data: number[] | Uint8Array) => [...be32(data.length), ...[...name].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];

/** A small PNG of one colour. */
function png(r: number, g: number, b: number, side = 8): Uint8Array {
  const rows: number[] = [];
  for (let y = 0; y < side; y++) {
    rows.push(0);
    for (let x = 0; x < side; x++) rows.push(r, g, b, 255);
  }
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be32(side), ...be32(side), 8, 6, 0, 0, 0]),
    ...chunk('IDAT', deflateSync(Uint8Array.from(rows))),
    ...chunk('IEND', []),
  ]);
}

const driver = memoryDriver();
const kept = () => JSON.parse(driver.get(KEY) ?? 'null') as { icon: string | null; at: number; tint?: string | null } | null;

beforeEach(() => {
  download.mockReset();
  driver.delete(KEY);
  driver.delete('tokenIcon.v1.index');
  provideTokenIconStorage(() => driver);
});

describe("the average colour of an added token's picture", () => {
  it('is worked out when the picture arrives, and kept with it', async () => {
    download.mockResolvedValue(png(60, 160, 60));
    expect(tokenIconColour(PEPE.id)).toBeNull();
    await refreshTokenIcon(PEPE, 1000);
    expect(kept()).toMatchObject({ at: 1000, tint: '#3CA03C' });
    expect(kept()?.icon).toMatch(/^data:image\/png;base64,/);
    expect(tokenIconColour(PEPE.id)).toBe('#3CA03C');
    // Read back from what was kept, as after the app starts again.
    provideTokenIconStorage(() => driver);
    expect(tokenIconColour(PEPE.id)).toBe('#3CA03C');
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('is worked out once for a picture kept before colours were, without asking anyone', () => {
    driver.set(KEY, JSON.stringify({ icon: `data:image/png;base64,${base64.encode(png(200, 40, 40))}`, at: 5 }));
    provideTokenIconStorage(() => driver);
    expect(tokenIconColour(PEPE.id)).toBe('#C82828');
    expect(kept()).toMatchObject({ at: 5, tint: '#C82828' });
    expect(download).not.toHaveBeenCalled();
  });

  it('is nothing for a token with no picture, and for a picture that cannot be read', async () => {
    download.mockResolvedValue(null);
    await refreshTokenIcon(PEPE, 1000);
    expect(kept()).toEqual({ icon: null, at: 1000 });
    expect(tokenIconColour(PEPE.id)).toBeNull();

    // A PNG by its header only, with no picture in it: kept as a picture, but it has no colour.
    const header = new Uint8Array(33);
    header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 8, 0, 0, 0, 8, 8, 6]);
    driver.delete(KEY);
    provideTokenIconStorage(() => driver);
    download.mockResolvedValue(header);
    await refreshTokenIcon(PEPE, 2000);
    expect(kept()).toMatchObject({ tint: null });
    expect(tokenIconColour(PEPE.id)).toBeNull();
  });

  it('does not take a colour that is not one from what was kept', () => {
    driver.set(KEY, JSON.stringify({ icon: `data:image/png;base64,${base64.encode(png(10, 20, 30))}`, at: 5, tint: 'red; evil' }));
    provideTokenIconStorage(() => driver);
    // Not trusted as kept: worked out again from the picture.
    expect(tokenIconColour(PEPE.id)).toBe('#0A141E');
  });
});
