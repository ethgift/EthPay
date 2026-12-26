import { setClockSource } from '@/core/guard/clock';

import { capsFor, clampRatio, currentPrice, guardMarket, medianTip, priceAt, priced, QUOTE_GOOD_MS, quoteOld, ratioAt, ratioText, sliderPosition, stillEnough, withinShown } from '../feeGuard';
import type { FeeQuote } from '../fees';

const GWEI = 10n ** 9n;
const market = { baseFee: 10n * GWEI, tip: 1n * GWEI, tipCap: 2n * GWEI };
const base: FeeQuote = priced({ gas: 100_000n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, maxFee: 0n, likelyFee: 0n, market }, 1);

describe('guardMarket', () => {
  const caps = capsFor('ethereum');

  it('takes the lowest base fee and tips of the views, and holds the tip under twice the median', () => {
    const m = guardMarket(
      [
        { baseFee: 50n * GWEI, tipMedian: 40n * GWEI, tipSuggested: 40n * GWEI },
        { baseFee: 10n * GWEI, tipMedian: 3n * GWEI, tipSuggested: 9n * GWEI },
      ],
      caps,
    );
    expect(m).toEqual({ baseFee: 10n * GWEI, tip: 6n * GWEI, tipCap: 6n * GWEI });
  });

  it('the cap is never under the floor nor over the ceiling', () => {
    expect(guardMarket([{ baseFee: 1n, tipMedian: 1n, tipSuggested: 5n * GWEI }], caps).tipCap).toBe(2n * GWEI);
    expect(guardMarket([{ baseFee: 1n, tipMedian: 900n * GWEI, tipSuggested: 900n * GWEI }], caps)).toMatchObject({ tip: 10n * GWEI, tipCap: 10n * GWEI });
    // No median from anyone: the floor is the cap.
    expect(guardMarket([{ baseFee: 1n, tipMedian: null, tipSuggested: 900n * GWEI }], caps).tip).toBe(2n * GWEI);
    expect(() => guardMarket([], caps)).toThrow();
  });

  it('a network the owner added gets careful numbers; Polygon a floor above its validators’ minimum', () => {
    expect(capsFor('custom:42161')).toEqual({ tipFloor: 2n * GWEI, tipCeiling: 50n * GWEI });
    expect(capsFor('polygon').tipFloor).toBeGreaterThanOrEqual(30n * GWEI);
  });

  it('medianTip leaves out empty blocks unless all are empty', () => {
    expect(medianTip([0n, 0n, 3n, 1n, 2n])).toBe(2n);
    expect(medianTip([0n, 0n])).toBe(0n);
    expect(medianTip([])).toBeNull();
  });
});

describe('priced: the fee at a ratio of the current price', () => {
  it('at 1×: the standard cap (1.2 × base + tip) and the likely cost base + tip', () => {
    expect(base).toMatchObject({ maxFeePerGas: 13n * GWEI, maxPriorityFeePerGas: 1n * GWEI, maxFee: 100_000n * 13n * GWEI, likelyFee: 100_000n * 11n * GWEI });
    expect(currentPrice(base)).toBe(11n * GWEI);
  });

  it('under 1× the cap goes under the price of now (it waits); the likely cost is never above the cap', () => {
    const q = priced(base, 0.5);
    expect(q.maxFeePerGas).toBe(6_500_000_000n);
    expect(q.maxPriorityFeePerGas).toBe(500_000_000n);
    expect(q.likelyFee).toBe(100_000n * 6_500_000_000n);
    expect(priceAt(base, 0.5)).toBe(5_500_000_000n);
  });

  it('over 1× the cap goes up, the tip too but never past its cap, and the likely cost a little', () => {
    const q = priced(base, 2);
    expect(q.maxFeePerGas).toBe(26n * GWEI);
    expect(q.maxPriorityFeePerGas).toBe(2n * GWEI);
    expect(q.likelyFee).toBe(100_000n * 12n * GWEI);
    expect(priced({ ...base, market: { ...market, tipCap: 1n * GWEI } }, 2).maxPriorityFeePerGas).toBe(1n * GWEI);
  });

  it('a tampered ratio is held to 0.5–2×, and pricing again starts from the market, not from an earlier ratio', () => {
    expect(priced(base, 1e9)).toEqual(priced(base, 2));
    expect(priced(base, -3)).toEqual(priced(base, 0.5));
    expect(priced(base, Number.NaN)).toEqual(base);
    expect(priced(priced(base, 2), 1)).toEqual(base);
  });

  it('a quote without a market is left as it is', () => {
    const old: FeeQuote = { gas: 21_000n, maxFeePerGas: 5n, maxPriorityFeePerGas: 1n, maxFee: 105_000n, likelyFee: 84_000n };
    expect(priced(old, 2)).toBe(old);
    expect(currentPrice(old)).toBeNull();
  });
});

describe('withinShown', () => {
  it('up to 1.25× of the shown fee (worst case and likely) and 1.5× of the gas passes; more does not', () => {
    const shown: FeeQuote = { gas: 100n, maxFeePerGas: 10n, maxPriorityFeePerGas: 1n, maxFee: 1000n, likelyFee: 800n };
    expect(withinShown({ ...shown, maxFee: 1250n, likelyFee: 1000n }, shown)).toBe(true);
    expect(withinShown({ ...shown, maxFee: 1251n }, shown)).toBe(false);
    expect(withinShown({ ...shown, likelyFee: 1001n }, shown)).toBe(false);
    expect(withinShown({ ...shown, gas: 150n }, shown)).toBe(true);
    expect(withinShown({ ...shown, gas: 151n }, shown)).toBe(false);
    expect(withinShown({ ...shown, maxFee: 1n, likelyFee: 1n }, shown)).toBe(true);
  });
});

// Audit A4-J194, A4-J195: a fee that is only old.
describe('stillEnough', () => {
  const quote = (baseFee: bigint, gas = 100_000n, tip = market.tip): FeeQuote => priced({ ...base, gas, market: { ...market, baseFee, tip } }, 1);
  const at = (pct: bigint) => quote((market.baseFee * pct) / 100n);

  it('while the cap pays its tip after one more block of the steepest rise', () => {
    expect(stillEnough(base, at(100n), 1)).toBe(true);
    // 1.2 × 10 + 1 = 13 gwei: 12 of base fee, an eighth over 10.66.
    expect(stillEnough(base, at(106n), 1)).toBe(true);
    expect(stillEnough(base, at(107n), 1)).toBe(false);
    // At twice the price it holds until the price is far up.
    expect(stillEnough(priced(base, 2), at(200n), 2)).toBe(true);
    expect(stillEnough(priced(base, 2), at(220n), 2)).toBe(false);
  });

  it('a tip suggested higher now does not end it: its own still pays', () => {
    expect(stillEnough(base, quote(market.baseFee, 100_000n, 2n * GWEI), 1)).toBe(true);
  });

  it('under 1×, chosen to wait for a lower price: as long as it stands to the price as it did', () => {
    const half = priced(base, 0.5);
    expect(stillEnough(half, at(106n), 0.5)).toBe(true);
    expect(stillEnough(half, at(107n), 0.5)).toBe(false);
  });

  it('while its gas is a tenth above the new estimate', () => {
    // Quoted 100,000 (an estimate of 83,333 and a fifth). An estimate of 90,000 is quoted 108,000.
    expect(stillEnough(base, quote(market.baseFee, 108_000n), 1)).toBe(true);
    expect(stillEnough(base, quote(market.baseFee, 110_000n), 1)).toBe(false);
    // A send to an address that got code meanwhile: 21,000 is not enough.
    expect(stillEnough({ ...base, gas: 21_000n }, quote(market.baseFee, 21_000n), 1)).toBe(true);
    expect(stillEnough({ ...base, gas: 21_000n }, quote(market.baseFee, 25_300n), 1)).toBe(false);
  });

  it('without a market to compare with, it is not', () => {
    expect(stillEnough(base, { ...base, market: undefined }, 1)).toBe(false);
  });
});

describe('quoteOld', () => {
  afterEach(() => setClockSource(null));

  it('after a minute on the clock nobody can set, or since another start of the phone; without a time, never', () => {
    setClockSource({ wall: () => 0, mono: () => ({ boot: 'a', ms: 100_000 }) });
    expect(quoteOld({ boot: 'a', ms: 100_000 - QUOTE_GOOD_MS })).toBe(false);
    expect(quoteOld({ boot: 'a', ms: 100_000 - QUOTE_GOOD_MS - 1 })).toBe(true);
    expect(quoteOld({ boot: 'b', ms: 100_000 })).toBe(true);
    expect(quoteOld(null)).toBe(false);
  });
});

describe('ratios', () => {
  it('clampRatio: not a number is 1×; held to 0.5–2×; steps of 0.05 under 1× and 0.1 from 1×', () => {
    expect(clampRatio('2')).toBe(1);
    expect(clampRatio(undefined)).toBe(1);
    expect(clampRatio(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clampRatio(0.1)).toBe(0.5);
    expect(clampRatio(7)).toBe(2);
    expect(clampRatio(0.83)).toBe(0.85);
    expect(clampRatio(0.99)).toBe(1);
    expect(clampRatio(1.26)).toBe(1.3);
    expect(ratioText(1)).toBe('1');
    expect(ratioText(0.8)).toBe('0.8');
  });

  it('the slider is a log scale: 0.5× at the left, 1× in the middle, 2× at the right', () => {
    expect(ratioAt(0)).toBe(0.5);
    expect(ratioAt(0.5)).toBe(1);
    expect(ratioAt(1)).toBe(2);
    expect(sliderPosition(1)).toBeCloseTo(0.5);
    expect(sliderPosition(2)).toBeCloseTo(1);
    expect(ratioAt(sliderPosition(0.8))).toBe(0.8);
    expect(ratioAt(sliderPosition(1.5))).toBe(1.5);
    expect(ratioAt(Number.NaN)).toBe(1);
  });
});
