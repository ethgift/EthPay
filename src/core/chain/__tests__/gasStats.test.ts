import { bandOf, coverage, DAY, gweiText, HOUR, levelOf, percentileRank, priceKind, quantile, series, weekHeat, type GasSample } from '../gasStats';

const NOW = 1_796_979_323;
const GWEI = 1e9;
/** One sample an hour for `hours` hours back from NOW, its price given by `price(i)` (i = hours back). */
const hourly = (hours: number, price: (i: number) => number, tip: number | null = 0): GasSample[] =>
  Array.from({ length: hours }, (_, i) => ({ t: NOW - i * HOUR - 60, n: 1000 - i, base: price(i), tip }));

describe('percentiles', () => {
  it('percentileRank: under all is 0, over all is 1, ties count half', () => {
    expect(percentileRank([1, 2, 3, 4], 0)).toBe(0);
    expect(percentileRank([1, 2, 3, 4], 9)).toBe(1);
    expect(percentileRank([1, 2, 3, 4], 3)).toBe(0.625);
    expect(percentileRank([], 3)).toBe(0.5);
  });

  it('quantile: linear between neighbours', () => {
    expect(quantile([0, 10], 0.25)).toBe(2.5);
    expect(quantile([1, 2, 3, 4, 5], 0.8)).toBeCloseTo(4.2);
    expect(quantile([], 0.5)).toBe(0);
  });

  it('bandOf: five bands of 20%', () => {
    expect([0, 0.19, 0.2, 0.5, 0.79, 0.8, 1].map(bandOf)).toEqual([0, 0, 1, 2, 3, 4, 4]);
  });
});

describe('levelOf', () => {
  it('needs 30 days of samples: none while too few hours are held', () => {
    expect(levelOf(hourly(24 * 7, (i) => i), 5, NOW)).toBeNull();
    expect(coverage(hourly(24 * 7, (i) => i), NOW)).toEqual({ fraction: 7 / 30, ready: false });
    expect(coverage(hourly(720, (i) => i), NOW).ready).toBe(true);
    // 90% of the hours, but not reaching back far enough: not ready.
    expect(coverage(hourly(690, (i) => i), NOW).ready).toBe(false);
  });

  it('a price higher than 97% of the hours: the busiest band, 上から 3%', () => {
    const samples = hourly(720, (i) => (i + 1) * GWEI);
    const level = levelOf(samples, 700 * GWEI, NOW)!;
    expect(level.band).toBe(4);
    expect(level.fromTop).toBe(3);
    expect(level.cuts[0]).toBeCloseTo(144.8 * GWEI);
    const quiet = levelOf(samples, 10 * GWEI, NOW)!;
    expect(quiet.band).toBe(0);
    expect(quiet.fromBottom).toBe(1);
    // Over every hour: still at least "1%".
    expect(levelOf(samples, 10_000 * GWEI, NOW)!.fromTop).toBe(1);
  });

  it('compares base fee + tip when every sample has a tip, else the base fee alone', () => {
    expect(priceKind(hourly(3, () => 1, 5))).toBe('full');
    expect(priceKind([...hourly(3, () => 1, 5), { t: NOW - 10 * HOUR, n: 1, base: 1, tip: null }])).toBe('base');
    expect(series(hourly(2, () => 10, 5), NOW).map((x) => x.p)).toEqual([15, 15]);
  });
});

describe('weekHeat', () => {
  const utc = (t: number) => {
    const d = new Date(t * 1000);
    return { day: d.getUTCDay(), hour: d.getUTCHours() };
  };

  it('averages each weekday × hour over the last four weeks (not by date)', () => {
    // 2026-12-07 is a Monday; 09:30 UTC that day and the Monday before.
    const monday = Date.UTC(2026, 11, 7, 9, 30) / 1000;
    const samples: GasSample[] = [
      { t: monday, n: 2, base: 10, tip: 0 },
      { t: monday - 7 * DAY, n: 1, base: 30, tip: 0 },
      // Five weeks back: outside the four weeks.
      { t: monday - 35 * DAY, n: 0, base: 1000, tip: 0 },
    ];
    const heat = weekHeat(samples, NOW, utc);
    expect(heat).toHaveLength(7);
    expect(heat[1][9]).toBe(20);
    expect(heat[1][10]).toBeNull();
    expect(heat.flat().filter((x) => x !== null)).toHaveLength(1);
  });
});

describe('gweiText', () => {
  it('two or three significant figures', () => {
    expect(gweiText(12.34 * GWEI)).toBe('12.3');
    expect(gweiText(123.4 * GWEI)).toBe('123');
    expect(gweiText(0.42 * GWEI)).toBe('0.42');
    expect(gweiText(0.00512 * GWEI)).toBe('0.0051');
    expect(gweiText(1 * GWEI)).toBe('1');
    expect(gweiText(0)).toBe('0');
  });
});
