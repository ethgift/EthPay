import { nextAmountText } from '../useAmountInput';

const type = (keys: string, decimals = 18) => [...keys].reduce((s, k) => nextAmountText(s, k, decimals), '');

describe('amount typing', () => {
  it('keeps the text a valid amount', () => {
    expect(type('0012')).toBe('12');
    expect(type('.5')).toBe('0.5');
    expect(type('1..2')).toBe('1.2');
    expect(type('1.123456789')).toBe('1.12345678'); // at most 8 decimals on the pad
    expect(type('1.234', 2)).toBe('1.23');
    expect(type('5.', 0)).toBe('5');
  });
});
