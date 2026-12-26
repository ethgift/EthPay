/**
 * D164 (audit A3-L11, docs/security/AUDIT_2026-12-13.md): the approval-limit field read a typed "," by the app's
 * language, so with the app in English, Japanese or Chinese and a phone whose region's decimal key gives ",", "0,5"
 * became 5 and "0,05" became 5. Now it is read the same in every language: text with both "," and ".", or with a ","
 * not followed by exactly three digits, is refused (null: the field shows red). "1,000" is still a thousands mark.
 */
import { LANGUAGES, setLanguage } from '@/i18n';

import { parseCapAmount, parseTypedAmount } from '../amount';

afterEach(() => setLanguage('ja'));

const E18 = 10n ** 18n;

describe.each(LANGUAGES)('in %s', (lang) => {
  beforeEach(() => setLanguage(lang));

  it.each(['0,5', '0,05', '1,5', '1,25', '1,0000', '12,34,567', '1,000,5', '1.000,5', '1,000.5', '0,125', '1234,567', ',500', '1,,000', '1,', ',', '000,000'])(
    '「%s」 is refused',
    (typed) => {
      expect(parseCapAmount(typed, 18)).toBeNull();
    },
  );

  it.each([
    ['1,000', 1000n * E18],
    ['12,345,678', 12_345_678n * E18],
    ['999,999', 999_999n * E18],
    ['0.5', E18 / 2n],
    ['.5', E18 / 2n],
    ['1000', 1000n * E18],
    ['1000.25', 100025n * 10n ** 16n],
    ['1 000', 1000n * E18],
    ['1’000.5', 10005n * 10n ** 17n],
    [' 5 ', 5n * E18],
  ])('「%s」 is read as before', (typed, want) => {
    expect(parseCapAmount(typed, 18)).toBe(want);
  });

  it('what is not a number, or has more decimals than the token, is refused as before', () => {
    expect(parseCapAmount('abc', 18)).toBeNull();
    expect(parseCapAmount('0.123', 2)).toBeNull();
    expect(parseCapAmount('-1', 18)).toBeNull();
  });
});

it('control: the shared typed-amount reader (other fields) is as it was', () => {
  setLanguage('en');
  expect(parseTypedAmount('0,5', 18)).toBe(5n * E18);
  setLanguage('de');
  expect(parseTypedAmount('0,5', 18)).toBe(E18 / 2n);
});
