/**
 * Amounts are kept as bigint in the token's smallest unit everywhere; these
 * helpers convert to and from what people type and read. No floating point.
 *
 * Amounts are written with "." for decimals in every language; the mark between groups of three digits is the
 * language's (src/i18n groupMark: "," or, where "," is the decimal mark, "’").
 */
import { groupMark, language } from '@/i18n';

/**
 * Thousands grouping: "1234567" → "1,234,567". Each run of digits is walked from the right, cut into threes and
 * joined with ",", in time that grows with the length. For any text it gives what replacing /\B(?=(\d{3})+(?!\d))/g
 * with "," gave before; that pattern took time in the square of the digit count (80,000 digits, about 4 s in V8), and
 * a balance once came from an RPC with no limit on its length (audit A2-L18). Balances, fees and gas prices from an
 * RPC are now refused past a uint256 (readCoinBalance, chainFee): 78 digits at most for each, and a fee worked out
 * from them (gas × price) about twice that.
 */
export function groupThousands(text: string): string {
  const mark = groupMark();
  return text.replace(/\d+/g, (run: string, at: number) => {
    const threes: string[] = [];
    for (let end = run.length; end > 0; end -= 3) threes.push(run.slice(Math.max(0, end - 3), end));
    const grouped = threes.reverse().join(mark);
    // As the pattern's \B did: a run right after an ASCII letter (A–Z, a–z) or "_" gets a "," before it too, when
    // its length is a multiple of three ("a123" → "a,123"). Amounts have no letters; this keeps any text as it came
    // out before.
    return run.length % 3 === 0 && /[A-Za-z_]/.test(text.charAt(at - 1)) ? `${mark}${grouped}` : grouped;
  });
}

/**
 * "1,234.5" → 1234500000000000000000n (decimals 18). Returns null for
 * anything that is not a plain non-negative number, or has more decimals
 * than the token allows.
 */
export function parseAmount(input: string, decimals: number): bigint | null {
  const s = input.replace(/[,\s]/g, '').replace(/^\./, '0.');
  if (!/^\d+(\.\d*)?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
}

/**
 * What was typed into a text field (a phone keyboard, a paste) → amount, as parseAmount. In a language that writes
 * "," for decimals (Deutsch, Français, Italiano: the phone's decimal key may give ","), a "," is the decimal mark and
 * text with both "," and "." is refused, so "1,5" is never read as 15; elsewhere "," groups thousands. Spaces, "’"
 * and "'" between digits are taken as grouping.
 */
export function parseTypedAmount(input: string, decimals: number): bigint | null {
  const s = input.trim().replace(/(?<=\d)[\s\u00a0\u202f’'](?=\d)/g, '');
  const lang = language();
  if (lang === 'de' || lang === 'fr' || lang === 'it') {
    if (s.includes(',') && s.includes('.')) return null;
    if ((s.match(/,/g) ?? []).length > 1) return null;
    return parseAmount(s.replace(',', '.'), decimals);
  }
  return parseAmount(s, decimals);
}

/**
 * What was typed into the approval-limit field (D164, audit A3-L11): read the same in every language. The phone's
 * decimal key gives "," where the phone's region writes decimals so, whatever language the app is in, so the app's
 * language cannot say what a "," means: "." is the only decimal mark, and a "," is taken only where it can be nothing
 * but a thousands mark. Text with both "," and ".", or with a "," not followed by exactly three digits ("0,5", "1,25",
 * "1,0000"), is refused: null, and the field shows red. So too a "," after a first group that is not 1 to 3 digits
 * without a leading 0 ("0,125", "1234,567", ",500"): grouping never makes those, and read as thousands they would be
 * a thousand times the decimal amount meant. "1,000" and "12,345,678" are grouped thousands, as before. Spaces, "’"
 * and "'" between digits are taken as grouping, as in parseTypedAmount.
 */
export function parseCapAmount(input: string, decimals: number): bigint | null {
  const s = input.trim().replace(/(?<=\d)[\s\u00a0\u202f’'](?=\d)/g, '');
  if (s.includes(',') && !/^[1-9]\d{0,2}(?:,\d{3})+$/.test(s)) return null;
  return parseAmount(s, decimals);
}

/** Exact decimal string, no grouping: 1500000000000000000n → "1.5". */
export function toDecimalString(raw: bigint, decimals: number): string {
  const neg = raw < 0n;
  const v = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = (v / base).toString();
  const frac = decimals ? (v % base).toString().padStart(decimals, '0').replace(/0+$/, '') : '';
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

/**
 * For display: thousands grouped, at most `maxFraction` decimals (cut, not
 * rounded, so a balance is never shown larger than it is). Tiny non-zero
 * amounts show as "< 0.0001".
 */
export function formatAmount(raw: bigint, decimals: number, maxFraction = 4): string {
  const exact = toDecimalString(raw < 0n ? -raw : raw, decimals);
  const [whole, frac = ''] = exact.split('.');
  const cut = frac.slice(0, maxFraction).replace(/0+$/, '');
  if (raw !== 0n && whole === '0' && !cut) return `< 0.${'0'.repeat(Math.max(0, maxFraction - 1))}1`;
  return `${raw < 0n ? '-' : ''}${groupThousands(whole)}${cut ? `.${cut}` : ''}`;
}

/** Groups the whole part of what is being typed, keeping a trailing "." or zeros. */
export function formatTyped(input: string): string {
  const [whole, frac] = input.split('.');
  const grouped = groupThousands(whole || '0');
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

/**
 * Slider step (docs/SCREENS.md 2-3 ②): the largest power of ten that is not
 * more than a thousandth of the holding, but never below the token's
 * smallest unit. 95 ETH → 0.01, 8,400 JPYC → 1, 12,500 COINU → 10.
 */
export function sliderStep(holding: bigint, decimals: number): bigint {
  const limit = holding / 1000n;
  if (limit <= 0n) return 1n;
  let step = 1n;
  while (step * 10n <= limit) step *= 10n;
  return step;
}

/** Slider position (0–1) → amount, snapped to the step; the right end is the exact maximum. */
export function amountAt(fraction: number, max: bigint, step: bigint): bigint {
  if (fraction >= 1) return max;
  if (fraction <= 0 || max <= 0n) return 0n;
  const scaled = (max * BigInt(Math.round(fraction * 1_000_000))) / 1_000_000n;
  return (scaled / step) * step;
}

/** Amount → slider position (0–1). */
export function fractionOf(amount: bigint, max: bigint): number {
  if (max <= 0n || amount <= 0n) return 0;
  if (amount >= max) return 1;
  return Number((amount * 1_000_000n) / max) / 1_000_000;
}
