/**
 * A2-L18, round 4: amount.ts groups thousands in time that grows with the length. The pattern it used before,
 * /\B(?=(\d{3})+(?!\d))/g, took time in the square of the digit count: 80,000 digits, about 3.8 s a call in Jest/V8
 * here. A balance comes from an RPC with no limit on its length (viem's getBalance, src/core/tokens/balances.ts), and
 * the home screen's card formats it (BalanceCard), so a lying RPC could hold the home screen. Nothing on screen may
 * change: the old pattern is kept here, and the new grouping is compared with it on every shape callers pass.
 */
import { maxUint256 } from 'viem';

import { formatAmount, formatTyped, groupThousands, toDecimalString } from '../amount';

const PATTERN = /\B(?=(\d{3})+(?!\d))/g;
const before = (text: string) => text.replace(PATTERN, ',');

/** formatAmount as it was at 8a91218, with the pattern. */
function formatAmountBefore(raw: bigint, decimals: number, maxFraction = 4): string {
  const exact = toDecimalString(raw < 0n ? -raw : raw, decimals);
  const [whole, frac = ''] = exact.split('.');
  const cut = frac.slice(0, maxFraction).replace(/0+$/, '');
  if (raw !== 0n && whole === '0' && !cut) return `< 0.${'0'.repeat(Math.max(0, maxFraction - 1))}1`;
  return `${raw < 0n ? '-' : ''}${before(whole)}${cut ? `.${cut}` : ''}`;
}

/** formatTyped as it was at 8a91218, with the pattern. */
function formatTypedBefore(input: string): string {
  const [whole, frac] = input.split('.');
  const grouped = before(whole || '0');
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

/** Seeded (mulberry32), so a failure comes out the same when it is run again. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = seeded(20261213);
const int = (n: number) => Math.floor(random() * n);
const pick = <T>(list: readonly T[]): T => list[int(list.length)];

/** `n` random digits, the first `zeros` of them 0. */
function digits(n: number, zeros = 0): string {
  let s = '';
  for (let i = 0; i < n; i++) s += i < zeros ? '0' : String(int(10));
  return s;
}

/** Digit strings of every length from 0 to 400: random, with no leading zero, with leading zeros, all zeros. */
function digitStrings(): string[] {
  const out: string[] = [];
  for (let n = 0; n <= 400; n++) {
    for (let k = 0; k < 6; k++) out.push(digits(n));
    if (n) out.push(String(1 + int(9)) + digits(n - 1));
    for (let k = 0; k < 3 && n; k++) out.push(digits(n, 1 + int(n)));
    out.push('0'.repeat(n), '9'.repeat(n));
  }
  return out;
}

/** The amounts in use: the numbers the other tests show grouped (amount.test.ts's among them), and a uint256's largest. */
const IN_USE = [
  '1000', '5000', '2000', '1050', '10000', '60000', '6000', '1500', '91255', '8400', '150000', '120000', '12346', '12345',
  '100000', '1235', '1234', '1200', '1234567', '1000000', '1000000000000', '1000000000000000000', '98000000000000000000',
  '97510000000000000000', '100000000000000000000', maxUint256.toString(),
];
const E = 10n ** 18n;

describe('A2-L18 round 4: the thousands grouping comes out as the pattern did', () => {
  it('for digit strings of every length from 0 to 400, with and without leading zeros', () => {
    const all = digitStrings();
    expect(all.length).toBeGreaterThan(4000);
    for (const s of all) expect(groupThousands(s)).toBe(before(s));
    // A few by hand.
    expect(['', '0', '00', '000', '0000', '1234', '123456', '0001234'].map(groupThousands)).toEqual(['', '0', '00', '000', '0,000', '1,234', '123,456', '0,001,234']);
  });

  it('for what callers pass: a sign, "0", nothing, a "." with or without a fraction', () => {
    const fixed = ['', '0', '.', '0.', '.5', '.000', '00.', '-', '+', '-0', '-.5', '-123', '-1234', '+1234', '-123456.7', '1234.', '12345.60', '1.2.3', '1234..5'];
    for (const s of fixed) {
      expect(groupThousands(s)).toBe(before(s));
      expect(formatTyped(s)).toBe(formatTypedBefore(s));
    }
    for (let k = 0; k < 4000; k++) {
      const sign = pick(['', '', '', '-', '+']);
      const n = int(401);
      const whole = k % 4 === 0 && n ? digits(n, 1 + int(n)) : digits(n);
      const tail = pick(['', '', '.', `.${digits(int(9))}`, `.${digits(int(40))}`, `.${digits(int(5))}000`]);
      const s = `${sign}${whole}${tail}`;
      expect(groupThousands(s)).toBe(before(s));
      expect(formatTyped(s)).toBe(formatTypedBefore(s));
    }
  });

  it('for balances of any size and sign, with any decimals a token can have (0 to 36) and any number of decimals shown', () => {
    for (const raw of [0n, 1n, -1n, 999n, 1000n, E - 1n, E, 1000n * E, maxUint256, -maxUint256]) {
      for (const decimals of [0, 2, 6, 8, 18, 36]) {
        for (const shown of [0, 2, 4, 8]) expect(formatAmount(raw, decimals, shown)).toBe(formatAmountBefore(raw, decimals, shown));
      }
    }
    for (let k = 0; k < 3000; k++) {
      const n = 1 + int(400);
      const raw = BigInt(digits(n)) * (k % 3 === 0 ? -1n : 1n);
      const decimals = int(37);
      const shown = int(9);
      expect(formatAmount(raw, decimals, shown)).toBe(formatAmountBefore(raw, decimals, shown));
      expect(formatAmount(raw, decimals)).toBe(formatAmountBefore(raw, decimals));
    }
  });

  it('for any text, not only digits: a "," before a run of three after a letter or "_", as \\B gave it', () => {
    const chars = ['0', '1', '2', '5', '7', '9', '0', '3', 'a', 'Z', '_', '-', '+', '.', ',', ' ', 'é', '٣', '１', '😀', '\n'];
    for (let k = 0; k < 6000; k++) {
      let s = '';
      for (let i = int(k % 10 === 0 ? 400 : 40); i > 0; i--) s += pick(chars);
      expect(groupThousands(s)).toBe(before(s));
    }
    expect(['a123', '_123456', 'a1234', 'é123', '-123', ' 123', ',123', '1,234', '١٢٣٤', '１２３４'].map(groupThousands)).toEqual(
      ['a,123', '_,123,456', 'a1,234', 'é123', '-123', ' 123', ',123', '1,234', '١٢٣٤', '１２３４'],
    );
  });

  it('for the amounts in use: the other tests’ grouped numbers and amount.test.ts’s examples', () => {
    for (const s of IN_USE) {
      expect(groupThousands(s)).toBe(before(s));
      expect(formatTyped(s)).toBe(formatTypedBefore(s));
      expect(formatAmount(BigInt(s) * E, 18)).toBe(formatAmountBefore(BigInt(s) * E, 18));
    }
    for (const raw of [8400n * E, 42_199_999_999_999_999n, 1n, 0n]) expect(formatAmount(raw, 18)).toBe(formatAmountBefore(raw, 18));
    for (const s of ['12345.60', '1234.']) expect(formatTyped(s)).toBe(formatTypedBefore(s));
    // As amount.test.ts has them.
    expect(formatAmount(8400n * E, 18)).toBe('8,400');
    expect(formatTyped('12345.60')).toBe('12,345.60');
    expect(formatTyped('1234.')).toBe('1,234.');
  });
});

describe('A2-L18 round 4: grouping takes time in step with the length', () => {
  const N = 80_000;
  const grouped = `77${',777'.repeat((N - 2) / 3)}`;

  it('a balance 80,000 digits long, as a lying RPC could give it, is formatted at once (before, about 3.8 s)', () => {
    const raw = BigInt('7'.repeat(N + 18));
    const t0 = performance.now();
    const shown = formatAmount(raw, 18);
    const took = performance.now() - t0;
    expect(shown).toBe(`${grouped}.7777`);
    // About 11 ms here, 7 of them BigInt's own toString.
    expect(took).toBeLessThan(500);
  });

  it('so is a typed or set amount that long (formatTyped), and a million digits (before, minutes)', () => {
    let t0 = performance.now();
    const typed = formatTyped(`${'7'.repeat(N)}.5`);
    let took = performance.now() - t0;
    expect(typed).toBe(`${grouped}.5`);
    // About 5 ms here.
    expect(took).toBeLessThan(500);
    t0 = performance.now();
    const million = groupThousands('7'.repeat(1_000_000));
    took = performance.now() - t0;
    expect(million).toBe(`7${',777'.repeat(333_333)}`);
    // About 70 ms here.
    expect(took).toBeLessThan(1000);
  });
});
