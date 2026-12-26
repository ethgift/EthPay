import { getAddress, type Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { FEEDS } from '@/core/chain/priceFeeds';

import {
  CACHE_MS,
  candlesOf,
  CHART_FEEDS,
  FAILED_CACHE_MS,
  feedReaderOf,
  historyCache,
  isChartFeedId,
  lineOf,
  MAX_SAMPLES,
  readHistory,
  ROUNDS_PER_CALL,
  toCurrency,
  withOpening,
  type FeedReader,
  type History,
  type PricePoint,
  type Round,
} from '../priceHistory';

const HOUR = 3600;
const DAY = 24 * HOUR;
const NOW = 1_800_000_000;
const E8 = 10n ** 8n;
const MASK = (1n << 64n) - 1n;

type Fake = {
  /** The phase the feed is in now. */
  phase?: bigint;
  /** Rounds in the phase: 1..n, round n the latest. */
  n: number;
  /** When round n was written; each round before it `every` seconds earlier. */
  lastAt?: number;
  every: number;
  /** The answer of round k (8 decimals). */
  answer?: (k: number) => bigint;
  /** Changes round k as the feed (or the RPC) answers it. */
  patch?: (k: number, r: Round) => Round | null;
  /** latestRoundData's answer, when it is not round n's. */
  latest?: Round | null;
};

/** A feed answering from a formula, and a log of what was asked of it. */
function fake(o: Fake) {
  const phase = o.phase ?? 7n;
  const lastAt = o.lastAt ?? NOW - 60;
  const answer = o.answer ?? ((k: number) => 2000n * E8 + BigInt(k % 100) * E8);
  const roundAt = (k: number): Round | null => {
    const roundId = (phase << 64n) | BigInt(k);
    const r: Round = { roundId, answer: answer(k), updatedAt: BigInt(lastAt - (o.n - k) * o.every), answeredInRound: roundId };
    return o.patch ? o.patch(k, r) : r;
  };
  const log = { latest: 0, calls: [] as bigint[][] };
  const reader: FeedReader = {
    async latest() {
      log.latest++;
      return o.latest !== undefined ? o.latest : roundAt(o.n);
    },
    async rounds(_address, ids) {
      log.calls.push(ids);
      return ids.map((id) => {
        if (id >> 64n !== phase) return null;
        const k = Number(id & MASK);
        return k >= 1 && k <= o.n ? roundAt(k) : null;
      });
    },
  };
  const requests = () => log.latest + log.calls.reduce((s, c) => s + Math.ceil(c.length / ROUNDS_PER_CALL), 0);
  const asked = () => log.calls.flat();
  return { reader, log, requests, asked, phase };
}

const ok = (h: History) => {
  if (!h.ok) throw new Error(`failed: ${h.reason}`);
  return h;
};

const sortedUnique = (points: PricePoint[]) => points.every((p, i) => i === 0 || points[i - 1].at < p.at);

describe('CHART_FEEDS', () => {
  it('holds checksummed addresses, 8-decimal bounds and the descriptions read on chain', () => {
    for (const [id, f] of Object.entries(CHART_FEEDS)) {
      expect(getAddress(f.address)).toBe(f.address);
      expect(f.min > 0n && f.min < f.max).toBe(true);
      expect(f.description).toMatch(/^[A-Z]+ \/ USD$/);
      expect(isChartFeedId(id)).toBe(true);
    }
    expect(new Set(Object.values(CHART_FEEDS).map((f) => f.address.toLowerCase())).size).toBe(Object.keys(CHART_FEEDS).length);
  });

  it('uses the same proxies as the fee prices', () => {
    expect(CHART_FEEDS.ethUsd.address).toBe(FEEDS.ethUsd.address);
    expect(CHART_FEEDS.eurUsd.address).toBe(FEEDS.eurUsd.address);
    expect(CHART_FEEDS.jpyUsd.address).toBe(FEEDS.jpyUsd.address);
    expect(CHART_FEEDS.ethUsd.description).toBe(FEEDS.ethUsd.description);
    expect(CHART_FEEDS.eurUsd.description).toBe(FEEDS.eurUsd.description);
    expect(CHART_FEEDS.jpyUsd.description).toBe(FEEDS.jpyUsd.description);
  });

  it('takes only its own keys', () => {
    for (const v of ['__proto__', 'toString', 'constructor', 'ETH', '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', null, 1]) expect(isChartFeedId(v)).toBe(false);
  });
});

describe('readHistory', () => {
  it('reads a week of an hourly feed: every round in the window, in order, with the opening price', async () => {
    const f = fake({ n: 5000, every: HOUR });
    const h = ok(await readHistory(f.reader, 'ethUsd', '7d', NOW));
    // 168 rounds in the window: fewer than MAX_SAMPLES, so all of them.
    expect(h.points).toHaveLength(168);
    expect(h.points.every((p) => p.at >= NOW - 7 * DAY && p.at <= NOW)).toBe(true);
    expect(sortedUnique(h.points)).toBe(true);
    expect(h.opening).not.toBeNull();
    expect(h.opening!.at).toBeLessThan(NOW - 7 * DAY);
    expect(h.opening!.at).toBeGreaterThan(NOW - 7 * DAY - HOUR - 1);
    expect(h.partial).toBe(false);
    expect(h.stale).toBe(false);
    // Every round read: the chart is not said to be sampled.
    expect(h.sampled).toBe(false);
    expect(h.requests).toBe(f.requests());
    expect(h.requests).toBeLessThanOrEqual(5);
  });

  it('samples a busy feed: at most MAX_SAMPLES plus the probes, at most 5 requests, starting near the window', async () => {
    // A round a minute for 200 days.
    const f = fake({ n: 288_000, every: 60 });
    for (const range of ['1d', '7d', '30d', '90d'] as const) {
      f.log.calls.length = 0;
      f.log.latest = 0;
      const h = ok(await readHistory(f.reader, 'ethUsd', range, NOW));
      expect(h.requests).toBe(f.requests());
      expect(h.requests).toBeLessThanOrEqual(5);
      expect(f.asked().length).toBeLessThanOrEqual(64 + 32 + MAX_SAMPLES);
      expect(f.log.calls.every((c) => c.length <= 2 * ROUNDS_PER_CALL)).toBe(true);
      expect(h.points.length).toBeGreaterThan(MAX_SAMPLES * 0.9);
      expect(h.points.length).toBeLessThanOrEqual(MAX_SAMPLES + 64 + 32);
      expect(sortedUnique(h.points)).toBe(true);
      // The sample starts within a few percent of the window's start, not up to twice as far back.
      const span = { '1d': DAY, '7d': 7 * DAY, '30d': 30 * DAY, '90d': 90 * DAY }[range];
      expect(h.points[0].at - (NOW - span)).toBeLessThan(span * 0.03);
      expect(h.partial).toBe(false);
      // Only some rounds read: the chart says so (review of 2026-12-16, A4-WD-10).
      expect(h.sampled).toBe(true);
    }
  });

  it('stays inside the current phase and says the chart starts later', async () => {
    // Phase 3 began two days ago: a week asked, two days given.
    const f = fake({ phase: 3n, n: 48, every: HOUR });
    const h = ok(await readHistory(f.reader, 'ethUsd', '7d', NOW));
    expect(f.asked().every((id) => id >> 64n === 3n)).toBe(true);
    expect(h.partial).toBe(true);
    expect(h.opening).toBeNull();
    expect(h.points).toHaveLength(48);
    expect(h.points[0].at).toBe(NOW - 60 - 47 * HOUR);
  });

  it('is partial when the phase start cannot be read', async () => {
    const f = fake({ n: 1000, every: HOUR, patch: (k, r) => (k < 900 ? null : r) });
    const h = ok(await readHistory(f.reader, 'ethUsd', '7d', NOW));
    expect(h.partial).toBe(true);
    expect(h.points.length).toBeGreaterThan(0);
    expect(h.points.length).toBeLessThanOrEqual(101);
  });

  it('drops answers that are not positive, outside the bounds, carried over, or from the future', async () => {
    const bad = new Map<number, (r: Round) => Round>([
      [10, (r) => ({ ...r, answer: 0n })],
      [11, (r) => ({ ...r, answer: -5n * E8 })],
      [12, (r) => ({ ...r, answer: CHART_FEEDS.ethUsd.max + 1n })],
      [13, (r) => ({ ...r, answer: CHART_FEEDS.ethUsd.min - 1n })],
      [14, (r) => ({ ...r, answeredInRound: r.roundId - 1n })],
      [15, (r) => ({ ...r, updatedAt: BigInt(NOW + 3600) })],
      [16, (r) => ({ ...r, updatedAt: 0n })],
      // Another round's id answered for this one: not believed.
      [17, (r) => ({ ...r, roundId: r.roundId + 1n, answeredInRound: r.roundId + 1n })],
    ]);
    const f = fake({ n: 20, every: HOUR, answer: (k) => BigInt(1000 + k) * E8, patch: (k, r) => (bad.has(k) ? bad.get(k)!(r) : r) });
    const h = ok(await readHistory(f.reader, 'ethUsd', '1d', NOW));
    const prices = h.points.map((p) => Number(p.price / E8) - 1000);
    expect(prices).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 18, 19, 20]);
    expect(h.points.every((p) => p.price > 0n)).toBe(true);
  });

  it('takes a round up to a minute ahead of the clock, not more', async () => {
    const f = fake({ n: 5, every: HOUR, lastAt: NOW + 30 });
    expect(ok(await readHistory(f.reader, 'ethUsd', '1d', NOW)).points).toHaveLength(5);
    const g = fake({ n: 5, every: HOUR, lastAt: NOW + 61 });
    const h = ok(await readHistory(g.reader, 'ethUsd', '1d', NOW));
    expect(h.points).toHaveLength(4);
  });

  it('keeps one point per second, the later round', async () => {
    const f = fake({ n: 10, every: HOUR, answer: (k) => BigInt(1000 + k) * E8, patch: (k, r) => (k === 6 ? { ...r, updatedAt: r.updatedAt - BigInt(HOUR) } : r) });
    const h = ok(await readHistory(f.reader, 'ethUsd', '1d', NOW));
    expect(sortedUnique(h.points)).toBe(true);
    expect(h.points.map((p) => Number(p.price / E8) - 1000)).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10]);
  });

  it('marks a feed that has not been written for too long as stale, as each feed is paced', async () => {
    const eth = fake({ n: 500, every: HOUR, lastAt: NOW - 4 * HOUR });
    expect(ok(await readHistory(eth.reader, 'ethUsd', '7d', NOW)).stale).toBe(true);
    const ethNow = fake({ n: 500, every: HOUR, lastAt: NOW - 2 * HOUR });
    expect(ok(await readHistory(ethNow.reader, 'ethUsd', '7d', NOW)).stale).toBe(false);
    // The yen is written once a day and not at weekends.
    const yen = { answer: () => 650_000n, every: DAY, n: 400 };
    expect(ok(await readHistory(fake({ ...yen, lastAt: NOW - 3 * DAY }).reader, 'jpyUsd', '30d', NOW)).stale).toBe(false);
    expect(ok(await readHistory(fake({ ...yen, lastAt: NOW - 5 * DAY }).reader, 'jpyUsd', '30d', NOW)).stale).toBe(true);
    // A latest round that is not valid: the newest valid one decides.
    const badLatest = fake({ n: 500, every: HOUR, patch: (k, r) => (k === 500 ? { ...r, answer: 0n } : r) });
    expect(ok(await readHistory(badLatest.reader, 'ethUsd', '7d', NOW)).stale).toBe(false);
    const allBad = fake({ n: 500, every: HOUR, answer: () => 0n });
    const h = ok(await readHistory(allBad.reader, 'ethUsd', '7d', NOW));
    expect(h.points).toEqual([]);
    expect(h.stale).toBe(true);
  });

  it('reads nothing more when the latest round is older than the window', async () => {
    const f = fake({ n: 400, every: DAY, lastAt: NOW - 30 * HOUR, answer: () => 108_000_000n });
    const h = ok(await readHistory(f.reader, 'eurUsd', '1d', NOW));
    expect(h.points).toEqual([]);
    expect(h.opening).toEqual({ at: NOW - 30 * HOUR, price: 108_000_000n });
    expect(h.requests).toBe(1);
    expect(h.stale).toBe(false);
    expect(candlesOf(withOpening(h), '1d', NOW).every((c) => c.open === 1.08 && c.close === 1.08)).toBe(true);
  });

  it('fails without throwing when the latest round cannot be read', async () => {
    for (const latest of [null, { roundId: 0n, answer: 1n, updatedAt: 1n, answeredInRound: 0n }, { roundId: 5n, answer: 1n, updatedAt: 1n, answeredInRound: 5n }, { roundId: 7n << 64n, answer: 1n, updatedAt: 1n, answeredInRound: 7n << 64n }]) {
      const f = fake({ n: 10, every: HOUR, latest });
      expect(await readHistory(f.reader, 'ethUsd', '1d', NOW)).toEqual({ ok: false, feed: 'ethUsd', range: '1d', reason: 'unreadable' });
    }
    const throwing: FeedReader = {
      latest: () => Promise.reject(new Error('down')),
      rounds: () => Promise.reject(new Error('down')),
    };
    expect((await readHistory(throwing, 'ethUsd', '1d', NOW)).ok).toBe(false);
    const syncThrow = {
      latest: () => {
        throw new Error('boom');
      },
      rounds: () => Promise.resolve([]),
    } as unknown as FeedReader;
    expect((await readHistory(syncThrow, 'ethUsd', '1d', NOW)).ok).toBe(false);
  });

  it('refuses a feed or range it does not know', async () => {
    const f = fake({ n: 10, every: HOUR });
    expect(await readHistory(f.reader, 'nope' as never, '1d', NOW)).toMatchObject({ ok: false, reason: 'unknown-feed' });
    expect(await readHistory(f.reader, '__proto__' as never, '1d', NOW)).toMatchObject({ ok: false, reason: 'unknown-feed' });
    expect(await readHistory(f.reader, 'ethUsd', '2y' as never, NOW)).toMatchObject({ ok: false, reason: 'unknown-feed' });
    expect(f.log.latest).toBe(0);
  });

  it('stays bounded when the RPC answers nonsense', async () => {
    // The largest aggregator round there could be, and no round readable.
    const huge = MASK;
    const f = fake({ n: 1, every: HOUR, patch: () => null, latest: { roundId: (7n << 64n) | huge, answer: 2000n * E8, updatedAt: BigInt(NOW), answeredInRound: (7n << 64n) | huge } });
    const h = ok(await readHistory(f.reader, 'ethUsd', '90d', NOW));
    expect(h.requests).toBeLessThanOrEqual(5);
    expect(f.asked().length).toBeLessThanOrEqual(64 + 32 + MAX_SAMPLES);
    expect(h.points).toHaveLength(1);
    expect(h.partial).toBe(true);
    // Answers of the wrong length are taken as nothing read.
    const short: FeedReader = { latest: fake({ n: 100, every: HOUR }).reader.latest, rounds: async () => [] };
    const s = ok(await readHistory(short, 'ethUsd', '1d', NOW));
    expect(s.points).toHaveLength(1);
    // Time going backwards in the rounds does not loop or throw.
    const g = fake({ n: 3000, every: HOUR, patch: (k, r) => ({ ...r, updatedAt: BigInt(NOW - ((k * 7919) % 3000) * HOUR) }) });
    const back = ok(await readHistory(g.reader, 'ethUsd', '7d', NOW));
    expect(back.requests).toBeLessThanOrEqual(5);
    expect(sortedUnique(back.points)).toBe(true);
    expect(back.points.every((p) => p.at >= NOW - 7 * DAY)).toBe(true);
  });
});

describe('toCurrency', () => {
  const usd: PricePoint[] = [
    { at: 100, price: 3000n * E8 },
    { at: 200, price: 3100n * E8 },
    { at: 300, price: 3200n * E8 },
  ];

  it('passes US dollars through', () => {
    expect(toCurrency(usd, null, 'usd')).toEqual(usd);
  });

  it('divides by the rate that held at each point', () => {
    // 1 yen = $0.0064, then $0.00625 from 250 on.
    const fx: PricePoint[] = [
      { at: 250, price: 625_000n },
      { at: 50, price: 640_000n },
    ];
    expect(toCurrency(usd, fx, 'jpy')).toEqual([
      { at: 100, price: 468_750n * E8 },
      { at: 200, price: 484_375n * E8 },
      { at: 300, price: 512_000n * E8 },
    ]);
  });

  it('drops points older than every rate, and gives nothing without rates', () => {
    expect(toCurrency(usd, [{ at: 150, price: 100_000_000n }], 'eur')).toEqual([
      { at: 200, price: 3100n * E8 },
      { at: 300, price: 3200n * E8 },
    ]);
    expect(toCurrency(usd, null, 'jpy')).toBeNull();
    expect(toCurrency(usd, [], 'eur')).toBeNull();
    expect(toCurrency(usd, [{ at: 1, price: 0n }], 'eur')).toBeNull();
  });

  it('converts a read history with its fx history', async () => {
    const eth = ok(await readHistory(fake({ n: 100, every: HOUR, answer: () => 3000n * E8 }).reader, 'ethUsd', '1d', NOW));
    const yen = ok(await readHistory(fake({ n: 100, every: DAY, lastAt: NOW - 2 * HOUR, answer: () => 600_000n }).reader, 'jpyUsd', '1d', NOW));
    const out = toCurrency(withOpening(eth), withOpening(yen), 'jpy')!;
    // The yen's opening (written a day earlier) covers the whole window.
    expect(out).toHaveLength(withOpening(eth).length);
    expect(out.every((p) => p.price === 500_000n * E8)).toBe(true);
  });
});

describe('candlesOf', () => {
  const at = (h: number) => NOW - DAY + h * HOUR;

  it('buckets a day hourly: open from the previous close, high and low, flat when nothing was written', () => {
    const points: PricePoint[] = [
      { at: at(-2), price: 100n * E8 },
      { at: at(0), price: 101n * E8 },
      { at: at(0.5), price: 99n * E8 },
      { at: at(0.9), price: 100n * E8 },
      { at: at(3.2), price: 105n * E8 },
      { at: NOW, price: 110n * E8 },
    ];
    const c = candlesOf(points, '1d', NOW);
    expect(c).toHaveLength(24);
    expect(c[0]).toEqual({ start: at(0), open: 100, high: 101, low: 99, close: 100 });
    expect(c[1]).toEqual({ start: at(1), open: 100, high: 100, low: 100, close: 100 });
    expect(c[2]).toEqual({ start: at(2), open: 100, high: 100, low: 100, close: 100 });
    expect(c[3]).toEqual({ start: at(3), open: 100, high: 105, low: 100, close: 105 });
    expect(c[22]).toEqual({ start: at(22), open: 105, high: 105, low: 105, close: 105 });
    // The point at `now` falls in the last bucket.
    expect(c[23]).toEqual({ start: at(23), open: 105, high: 110, low: 105, close: 110 });
  });

  it('leaves out buckets before any known price, and sizes buckets by range', () => {
    const c = candlesOf([{ at: at(5.5), price: 2n * E8 }, { at: at(5.7), price: 3n * E8 }], '1d', NOW);
    expect(c).toHaveLength(19);
    expect(c[0]).toEqual({ start: at(5), open: 2, high: 3, low: 2, close: 3 });
    const one = [{ at: NOW - 100 * DAY, price: E8 }];
    expect(candlesOf(one, '7d', NOW)).toHaveLength(28);
    expect(candlesOf(one, '30d', NOW)).toHaveLength(30);
    expect(candlesOf(one, '90d', NOW)).toHaveLength(30);
    expect(candlesOf([], '7d', NOW)).toEqual([]);
  });

  it('draws a line in currency units', () => {
    expect(lineOf([{ at: 5, price: 123_450_000n }])).toEqual([{ at: 5, value: 1.2345 }]);
  });
});

describe('historyCache', () => {
  const good: History = { ok: true, feed: 'ethUsd', range: '7d', points: [], opening: null, partial: false, stale: false, sampled: false, requests: 1 };
  const bad: History = { ok: false, feed: 'ethUsd', range: '7d', reason: 'unreadable' };

  it('keeps a chart for 10 minutes per feed and range, and shares a read in flight', async () => {
    let now = 1_000_000;
    const cache = historyCache(() => now);
    const read = jest.fn(async () => good);
    const a = cache.get('ethUsd', '7d', read);
    const b = cache.get('ethUsd', '7d', read);
    expect(a).toBe(b);
    await a;
    expect(read).toHaveBeenCalledTimes(1);
    now += CACHE_MS - 1;
    await cache.get('ethUsd', '7d', read);
    expect(read).toHaveBeenCalledTimes(1);
    await cache.get('ethUsd', '1d', read);
    await cache.get('btcUsd', '7d', read);
    expect(read).toHaveBeenCalledTimes(3);
    now += 1;
    await cache.get('ethUsd', '7d', read);
    expect(read).toHaveBeenCalledTimes(4);
    cache.clear();
    await cache.get('ethUsd', '7d', read);
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('tries a failed chart again after a minute, and turns a throw into a failed result', async () => {
    let now = 0;
    const cache = historyCache(() => now);
    const read = jest.fn(async () => bad);
    await cache.get('ethUsd', '7d', read);
    now += FAILED_CACHE_MS - 1;
    await cache.get('ethUsd', '7d', read);
    expect(read).toHaveBeenCalledTimes(1);
    now += 1;
    await cache.get('ethUsd', '7d', read);
    expect(read).toHaveBeenCalledTimes(2);
    const thrown = await cache.get('jpyUsd', '1d', () => Promise.reject(new Error('x')));
    expect(thrown).toEqual({ ok: false, feed: 'jpyUsd', range: '1d', reason: 'unreadable' });
  });
});

describe('feedReaderOf', () => {
  const address = CHART_FEEDS.ethUsd.address as Address;
  const tuple = (id: bigint) => [id, 2000n * E8, 1n, 1_700_000_000n, id] as const;

  it('asks rounds through Multicall3 in chunks of ROUNDS_PER_CALL, each allowed to fail', async () => {
    const multicall = jest.fn(async ({ contracts }: { contracts: { args: readonly [bigint] }[] }) =>
      contracts.map((c) => (c.args[0] % 2n === 0n ? { status: 'success', result: tuple(c.args[0]) } : { status: 'failure', error: new Error('revert') })),
    );
    const client = { multicall, readContract: jest.fn() } as unknown as ChainClient;
    const ids = Array.from({ length: 250 }, (_, i) => BigInt(i + 1));
    const out = await feedReaderOf(client).rounds(address, ids);
    expect(multicall).toHaveBeenCalledTimes(3);
    expect(multicall.mock.calls.map((c) => c[0].contracts.length)).toEqual([120, 120, 10]);
    expect(multicall.mock.calls[0][0]).toMatchObject({ allowFailure: true, batchSize: 0, multicallAddress: '0xcA11bde05977b3631167028862bE2a173976CA11' });
    expect(out).toHaveLength(250);
    expect(out[0]).toBeNull();
    expect(out[1]).toEqual({ roundId: 2n, answer: 2000n * E8, updatedAt: 1_700_000_000n, answeredInRound: 2n });
  });

  it('answers null when the RPC fails or answers the wrong shape', async () => {
    const client = {
      multicall: jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([{ status: 'success', result: [1n, 2n] }]),
      readContract: jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(tuple(9n)),
    } as unknown as ChainClient;
    const reader = feedReaderOf(client);
    expect(await reader.rounds(address, [1n, 2n])).toEqual([null, null]);
    expect(await reader.rounds(address, [1n])).toEqual([null]);
    expect(await reader.latest(address)).toBeNull();
    expect(await reader.latest(address)).toEqual({ roundId: 9n, answer: 2000n * E8, updatedAt: 1_700_000_000n, answeredInRound: 9n });
  });
});
