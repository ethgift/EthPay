import { convert, fiatText, isDisplayCurrency, type DisplayCurrency, type Prices } from '@/core/chain/priceFeeds';
import { formatAmount } from '@/core/tokens/amount';
import { t } from '@/i18n';

/**
 * The most the register pays for one customer's fee without asking the person at the register first (docs/EIP7702.md
 * §8, the owner's decisions of 2026-12-12 and 13). The shop sets it when it turns 「手数料はお店」 on: there is no value
 * to start from. It is kept in the display currency it was set in (円 and so on): in units of 1e-8 of it, as the price
 * feeds give amounts (priceFeeds.convert), or in wei when that currency is ETH.
 */
export type FeeCap = { currency: DisplayCurrency; value: string };

const UNITS = /^[1-9]\d{0,29}$/;

export function readFeeCap(v: unknown): FeeCap | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  if (!isDisplayCurrency(c.currency) || typeof c.value !== 'string' || !UNITS.test(c.value)) return null;
  return { currency: c.currency, value: c.value };
}

/** A fee held against the cap; `unknown` when the price of ETH in the cap's currency is not known (or not fresh). */
export type CapState = 'within' | 'over' | 'unknown';

export function capState(feeWei: bigint, cap: FeeCap, prices: Prices): CapState {
  const limit = BigInt(cap.value);
  // A cap in ETH needs no price: never unknown.
  const v = cap.currency === 'eth' ? feeWei : convert(feeWei, cap.currency, prices);
  if (v === null) return 'unknown';
  return v > limit ? 'over' : 'within';
}

/**
 * Whether the person at the register is asked before a fee of `feeWei` is paid. When it cannot be held against the cap
 * (capState `unknown`) it is taken as over: asked rather than nothing (the owner's small points, 2026-12-13). What is
 * said to the person tells the two apart (audit A4-I50).
 */
export const overCap = (feeWei: bigint, cap: FeeCap, prices: Prices): boolean => capState(feeWei, cap, prices) !== 'within';

/**
 * The gas a first payment is quoted with before any customer has answered (the register's QR, and the note there when
 * the fee is over the cap already): a first payment with its delegation took 110,000 to 121,000 on a copy of mainnet
 * (EIP7702.md §3), with the wallet's 20 % headroom. Each key removed adds about 27,000.
 */
export const FIRST_PAYMENT_GAS = 150_000n;
/** The same once Glamsterdam is on the chain, where a first payment is signed with up to 518,257 (audit A4, C300). */
export const FIRST_PAYMENT_GAS_NEXT = 520_000n;

/** The value of a cap typed as a decimal in its currency (円, ドル, ユーロ: 1e-8 units; ETH: wei), or null. */
export function capFromText(text: string, currency: DisplayCurrency): FeeCap | null {
  const s = text.trim();
  const decimals = currency === 'eth' ? 18 : 8;
  const m = /^(\d{1,12})(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2] && m[2].length > decimals)) return null;
  const value = BigInt(m[1] + (m[2] ?? '').padEnd(decimals, '0'));
  return value > 0n ? { currency, value: value.toString() } : null;
}

/** The cap as the shop typed it: 「50 円」「0.001 ETH」. */
export function capText(cap: FeeCap): string {
  const decimals = cap.currency === 'eth' ? 18 : 8;
  const v = BigInt(cap.value);
  const whole = (v / 10n ** BigInt(decimals)).toString();
  const frac = (v % 10n ** BigInt(decimals)).toString().padStart(decimals, '0').replace(/0+$/, '');
  const amount = frac ? `${whole}.${frac}` : whole;
  if (cap.currency === 'jpy') return t('{amount} 円', { amount });
  if (cap.currency === 'usd') return t('{amount} ドル', { amount });
  if (cap.currency === 'eur') return t('{amount} ユーロ', { amount });
  return t('{amount} ETH', { amount });
}

/** Whether `next` lets the register pay more without asking than `before` did (or another currency): asked with Face ID or the PIN. */
export function capRaised(before: FeeCap | undefined, next: FeeCap): boolean {
  return !before || before.currency !== next.currency || BigInt(next.value) > BigInt(before.value);
}

/**
 * What the person at the register is asked before a customer's payment is sent with a fee of at most `feeWei`, or null
 * when it is within the cap (then it is sent on the scan alone). Unknown prices ask too (overCap), and say that the fee
 * could not be held against the cap, never that it is over it (audit A4-I50).
 */
export function capQuestion(feeWei: bigint, cap: FeeCap, prices: Prices): string | null {
  const state = capState(feeWei, cap, prices);
  if (state === 'within') return null;
  const v = cap.currency === 'eth' ? null : convert(feeWei, cap.currency, prices);
  const said = { cap: capText(cap), fee: v === null || cap.currency === 'eth' ? t('{amount} ETH', { amount: formatAmount(feeWei, 18, 6) }) : fiatText(v, cap.currency) };
  if (state === 'unknown') return t('いまは ETH の値段が分からず、上限（{cap}）とくらべられません。手数料は最大 {fee} です。お店が払って送りますか？', said);
  return t('お客さまの手数料が、上限（{cap}）をこえています。最大 {fee} です。お店が払って送りますか？', said);
}

/**
 * How many of the shop's caps the register pays in 24 hours, without asking, in fees for sends that brought no money
 * (D159, audit A3B-L7). One such fee is within the cap (a higher one is asked for), so this is at least five sends a
 * day that a customer made fail (or that failed for a customer whose balance moved) before the person at the register
 * is asked for each further send. An honest register rarely sees one; a customer who keeps making it pay for nothing
 * costs the shop at most five caps a day before a person has to agree.
 */
export const LOST_DAY_CAPS = 5n;

/** The day's cap on fees lost (LOST_DAY_CAPS of the shop's cap), in the cap's currency. */
export function lostDayCap(cap: FeeCap): FeeCap {
  return { currency: cap.currency, value: (BigInt(cap.value) * LOST_DAY_CAPS).toString() };
}

/**
 * What the person at the register is asked before a send of a fee of at most `feeWei` when the fees lost in the last
 * 24 hours (`lostWei`; null when they could not be read) and this one together would pass the day's cap; null when
 * they would not. This fee counts as if it were lost too: a person agrees before the day's loss can pass the cap.
 * Unknown prices ask (overCap), as an unread record does.
 */
export function lostQuestion(lostWei: bigint | null, feeWei: bigint, cap: FeeCap, prices: Prices): string | null {
  const day = lostDayCap(cap);
  if (lostWei !== null && !overCap(lostWei + feeWei, day, prices)) return null;
  return t('この 24 時間に、お金が届かなかった支払いの手数料が、上限（{cap}）をこえます。お店が払って送りますか？', { cap: capText(day) });
}
