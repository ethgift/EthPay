import { monotonicNow } from '@/core/guard/clock';
import { msg } from '@/i18n';

import type { FeeQuote, Market } from './fees';
import { isBuiltin, type BuiltinNetworkId, type NetworkId } from './networks';

/**
 * What keeps a fee from being whatever an RPC says (audit M12, docs/security/fixes/clock-send.md §8), and the fee at a
 * ratio of the current price the owner picks on the fee sheet. The asking is src/wallet/feeQuote.ts.
 */

const GWEI = 10n ** 9n;

/**
 * Per network: the tip is held under twice the recent median tip, but that cap is never below `tipFloor` (on a quiet
 * network the median can be near nothing) and never above `tipCeiling` (an absolute ceiling for when every RPC asked
 * says the same big number). A cap only makes a transaction slower; it never costs money.
 */
export type FeeCaps = { tipFloor: bigint; tipCeiling: bigint };

const BUILTIN_CAPS: Record<BuiltinNetworkId, FeeCaps> = {
  ethereum: { tipFloor: 2n * GWEI, tipCeiling: 10n * GWEI },
  // Polygon's validators take nothing under about 25–30 gwei of tip: the floor is above that.
  polygon: { tipFloor: 50n * GWEI, tipCeiling: 5_000n * GWEI },
  base: { tipFloor: GWEI / 100n, tipCeiling: 2n * GWEI },
  sepolia: { tipFloor: 2n * GWEI, tipCeiling: 10n * GWEI },
  local: { tipFloor: 2n * GWEI, tipCeiling: 10n * GWEI },
};
/** A network the owner added: its coin and its usual fees are not known, so plain, careful numbers. */
const CUSTOM_CAPS: FeeCaps = { tipFloor: 2n * GWEI, tipCeiling: 50n * GWEI };

export function capsFor(id: NetworkId): FeeCaps {
  return isBuiltin(id) ? BUILTIN_CAPS[id] : CUSTOM_CAPS;
}

/** What one RPC says of the market: the next block's base fee, the median tip of recent blocks (null when it would not say), and the tip it suggests. */
export type MarketView = { baseFee: bigint; tipMedian: bigint | null; tipSuggested: bigint };

const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

/**
 * The market as the wallet prices it: the lowest base fee and tips any RPC asked gave (too low only delays a
 * transaction), and the tip held under the cap. Throws on no view at all.
 */
export function guardMarket(views: MarketView[], caps: FeeCaps): Market {
  if (!views.length) throw new Error('No fee view.');
  const baseFee = views.map((v) => v.baseFee).reduce(min);
  const medians = views.map((v) => v.tipMedian).filter((x): x is bigint => x !== null);
  const suggested = views.map((v) => v.tipSuggested).reduce(min);
  const fromMedian = medians.length ? medians.reduce(min) * 2n : 0n;
  const tipCap = min(caps.tipCeiling, max(caps.tipFloor, fromMedian));
  return { baseFee: baseFee < 0n ? 0n : baseFee, tip: suggested < 0n ? 0n : min(suggested, tipCap), tipCap };
}

/** The median of a list of tips (empty blocks' zeros left out, unless every block was empty). Null for none. */
export function medianTip(tips: readonly bigint[]): bigint | null {
  if (!tips.length) return null;
  const paid = tips.filter((x) => x > 0n);
  const list = [...(paid.length ? paid : tips)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return list[Math.floor((list.length - 1) / 2)];
}

/** The ratios the owner picks from, to the current gas price (never a fixed gwei). */
export const RATIO_MIN = 0.5;
export const RATIO_MAX = 2;
export const RATIO_PRESETS = [
  { key: 'cheap', label: msg('安価（遅い）'), ratio: 0.8 },
  { key: 'standard', label: msg('標準'), ratio: 1 },
  { key: 'fast', label: msg('高価（速い）'), ratio: 1.5 },
] as const;

/**
 * A ratio as the wallet uses it: anything that is not a finite number is 1×; others are held to 0.5–2×, in steps of
 * 0.05 under 1× and 0.1 from 1× (about the same step for the eye on the slider's log scale).
 */
export function clampRatio(x: unknown): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) return 1;
  const held = Math.min(RATIO_MAX, Math.max(RATIO_MIN, x));
  const step = held < 1 ? 0.05 : 0.1;
  return Math.round(Math.round(held / step) * step * 100) / 100;
}

/** Where a ratio sits on the slider (0 to 1, log scale: 0.5× at the left, 1× in the middle, 2× at the right). */
export function sliderPosition(ratio: number): number {
  return Math.log(clampRatio(ratio) / RATIO_MIN) / Math.log(RATIO_MAX / RATIO_MIN);
}

/** The ratio at a place on the slider (see sliderPosition). */
export function ratioAt(position: number): number {
  const p = Math.min(1, Math.max(0, Number.isFinite(position) ? position : 0.5));
  return clampRatio(RATIO_MIN * (RATIO_MAX / RATIO_MIN) ** p);
}

/** How a ratio is written: "0.8", "1", "1.5". */
export function ratioText(ratio: number): string {
  return String(clampRatio(ratio));
}

/** The headroom on the base fee in the standard fee (as viem's estimateFeesPerGas has it): 1.2×. */
const HEAD_NUM = 12n;
const HEAD_DEN = 10n;

const permille = (ratio: number) => BigInt(Math.round(clampRatio(ratio) * 1000));

/** A price per gas at `ratio` of it. */
export const atRatio = (price: bigint, ratio: number): bigint => (price * permille(ratio)) / 1000n;

/** The current gas price (base fee and tip), the one the meter shows and the ratios are of. Null without a market. */
export function currentPrice(q: FeeQuote): bigint | null {
  return q.market ? q.market.baseFee + q.market.tip : null;
}

/** The gas price at `ratio` of the current one, for 「ガス価格 X gwei」. */
export function priceAt(q: FeeQuote, ratio: number): bigint | null {
  const p = currentPrice(q);
  return p === null ? null : (p * permille(ratio)) / 1000n;
}

/**
 * The fee at `ratio` of the current price, from the guarded market and gas of `q` (never from what a ratio made
 * before). The cap per gas is the standard one (1.2 × base fee + tip) times the ratio: under 1× it may wait until the
 * price comes down to it (near 1× the 1.2 still covers the price now, and it goes in at once: so 「待つことがあります」, the
 * owner's decision D12 of 2026-12-24, audit A4-I78), over 1× it still goes in when the price goes up. The tip goes with
 * the ratio but stays under the network's cap. `likelyFee` is what it will likely cost: the price now with that tip,
 * never above the cap. A quote without a market (an old one) is returned as it is.
 */
export function priced(q: FeeQuote, ratio: number): FeeQuote {
  if (!q.market) return q;
  const { baseFee, tip: tip1, tipCap } = q.market;
  const r = permille(ratio);
  const tip = min((tip1 * r) / 1000n, tipCap);
  const maxFeePerGas = max(tip, (((baseFee * HEAD_NUM) / HEAD_DEN + tip1) * r) / 1000n);
  const likely = min(maxFeePerGas, baseFee + tip);
  return { gas: q.gas, maxFeePerGas, maxPriorityFeePerGas: tip, maxFee: q.gas * maxFeePerGas, likelyFee: q.gas * likely, market: q.market };
}

/** How far a site transaction's fee, worked out again, may be from what the owner saw before it is signed without asking again. */
export const SHOWN_SLACK = { feePct: 125n, gasPct: 150n };

/**
 * The fee now (at the same ratio) is still what the owner was shown: the worst case and the likely cost at most 1.25×
 * of what was shown, and the gas at most 1.5×. Otherwise the owner is asked again, with the new fee.
 */
export function withinShown(now: FeeQuote, shown: FeeQuote): boolean {
  return (
    now.maxFee * 100n <= shown.maxFee * SHOWN_SLACK.feePct &&
    now.likelyFee * 100n <= shown.likelyFee * SHOWN_SLACK.feePct &&
    now.gas * 100n <= shown.gas * SHOWN_SLACK.gasPct
  );
}

/**
 * How long a fee that was worked out holds. A sheet or a screen can be open for minutes, and the network's price, which
 * moves by up to an eighth with every block, is then past the most the transaction may pay: it would be turned away, or
 * lie there unsent (audits A4-J175, A4-J195).
 */
export const QUOTE_GOOD_MS = 60_000;

/** When a fee was worked out, on the clock nobody can set (monotonicNow). */
export type QuotedAt = ReturnType<typeof monotonicNow>;

/** Whether a fee worked out at `at` is older than `good` (QUOTE_GOOD_MS). Without a time: just now. */
export function quoteOld(at: QuotedAt | null | undefined, good = QUOTE_GOOD_MS): boolean {
  if (!at) return false;
  const now = monotonicNow();
  return now.boot !== at.boot || now.ms - at.ms > good;
}

/**
 * Whether a fee that is only old can still be signed as it was shown (audit A4-J194), so that a send of the whole
 * balance goes with the fee kept back for it, and nobody is asked for nothing. `shown`: the fee at `ratio`; `now`: a
 * new quote at 1×. Its gas is still a tenth above the new estimate, where that has the headroom of a fifth (or as much
 * as is quoted now, where there is none), and its cap still pays its tip after one more block at the most the base fee
 * can rise (an eighth). Under 1× the owner chose to wait for the price to come down: the same is asked of that share
 * of the base fee.
 */
export function stillEnough(shown: FeeQuote, now: FeeQuote, ratio: number): boolean {
  if (!now.market || shown.gas * 12n < now.gas * 11n) return false;
  return shown.maxFeePerGas >= atRatio((now.market.baseFee * 9n) / 8n, Math.min(1, clampRatio(ratio))) + shown.maxPriorityFeePerGas;
}

/**
 * The most gas an ERC-20 `transfer` is signed with (audit M12: a bad token's code cannot make the fee hundreds of times
 * larger). A token that needs more is not sent at all (TokenGasTooHigh, audit A4-M10), never sent with too little.
 *
 * It was 120,000, and an estimate above it was cut down to it without a word: such a send could only fail in its
 * block, fee paid. After Glamsterdam (EIP-8037: Sepolia since 2026-10-06, mainnet planned for 2027-01-26) that would
 * have been every first payment of JPYC to someone who holds none. Measured on 2026-12-23 under EIP-8037, to a new
 * holder: JPYC 155,087, COINU 142,382, USDC 154,216, USDT 153,581, Aave's deposit tokens about 216,000, SKL about
 * 220,000: 500,000 is enough for them with the headroom (1.2×). UMA (486,500) gets what it needs and hardly any
 * headroom; BAND (502,304) and AMP (520,788) are refused then for a new holder, as the audit settled it, so that a bad
 * token's fee stays small.
 */
export const TRANSFER_GAS_CEILING = 500_000n;

/**
 * An ERC-20 `transfer` that needs more gas than TRANSFER_GAS_CEILING, even by the lower of the two estimates (audit
 * A4-M10): it is not sent, as a plain send to a recipient over its ceiling is not (RecipientGasTooHigh, D168).
 * guardedQuote throws it, so there is no quote to sign it with; the send screen, a site's request and the register's
 * coupon say why (「このトークンは送る時に多くの手数料を使うため、送れません。」).
 */
export class TokenGasTooHigh extends Error {
  constructor(
    readonly estimate: bigint,
    readonly ceiling: bigint = TRANSFER_GAS_CEILING,
  ) {
    super('The token uses more gas for a transfer than the wallet allows.');
  }
}
