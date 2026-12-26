import { parseAbi, type Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';

/**
 * A price chart's data, read from Chainlink price feeds on Ethereum mainnet through the app's own RPC: no outside
 * price service (the privacy policy says the app talks to RPCs only). For showing only: nothing here signs, sends or
 * trades. Every read is bounded and nothing is thrown to the caller; a chart that cannot be read is a `failed` result.
 */

const HOUR = 3600;
const DAY = 24 * HOUR;
const E8 = 10n ** 8n;

/** 8-decimal bounds from a price in whole dollars (or a fraction of one). */
const usd = (dollars: number): bigint => BigInt(Math.round(dollars * 1e8));

export type ChartFeed = {
  /** What the chart is of, as shown on its title (in US dollars). */
  label: string;
  /** The feed's proxy on Ethereum mainnet. */
  address: Address;
  /** What description() answers; held to it in tests, as it was read on chain. */
  description: string;
  /**
   * The newest answer older than this (seconds) and the chart is marked stale. Feeds with a one-hour heartbeat get
   * 3 hours; those that update once a day get 2 days; the currencies and gold update on market days only and pause
   * over the weekend, hence 4 days (as in core/chain/priceFeeds.ts).
   */
  maxAge: number;
  /** Answers (8 decimals) outside these are dropped: generous, refusing only what no real market would give. */
  min: bigint;
  max: bigint;
};

/**
 * The feeds a chart may be drawn from: fixed and owned by the app. The AI later names only a key from this list,
 * never an address, so it cannot point the app at a contract of its choosing.
 *
 * Checked on chain on 2026-12-16 from a Mac, with read-only eth_calls (viem readContract) to two public Ethereum
 * mainnet RPCs (ethereum-rpc.publicnode.com and eth.drpc.org), both giving the same answers: each address is
 * checksummed, description() answers as below, decimals() = 8, latestRoundData() is positive, fresh within its
 * heartbeat and answered in its own round, and getRoundData(latest roundId - 1) answers too. ETH, EUR and JPY are
 * the same proxies as core/chain/priceFeeds.ts FEEDS (held to that in tests).
 */
export const CHART_FEEDS = {
  ethUsd: { label: 'ETH', address: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', description: 'ETH / USD', maxAge: 3 * HOUR, min: usd(10), max: usd(1_000_000) },
  btcUsd: { label: 'BTC', address: '0xF4030086522a5bEEa4988F8cA5B36dbC97BeE88c', description: 'BTC / USD', maxAge: 3 * HOUR, min: usd(100), max: usd(100_000_000) },
  linkUsd: { label: 'LINK', address: '0x2c1d072e956AFFC0D435Cb7AC38EF18d24d9127c', description: 'LINK / USD', maxAge: 3 * HOUR, min: usd(0.01), max: usd(100_000) },
  usdcUsd: { label: 'USDC', address: '0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6', description: 'USDC / USD', maxAge: 2 * DAY, min: usd(0.01), max: usd(10) },
  usdtUsd: { label: 'USDT', address: '0x3E7d1eAB13ad0104d2750B8863b489D65364e32D', description: 'USDT / USD', maxAge: 2 * DAY, min: usd(0.01), max: usd(10) },
  daiUsd: { label: 'DAI', address: '0xAed0c38402a5d19df6E4c03F4E2DceD6e29c1ee9', description: 'DAI / USD', maxAge: 3 * HOUR, min: usd(0.01), max: usd(10) },
  eurUsd: { label: 'EUR', address: '0xb49f677943BC038e9857d61E7d053CaA2C1734C1', description: 'EUR / USD', maxAge: 4 * DAY, min: usd(0.3), max: usd(3) },
  jpyUsd: { label: 'JPY', address: '0xBcE206caE7f0ec07b545EddE332A47C2F75bbeb3', description: 'JPY / USD', maxAge: 4 * DAY, min: usd(0.002), max: usd(0.05) },
  stethUsd: { label: 'stETH', address: '0xCfE54B5cD566aB89272946F602D76Ea879CAb4a8', description: 'STETH / USD', maxAge: 3 * HOUR, min: usd(10), max: usd(1_000_000) },
  aaveUsd: { label: 'AAVE', address: '0x547a514d5e3769680Ce22B2361c10Ea13619e8a9', description: 'AAVE / USD', maxAge: 3 * HOUR, min: usd(0.1), max: usd(1_000_000) },
  uniUsd: { label: 'UNI', address: '0x553303d460EE0afB37EdFf9bE42922D8FF63220e', description: 'UNI / USD', maxAge: 3 * HOUR, min: usd(0.01), max: usd(100_000) },
  solUsd: { label: 'SOL', address: '0x4ffC43a60e009B551865A93d232E33Fce9f01507', description: 'SOL / USD', maxAge: 2 * DAY, min: usd(0.1), max: usd(1_000_000) },
  xauUsd: { label: 'XAU', address: '0x214eD9Da11D2fbe465a6fc601a91E62EbEc1a0D6', description: 'XAU / USD', maxAge: 4 * DAY, min: usd(100), max: usd(1_000_000) },
} as const satisfies Record<string, ChartFeed>;

export type ChartFeedId = keyof typeof CHART_FEEDS;

export const isChartFeedId = (v: unknown): v is ChartFeedId => typeof v === 'string' && Object.prototype.hasOwnProperty.call(CHART_FEEDS, v);

export type ChartRange = '1d' | '7d' | '30d' | '90d';

export const CHART_RANGES: Record<ChartRange, number> = { '1d': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY };

/** One price: `at` in unix seconds, `price` with 8 decimals. */
export type PricePoint = { at: number; price: bigint };

/** One bucket of a candle chart, in currency units (floats are fine for drawing). `start` in unix seconds. */
export type Candle = { start: number; open: number; high: number; low: number; close: number };

/** A round as getRoundData / latestRoundData answer it (startedAt is not used). */
export type Round = { roundId: bigint; answer: bigint; updatedAt: bigint; answeredInRound: bigint };

/**
 * How the history is read, apart from viem so that tests can fake it. `latest` is one request; `rounds` answers each
 * id in order (null for one that failed) in ceil(ids / ROUNDS_PER_CALL) requests. Either may throw or answer null:
 * readHistory takes that as nothing read.
 */
export type FeedReader = {
  latest(address: Address): Promise<Round | null>;
  rounds(address: Address, ids: bigint[]): Promise<(Round | null)[]>;
};

/** Calls in one multicall: well under what public RPCs take in one eth_call (about 12 KB asked, 20 KB answered). */
export const ROUNDS_PER_CALL = 120;

/** Multicall3, at the same address on every chain; on Ethereum mainnet since block 14,353,601. */
const MULTICALL3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

const roundAbi = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function getRoundData(uint80 roundId) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

/** A round from what the contract answered, or null when it is not five numbers. */
function roundOf(r: unknown): Round | null {
  if (!Array.isArray(r) || r.length !== 5) return null;
  const [roundId, answer, , updatedAt, answeredInRound] = r as unknown[];
  if (typeof roundId !== 'bigint' || typeof answer !== 'bigint' || typeof updatedAt !== 'bigint' || typeof answeredInRound !== 'bigint') return null;
  return { roundId, answer, updatedAt, answeredInRound };
}

/**
 * A FeedReader over `client` (Ethereum mainnet): rounds through Multicall3 with each call allowed to fail, so that
 * one round a feed does not have does not lose the rest. The chunks are asked one after another, not side by side,
 * so that a public RPC is not flooded.
 */
export function feedReaderOf(client: ChainClient): FeedReader {
  return {
    latest: (address) =>
      client
        .readContract({ address, abi: roundAbi, functionName: 'latestRoundData' })
        .then(roundOf)
        .catch(() => null),
    async rounds(address, ids) {
      const out: (Round | null)[] = [];
      for (let i = 0; i < ids.length; i += ROUNDS_PER_CALL) {
        const chunk = ids.slice(i, i + ROUNDS_PER_CALL);
        const answers = await client
          .multicall({
            contracts: chunk.map((id) => ({ address, abi: roundAbi, functionName: 'getRoundData' as const, args: [id] as const })),
            allowFailure: true,
            multicallAddress: MULTICALL3,
            // One eth_call per chunk: viem would otherwise split it again by size.
            batchSize: 0,
          })
          .catch(() => null);
        chunk.forEach((_, j) => {
          const a = answers?.[j];
          out.push(a && a.status === 'success' ? roundOf(a.result) : null);
        });
      }
      return out;
    },
  };
}

/** Rounds sampled across the window at most: enough for a smooth line on a phone, few enough for two multicalls. */
export const MAX_SAMPLES = 240;
/** Rounds asked when narrowing down where the window starts. */
const REFINE_PROBES = 32;
/** A round more than this ahead of `now` (seconds) is not believed. */
const FUTURE_SLACK = 60;

const PHASE_SHIFT = 64n;
const AGG_MASK = (1n << PHASE_SHIFT) - 1n;

export type History =
  | {
      ok: true;
      feed: ChartFeedId;
      range: ChartRange;
      /** Valid rounds inside the window, oldest first, one per time. */
      points: PricePoint[];
      /**
       * The last valid round at or before the window's start: the price that held when the window opened (a feed
       * writes only when the price moves or its heartbeat comes round). Null when none was read.
       */
      opening: PricePoint | null;
      /**
       * The window reaches back before the feed's current phase (or before the oldest round that could be read):
       * the chart starts later than asked. Earlier phases are never read, as their aggregators may have been retired.
       */
      partial: boolean;
      /** The newest valid answer is older than the feed's maxAge (or there is none): the chart is shown as old. */
      stale: boolean;
      /**
       * The window holds more rounds than MAX_SAMPLES: only some were read, spread evenly, so a short spike between two
       * of them is not drawn (audit A4-WD-10). The chart says so.
       */
      sampled: boolean;
      /** Requests made (eth_calls), for tests and logs. */
      requests: number;
    }
  | { ok: false; feed: ChartFeedId | null; range: ChartRange | null; reason: 'unknown-feed' | 'unreadable' };

/** Whether `r` may be drawn: a positive answer inside the feed's bounds, given in its own round, not from the future. */
function valid(feed: ChartFeed, r: Round | null, now: number): r is Round {
  if (!r) return false;
  if (r.answeredInRound < r.roundId) return false;
  if (r.answer <= 0n || r.answer < feed.min || r.answer > feed.max) return false;
  const at = Number(r.updatedAt);
  return Number.isFinite(at) && at > 0 && at <= now + FUTURE_SLACK;
}

/** When `r` was written, or null when that cannot be told (no round, no time, or one from the future). */
function timeOf(r: Round | null, now: number): number | null {
  if (!r) return null;
  const at = Number(r.updatedAt);
  return Number.isFinite(at) && at > 0 && at <= now + FUTURE_SLACK ? at : null;
}

/** Up to `n` ids spread evenly from `lo` to `hi` (both kept), without repeats. */
function spread(lo: bigint, hi: bigint, n: number): bigint[] {
  if (hi < lo) return [];
  const count = hi - lo + 1n;
  if (count <= BigInt(n)) return Array.from({ length: Number(count) }, (_, i) => lo + BigInt(i));
  const out: bigint[] = [];
  const steps = BigInt(n - 1);
  for (let i = 0n; i <= steps; i++) {
    const id = lo + ((hi - lo) * i) / steps;
    if (out[out.length - 1] !== id) out.push(id);
  }
  return out;
}

/**
 * The history of `feedId` over `range` up to `now` (unix seconds; the caller passes the later of the phone's clock and
 * the latest block's time, as prices.ts does). At most 5 requests, whatever the feed answers:
 * 1. latestRoundData: the newest round, and with it the phase. Chainlink round ids are (phaseId << 64) | the
 *    aggregator's own round; only the current phase is read, never an earlier one.
 * 2. One multicall stepping back exponentially (1, 2, 4, … rounds back, and the phase's first round) to find a round
 *    at or before the window's start.
 * 3. One multicall of REFINE_PROBES rounds between that round and the next one stepped to, to start the sample close
 *    to the window's start rather than up to twice as far back.
 * 4. Two multicalls of at most MAX_SAMPLES rounds spread evenly from there to the newest.
 * Rounds that are not valid are dropped (see `valid`), as are those outside the window. Never throws.
 */
export async function readHistory(reader: FeedReader, feedId: ChartFeedId, range: ChartRange, now: number): Promise<History> {
  if (!isChartFeedId(feedId) || !Object.prototype.hasOwnProperty.call(CHART_RANGES, range)) {
    return { ok: false, feed: isChartFeedId(feedId) ? feedId : null, range: null, reason: 'unknown-feed' };
  }
  const feed: ChartFeed = CHART_FEEDS[feedId];
  const failed: History = { ok: false, feed: feedId, range, reason: 'unreadable' };
  let requests = 0;
  const rounds = async (ids: bigint[]): Promise<(Round | null)[]> => {
    if (ids.length === 0) return [];
    requests += Math.ceil(ids.length / ROUNDS_PER_CALL);
    const got = await reader.rounds(feed.address, ids).catch(() => null);
    // An answer of the wrong length is not matched up with the ids: it is taken as nothing read.
    return Array.isArray(got) && got.length === ids.length ? got : ids.map(() => null);
  };

  try {
    requests++;
    const latest = await reader.latest(feed.address).catch(() => null);
    if (!latest || latest.roundId <= 0n) return failed;
    const phase = latest.roundId >> PHASE_SHIFT;
    const top = latest.roundId & AGG_MASK;
    if (phase === 0n || top === 0n) return failed;
    const idOf = (agg: bigint) => (phase << PHASE_SHIFT) | agg;
    const start = now - CHART_RANGES[range];

    // Every round read, by its aggregator round: the samples reuse what the probes already read.
    const read = new Map<bigint, Round | null>([[top, latest]]);
    const ask = async (aggs: bigint[]) => {
      const fresh = [...new Set(aggs)].filter((a) => a >= 1n && a <= top && !read.has(a));
      const got = await rounds(fresh.map(idOf));
      fresh.forEach((a, i) => {
        const r = got[i];
        // A round answered for another id than asked (a proxy gone wrong) is not used.
        read.set(a, r && r.roundId === idOf(a) ? r : null);
      });
    };

    // `lo`: an aggregator round at or before the window's start; `hi`: the nearest one after it known to be later.
    let lo: bigint | null = null;
    let hi = top;
    const latestAt = timeOf(latest, now);
    if (latestAt !== null && latestAt <= start) {
      lo = top;
    } else if (top > 1n) {
      const steps: bigint[] = [];
      for (let back = 1n; back < top && steps.length < 63; back *= 2n) steps.push(top - back);
      steps.push(1n);
      await ask(steps);
      for (const a of steps) {
        const at = timeOf(read.get(a) ?? null, now);
        if (at === null) continue;
        if (at <= start) {
          lo = a;
          break;
        }
        hi = a;
      }
      if (lo !== null && hi - lo > 1n) {
        const probes = spread(lo, hi, REFINE_PROBES + 2).slice(1, -1);
        await ask(probes);
        for (const a of probes) {
          const at = timeOf(read.get(a) ?? null, now);
          if (at === null) continue;
          if (at > start) break;
          lo = a;
        }
      }
    }
    // No round at or before the start was found: the phase began inside the window (or its oldest rounds could not
    // be read), so the chart starts at the oldest round known.
    const partial = lo === null;
    const from = lo ?? hi;
    const sampled = top - from + 1n > BigInt(MAX_SAMPLES);
    await ask(spread(from, top, MAX_SAMPLES));

    // Only rounds from `from` on: an older probe would make a price from long before look like the window's opening.
    const kept = [...read.entries()].filter(([a, r]) => a >= from && valid(feed, r, now)).map(([, r]) => r as Round);
    kept.sort((a, b) => (a.updatedAt === b.updatedAt ? (a.roundId < b.roundId ? -1 : 1) : a.updatedAt < b.updatedAt ? -1 : 1));
    const points: PricePoint[] = [];
    let opening: PricePoint | null = null;
    for (const r of kept) {
      const p = { at: Number(r.updatedAt), price: r.answer };
      if (p.at < start) {
        opening = p;
        continue;
      }
      // One point per time: the later round written at the same second wins.
      if (points.length > 0 && points[points.length - 1].at === p.at) points[points.length - 1] = p;
      else points.push(p);
    }
    const newest = points[points.length - 1] ?? opening;
    const stale = newest === null || now - newest.at > feed.maxAge;
    return { ok: true, feed: feedId, range, points, opening, partial, stale, sampled, requests };
  } catch {
    return failed;
  }
}

export type ChartCurrency = 'usd' | 'jpy' | 'eur';

/** The feed that turns US dollars into `currency` (its answer is dollars per unit of it). */
export const FX_FEED: Record<Exclude<ChartCurrency, 'usd'>, ChartFeedId> = { jpy: 'jpyUsd', eur: 'eurUsd' };

/** `h`'s opening followed by its points: the whole of a history, for toCurrency's `fx` and for candlesOf. */
export const withOpening = (h: History): PricePoint[] => (h.ok ? (h.opening ? [h.opening, ...h.points] : h.points) : []);

/**
 * USD `points` in `currency`, each divided by the dollar price of the currency that held at its time (the nearest fx
 * point at or before it; give the fx history withOpening, so that the first points have one). Points older than every
 * fx point are dropped. USD passes through; for another currency with no fx history, null (no chart in it).
 */
export function toCurrency(points: PricePoint[], fx: PricePoint[] | null, currency: ChartCurrency): PricePoint[] | null {
  if (currency === 'usd') return points.slice();
  if (!fx || fx.length === 0) return null;
  const rates = fx.filter((p) => p.price > 0n).sort((a, b) => a.at - b.at);
  if (rates.length === 0) return null;
  const out: PricePoint[] = [];
  let j = -1;
  for (const p of [...points].sort((a, b) => a.at - b.at)) {
    while (j + 1 < rates.length && rates[j + 1].at <= p.at) j++;
    if (j < 0) continue;
    out.push({ at: p.at, price: (p.price * E8) / rates[j].price });
  }
  return out;
}

/** A price as a float in currency units, for drawing. */
export const toNumber = (price: bigint): number => Number(price) / 1e8;

/** Bucket length (seconds) for each range: 24 buckets for a day, 28 for a week, 30 for a month and for 90 days. */
export const CANDLE_SECONDS: Record<ChartRange, number> = { '1d': HOUR, '7d': 6 * HOUR, '30d': DAY, '90d': 3 * DAY };

/**
 * OHLC buckets over the window, ending at `now`. Give the points withOpening: the last point before the window is the
 * price that held when it began. A bucket opens at the price that held when it began (that one, then each bucket's
 * close), since a feed's answer stands until its next round; a bucket before any known price opens at its first point.
 * A bucket with no round is carried flat at the previous close (the price moved less than the feed's deviation
 * threshold then); buckets before any known price are left out.
 */
export function candlesOf(points: PricePoint[], range: ChartRange, now: number): Candle[] {
  const size = CANDLE_SECONDS[range];
  const span = CHART_RANGES[range];
  if (!size || !span) return [];
  const count = Math.ceil(span / size);
  const first = now - span;
  const sorted = [...points].sort((a, b) => a.at - b.at);
  let prev: number | null = null;
  let k = 0;
  while (k < sorted.length && sorted[k].at < first) prev = toNumber(sorted[k++].price);
  const out: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const start = first + i * size;
    const end = i === count - 1 ? now + 1 : start + size;
    const inside: number[] = [];
    while (k < sorted.length && sorted[k].at < end) inside.push(toNumber(sorted[k++].price));
    if (inside.length === 0) {
      if (prev !== null) out.push({ start, open: prev, high: prev, low: prev, close: prev });
      continue;
    }
    const open = prev ?? inside[0];
    const all = [open, ...inside];
    const close = inside[inside.length - 1];
    out.push({ start, open, high: Math.max(...all), low: Math.min(...all), close });
    prev = close;
  }
  return out;
}

/** The points as a line, in currency units. */
export const lineOf = (points: PricePoint[]): { at: number; value: number }[] => points.map((p) => ({ at: p.at, value: toNumber(p.price) }));

/** How long a history is kept before it is read again (ms), and a failed one (so that a retry is not long away). */
export const CACHE_MS = 10 * 60_000;
export const FAILED_CACHE_MS = 60_000;

/**
 * Histories kept in memory per feed and range, so that a screen does not read the chain again on every render. Two
 * asks for the same chart while one is being read share it. `clock` gives milliseconds (Date.now in the app).
 */
export function historyCache(clock: () => number = Date.now) {
  const entries = new Map<string, { at: number; value: Promise<History>; settled?: History }>();
  return {
    get(feed: ChartFeedId, range: ChartRange, read: () => Promise<History>): Promise<History> {
      const key = `${feed}:${range}`;
      const now = clock();
      const e = entries.get(key);
      if (e) {
        if (!e.settled) return e.value;
        if (now - e.at < (e.settled.ok ? CACHE_MS : FAILED_CACHE_MS)) return e.value;
      }
      const value: Promise<History> = Promise.resolve()
        .then(read)
        .catch((): History => ({ ok: false, feed, range, reason: 'unreadable' }))
        .then((h) => {
          const mine = entries.get(key);
          if (mine && mine.value === value) mine.settled = h;
          return h;
        });
      entries.set(key, { at: now, value });
      return value;
    },
    clear(): void {
      entries.clear();
    },
  };
}
