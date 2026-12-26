/**
 * The gas price of the last 30 days, as hourly looks at the chain (src/wallet/gasHistory.ts reads and keeps them):
 * where the price of now sits among them, and the weekday × hour pattern. Pure; prices are in wei per gas.
 */

export const HOUR = 3600;
export const DAY = 24 * HOUR;
/** How far back the meter looks. */
export const WINDOW_DAYS = 30;
/** How far back the weekday × hour pattern looks (whole weeks, so each weekday counts as often). */
export const HEAT_DAYS = 28;

/**
 * One hourly look: the block's own time (unix seconds) and number, its base fee, and the median tip paid in it
 * (null when the RPC would not say).
 */
export type GasSample = { t: number; n: number; base: number; tip: number | null };

/** What the samples are compared in: base fee + median tip when every sample has its tip, else the base fee alone. */
export type PriceKind = 'full' | 'base';

export function priceKind(samples: readonly GasSample[]): PriceKind {
  return samples.every((s) => s.tip !== null) ? 'full' : 'base';
}

export function priceOf(s: GasSample, kind: PriceKind): number {
  return kind === 'full' ? s.base + (s.tip ?? 0) : s.base;
}

/** The samples of the last `days` days before `now`, oldest first. */
export function inWindow(samples: readonly GasSample[], now: number, days = WINDOW_DAYS): GasSample[] {
  const from = now - days * DAY;
  return samples.filter((s) => s.t > from && s.t <= now + HOUR).sort((a, b) => a.t - b.t);
}

/** The hour a time falls in (its number since 1970). */
export const slotOf = (t: number) => Math.floor(t / HOUR);

/**
 * How much of the 30 days the samples cover. Ready (the meter may speak of "30 days") when at least 90% of the hours
 * have a sample and the oldest is within a day of 30 days ago.
 */
export function coverage(samples: readonly GasSample[], now: number): { fraction: number; ready: boolean } {
  const list = inWindow(samples, now);
  const hours = new Set(list.map((s) => slotOf(s.t))).size;
  const fraction = Math.min(1, hours / (WINDOW_DAYS * 24));
  const oldest = list.length ? list[0].t : now;
  return { fraction, ready: fraction >= 0.9 && oldest <= now - (WINDOW_DAYS - 1) * DAY };
}

/** The fraction of `values` under `x`, ties counted half: 0 under all of them, 1 over all of them. */
export function percentileRank(values: readonly number[], x: number): number {
  if (!values.length) return 0.5;
  let below = 0;
  let same = 0;
  for (const v of values) {
    if (v < x) below += 1;
    else if (v === x) same += 1;
  }
  return (below + same / 2) / values.length;
}

/** The value at fraction `q` of the sorted list (linear between neighbours). */
export function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return 0;
  const at = Math.min(1, Math.max(0, q)) * (sorted.length - 1);
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** The five bands of the meter, each a fifth of the 30 days' hours: 0 the quietest fifth, 4 the busiest. */
export type Band = 0 | 1 | 2 | 3 | 4;

export function bandOf(rank: number): Band {
  return Math.min(4, Math.max(0, Math.floor(rank * 5))) as Band;
}

export type Level = {
  /** Where the price of now sits, 0 to 1 (percentileRank). */
  rank: number;
  band: Band;
  /** "上から N%": the share of hours that were as busy or busier, at least 1. */
  fromTop: number;
  /** "下から N%": the share of hours that were as quiet or quieter, at least 1. */
  fromBottom: number;
  /** The four cuts between the bands (20%, 40%, 60%, 80%), in wei. */
  cuts: [number, number, number, number];
};

/** Where `price` sits among the 30 days' samples. Null while they are not ready (coverage). */
export function levelOf(samples: readonly GasSample[], price: number, now: number): Level | null {
  if (!coverage(samples, now).ready) return null;
  const list = inWindow(samples, now);
  const kind = priceKind(list);
  const values = list.map((s) => priceOf(s, kind)).sort((a, b) => a - b);
  const rank = percentileRank(values, price);
  return {
    rank,
    band: bandOf(rank),
    fromTop: Math.max(1, Math.round((1 - rank) * 100)),
    fromBottom: Math.max(1, Math.round(rank * 100)),
    cuts: [quantile(values, 0.2), quantile(values, 0.4), quantile(values, 0.6), quantile(values, 0.8)],
  };
}

/** Weekday and hour of a time, on the phone's own clock and time zone. 0 is Sunday. */
export function localSlot(t: number): { day: number; hour: number } {
  const d = new Date(t * 1000);
  return { day: d.getDay(), hour: d.getHours() };
}

/**
 * The average price for each weekday and hour over the last four weeks: `[day][hour]`, day 0 Sunday; null where
 * there is no sample. Not by date: each cell is the mean of up to four hours (one per week).
 */
export function weekHeat(samples: readonly GasSample[], now: number, local: (t: number) => { day: number; hour: number } = localSlot): (number | null)[][] {
  const list = inWindow(samples, now, HEAT_DAYS);
  const kind = priceKind(list);
  const sum = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const count = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const s of list) {
    const { day, hour } = local(s.t);
    sum[day][hour] += priceOf(s, kind);
    count[day][hour] += 1;
  }
  return sum.map((row, d) => row.map((v, h) => (count[d][h] ? v / count[d][h] : null)));
}

/** The 30 days as [time, price] points for the chart, oldest first. */
export function series(samples: readonly GasSample[], now: number): { t: number; p: number }[] {
  const list = inWindow(samples, now);
  const kind = priceKind(list);
  return list.map((s) => ({ t: s.t, p: priceOf(s, kind) }));
}

/** How a price in wei is written in gwei: two or three significant figures ("12", "0.42", "0.0051"). */
export function gweiText(wei: number): string {
  const g = wei / 1e9;
  if (!Number.isFinite(g) || g <= 0) return '0';
  if (g >= 100) return String(Math.round(g));
  if (g >= 10) return g.toFixed(1).replace(/\.0$/, '');
  const digits = Math.min(6, Math.max(2, 1 - Math.floor(Math.log10(g))));
  return g.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '');
}
