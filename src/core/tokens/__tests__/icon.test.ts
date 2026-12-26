import { describeTokenIcon, isTokenIconUri, MAX_TOKEN_ICON_BYTES, tokenIconUrl } from '../icon';

// USDC on Ethereum: a public contract address.
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

/** The start of a PNG file: its signature and an IHDR saying how large the picture is. */
function png(width: number, height: number, extra = 0): Uint8Array {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  b[24] = 8;
  b[25] = 6;
  return b;
}

describe("where a token's picture is looked for", () => {
  it("is the public list's folder for the chain, named by the address in checksum form", () => {
    const url = 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png';
    expect(tokenIconUrl(1, USDC)).toBe(url);
    // However the address was typed, the list is asked in the one form it knows.
    expect(tokenIconUrl(1, USDC.toLowerCase())).toBe(url);
    expect(tokenIconUrl(137, USDC)).toContain('/blockchains/polygon/assets/');
    expect(tokenIconUrl(8453, USDC)).toContain('/blockchains/base/assets/');
  });

  it('is nowhere for a chain the list does not have, or for something that is not an address', () => {
    expect(tokenIconUrl(31337, USDC)).toBeNull();
    expect(tokenIconUrl(11155111, USDC)).toBeNull();
    expect(tokenIconUrl(1, '0x1234')).toBeNull();
    expect(tokenIconUrl(1, '../../evil')).toBeNull();
  });
});

describe('what is kept of a downloaded picture', () => {
  it('takes a PNG of a sane size as a data URI', () => {
    const uri = describeTokenIcon(png(256, 256));
    expect(uri).toMatch(/^data:image\/png;base64,/);
    expect(isTokenIconUri(uri)).toBe(true);
  });

  it('refuses anything that is not a PNG by its own first bytes', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(64));
    expect(describeTokenIcon(svg)).toBeNull();
    const jpeg = new Uint8Array(64);
    jpeg.set([0xff, 0xd8, 0xff]);
    expect(describeTokenIcon(jpeg)).toBeNull();
    expect(describeTokenIcon(new Uint8Array(0))).toBeNull();
  });

  it('refuses a picture that is too large, in bytes or in pixels', () => {
    expect(describeTokenIcon(png(256, 256, MAX_TOKEN_ICON_BYTES))).toBeNull();
    expect(describeTokenIcon(png(5000, 256))).toBeNull();
    expect(describeTokenIcon(png(0, 256))).toBeNull();
  });

  it('refuses a PNG that does not begin with its header: the size read would be another chunk\'s (audit A4-I43)', () => {
    const honest = png(20_000, 20_000);
    // A private chunk of the header's length, saying 64 x 64 where the size is read; the real header after it.
    const decoy = png(64, 64);
    decoy.set([0x70, 0x72, 0x56, 0x74], 12); // prVt
    const file = new Uint8Array(decoy.length + honest.length - 8);
    file.set(decoy);
    file.set(honest.subarray(8), decoy.length);
    expect(describeTokenIcon(file)).toBeNull();
    // Named IHDR, but not of its length.
    const long = png(64, 64);
    long[11] = 14;
    expect(describeTokenIcon(long)).toBeNull();
    // An interlaced picture is as good as any: a true logo may be saved so.
    const interlaced = png(64, 64);
    interlaced[28] = 1;
    expect(describeTokenIcon(interlaced)).not.toBeNull();
  });

  it('reads back only what it made', () => {
    expect(isTokenIconUri('data:image/svg+xml;base64,AAAA')).toBe(false);
    expect(isTokenIconUri('https://example.com/logo.png')).toBe(false);
    expect(isTokenIconUri('data:image/png;base64,AA"onerror="x')).toBe(false);
    expect(isTokenIconUri(null)).toBe(false);
  });
});
