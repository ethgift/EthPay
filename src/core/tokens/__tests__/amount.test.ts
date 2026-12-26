import { amountAt, formatAmount, formatTyped, fractionOf, parseAmount, sliderStep, toDecimalString } from '../amount';

const E = 10n ** 18n;

describe('amounts', () => {
  it('parses what people type', () => {
    expect(parseAmount('1,234.5', 18)).toBe(1234n * E + E / 2n);
    expect(parseAmount('.5', 6)).toBe(500000n);
    expect(parseAmount('0', 18)).toBe(0n);
    expect(parseAmount('1.1234567', 6)).toBeNull();
    expect(parseAmount('-1', 18)).toBeNull();
    expect(parseAmount('1e3', 18)).toBeNull();
    expect(parseAmount('', 18)).toBeNull();
  });

  it('formats for display without rounding up', () => {
    expect(formatAmount(8400n * E, 18)).toBe('8,400');
    expect(formatAmount(42_199_999_999_999_999n, 18)).toBe('0.0421');
    expect(formatAmount(1n, 18)).toBe('< 0.0001');
    expect(formatAmount(0n, 18)).toBe('0');
    expect(toDecimalString(1500000000000000000n, 18)).toBe('1.5');
    expect(formatTyped('12345.60')).toBe('12,345.60');
    expect(formatTyped('1234.')).toBe('1,234.');
  });

  it('picks the slider step from the holding (docs/SCREENS.md examples)', () => {
    expect(sliderStep(95n * E, 18)).toBe(E / 100n); // 0.01 ETH
    expect(sliderStep(8400n * E, 18)).toBe(E); // 1 JPYC
    expect(sliderStep(12500n * E, 18)).toBe(10n * E); // 10 COINU
    expect(sliderStep(999n, 0)).toBe(1n); // below the smallest unit
  });

  it('maps the slider both ways, with the exact maximum at the right end', () => {
    const max = 8400n * E + 123n;
    expect(amountAt(1, max, E)).toBe(max);
    expect(amountAt(0.5, max, E)).toBe(4200n * E);
    expect(amountAt(0, max, E)).toBe(0n);
    expect(fractionOf(4200n * E, 8400n * E)).toBeCloseTo(0.5);
    expect(fractionOf(max, max)).toBe(1);
  });
});
