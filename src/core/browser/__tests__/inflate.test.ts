/** The small inflate against Node's zlib: every block type, and the ways damaged data must fail. */
import { inflateZlib } from '../inflate';

import { deflateSync, Z_FIXED } from '../__fixtures__/deflate';

function bytes(n: number, pattern: (i: number) => number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = pattern(i) & 0xff;
  return b;
}

// A fixed pseudo-random stream, so the test is the same every run.
function noise(n: number): Uint8Array {
  let x = 0x2545f491;
  return bytes(n, () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x;
  });
}

describe('inflateZlib', () => {
  const samples: [string, Uint8Array][] = [
    ['nothing', new Uint8Array(0)],
    ['one byte', Uint8Array.of(7)],
    ['a long run', bytes(70_000, () => 0xab)],
    ['text-like', new TextEncoder().encode('EthPay '.repeat(4000))],
    ['a ramp', bytes(20_000, (i) => i * 7)],
    ['noise', noise(40_000)],
    ['noise then repeats', Uint8Array.from([...noise(3000), ...noise(3000), ...bytes(9000, (i) => i % 9)])],
  ];

  it.each(samples)('gives back %s at every compression level', (_name, data) => {
    for (const level of [0, 1, 6, 9]) {
      const packed = new Uint8Array(deflateSync(data, { level }));
      const out = inflateZlib(packed, data.length);
      expect(out.length).toBe(data.length);
      expect(out.every((v, i) => v === data[i])).toBe(true);
    }
  });

  it('reads fixed-code blocks', () => {
    const data = new TextEncoder().encode('aaaaabbbbbcccccaaaaabbbbb');
    const packed = new Uint8Array(deflateSync(data, { strategy: Z_FIXED }));
    expect(new TextDecoder().decode(inflateZlib(packed, data.length))).toBe('aaaaabbbbbcccccaaaaabbbbb');
  });

  it('never writes past the size asked for', () => {
    const packed = new Uint8Array(deflateSync(bytes(5000, (i) => i)));
    expect(() => inflateZlib(packed, 4999)).toThrow();
    const bomb = new Uint8Array(deflateSync(new Uint8Array(1_000_000)));
    expect(() => inflateZlib(bomb, 1000)).toThrow();
  });

  it('refuses what is not a zlib stream, and data cut short', () => {
    expect(() => inflateZlib(Uint8Array.of(1, 2, 3, 4), 10)).toThrow();
    expect(() => inflateZlib(new Uint8Array(0), 10)).toThrow();
    const packed = new Uint8Array(deflateSync(noise(2000)));
    expect(() => inflateZlib(packed.subarray(0, packed.length - 40), 2000)).toThrow();
  });

  describe('looks at the clock all along (audit A4-I44)', () => {
    const looks = (packed: Uint8Array, size: number) => {
      let n = 0;
      inflateZlib(packed, size, () => void n++);
      return n;
    };
    const HEAD = [0x78, 0x9c];

    it('at each block, also when the blocks write nothing', () => {
      // An empty fixed block is 10 bits: last or not, the type (01), and the end code of seven zeros.
      const n = 1000;
      const bits: number[] = [];
      for (let i = 0; i < n; i++) bits.push(i === n - 1 ? 1 : 0, 1, 0, 0, 0, 0, 0, 0, 0, 0);
      const body = new Uint8Array(Math.ceil(bits.length / 8));
      bits.forEach((b, i) => (body[i >> 3] |= b << (i & 7)));
      expect(looks(Uint8Array.from([...HEAD, ...body]), 10)).toBeGreaterThanOrEqual(n);
    });

    it('at each stored block, empty or not', () => {
      const n = 50;
      const body: number[] = [];
      for (let i = 0; i < n; i++) body.push(i === n - 1 ? 1 : 0, 0, 0, 0xff, 0xff);
      expect(looks(Uint8Array.from([...HEAD, ...body]), 10)).toBeGreaterThanOrEqual(n);
      const data = noise(200_000);
      expect(looks(new Uint8Array(deflateSync(data, { level: 0 })), data.length)).toBeGreaterThanOrEqual(3);
    });

    it('stops as soon as the clock says so', () => {
      const stop = () => {
        throw new Error('late');
      };
      expect(() => inflateZlib(Uint8Array.from([...HEAD, 1, 0, 0, 0xff, 0xff]), 10, stop)).toThrow('late');
    });
  });
});
