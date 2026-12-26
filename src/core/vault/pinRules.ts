/**
 * PINs that are easy to guess, refused when a PIN is chosen (first run and パスコードの変更): the same digit six
 * times, a run (123456, 987654, 890123), a repeated pattern (121212, 123123, 112233, 111222), anything that
 * reads as a date (YYMMDD, MMDDYY, DDMMYY, YYYYMM, MMYYYY with 19xx or 20xx; a Japanese-era birthday such as
 * 500304 reads as YYMMDD), and a short list of well-known ones (keypad lines, π…). About one in ten 6-digit
 * PINs, most of them dates (audit L1, docs/security/fixes/accessibility-secrets.md §8).
 *
 * A PIN already in use is never refused at unlock: its owner is asked once to change it (D54).
 */
import { msg } from '@/i18n';

export type PinWeakness = 'same' | 'sequence' | 'repeat' | 'date' | 'common';

/** What the PIN pad says when a weak PIN is refused. */
export const WEAK_PIN_TEXT = msg('かんたんすぎる番号です。同じ数字、順番の数字、日付に見える番号は使えません。ほかの番号にしてください。');

const COMMON = new Set([
  // Lines and shapes on the number pad.
  '147258', '258369', '369258', '963852', '852741', '741852', '147852', '258147', '369147', '147369',
  '159753', '357159', '951357', '753159', '159357', '753951', '789456', '456123', '123789', '987321',
  '321654', '654987', '789123', '258456', '456852',
  // Mirrored and well known.
  '123321', '321123', '456654', '789987', '112358', '314159', '271828', '142857', '246810', '102030',
]);

const month = (s: string) => {
  const m = Number(s);
  return m >= 1 && m <= 12;
};
const day = (s: string) => {
  const d = Number(s);
  return d >= 1 && d <= 31;
};
const year4 = (s: string) => /^(19|20)\d\d$/.test(s);

function looksLikeDate(pin: string): boolean {
  const [a, b, c] = [pin.slice(0, 2), pin.slice(2, 4), pin.slice(4, 6)];
  return (
    (month(b) && day(c)) || // YYMMDD
    (month(a) && day(b)) || // MMDDYY
    (day(a) && month(b)) || // DDMMYY
    (year4(pin.slice(0, 4)) && month(c)) || // YYYYMM
    (month(a) && year4(pin.slice(2))) // MMYYYY
  );
}

export function pinWeakness(pin: string): PinWeakness | null {
  if (/^(\d)\1{5}$/.test(pin)) return 'same';
  const d = [...pin].map(Number);
  const step = (k: number) => d.every((x, i) => i === 0 || (d[i - 1] + k + 10) % 10 === x);
  if (step(1) || step(-1)) return 'sequence';
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d{3})\1$/.test(pin) || /^(\d)\1(\d)\2(\d)\3$/.test(pin) || /^(\d)\1\1(\d)\2\2$/.test(pin)) return 'repeat';
  if (looksLikeDate(pin)) return 'date';
  if (COMMON.has(pin)) return 'common';
  return null;
}
