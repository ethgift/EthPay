import { useEffect, useState } from 'react';

import {
  candlesOf,
  CHART_RANGES,
  feedReaderOf,
  FX_FEED,
  historyCache,
  lineOf,
  readHistory,
  toCurrency,
  toNumber,
  withOpening,
  type Candle,
  type ChartCurrency,
  type ChartFeedId,
  type ChartRange,
} from '@/core/extensions/priceHistory';
import { useSetting } from '@/store/settings';

import { getClient } from './chainState';

/**
 * A price chart of an information page (AI拡張 情報の画面): read by the app
 * from Chainlink's feeds on Ethereum, through the wallet's own RPC (the
 * owner's endpoint first, as every read), never from the AI and never from
 * another price service. Kept for ten minutes; a page shown again reads
 * nothing new.
 */
export type ChartData =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ok'; currency: ChartCurrency; candles: Candle[]; line: { at: number; value: number }[]; last: number; lastAt: number; partial: boolean; stale: boolean; sampled: boolean };

const cache = historyCache();
const read = (feed: ChartFeedId, range: ChartRange, now: number) => cache.get(feed, range, () => readHistory(feedReaderOf(getClient('ethereum')), feed, range, now));

/**
 * The time the chart is drawn up to (unix seconds): the later of the phone's clock and the latest block's time, as
 * prices.ts does. A phone clock set back would otherwise drop the newest rounds as "from the future" and draw an old
 * window as today's (audit A4-WD-9).
 */
async function chainNow(phone = Math.floor(Date.now() / 1000)): Promise<number> {
  const block = await getClient('ethereum')
    .getBlock({ blockTag: 'latest' })
    .catch(() => null);
  return Math.max(phone, block ? Number(block.timestamp) : 0);
}

/** The currency the chart is drawn in: the wallet's own, in dollars for ETH (and for the currencies' own feeds). */
export function chartCurrency(display: string, feed: ChartFeedId): ChartCurrency {
  if (feed === 'jpyUsd' || feed === 'eurUsd') return 'usd';
  return display === 'jpy' || display === 'eur' ? display : 'usd';
}

export async function loadChart(feed: ChartFeedId, range: ChartRange, currency: ChartCurrency, at?: number): Promise<ChartData> {
  const now = at ?? (await chainNow());
  const h = await read(feed, range, now);
  if (!h.ok) return { status: 'failed' };
  let points = withOpening(h);
  let used = currency;
  if (currency !== 'usd') {
    const fx = await read(FX_FEED[currency], range, now);
    const converted = fx.ok ? toCurrency(points, withOpening(fx), currency) : null;
    // No rate: the chart is drawn in dollars, and says so, rather than not at all.
    if (converted && converted.length) points = converted;
    else used = 'usd';
  }
  if (!points.length) return { status: 'failed' };
  const last = points[points.length - 1];
  return {
    status: 'ok',
    currency: used,
    candles: candlesOf(points, range, now),
    // The line starts at the window: the opening price is drawn at the window's start, not before it.
    line: lineOf(points).map((p) => ({ ...p, at: Math.max(p.at, now - CHART_RANGES[range]) })),
    last: toNumber(last.price),
    lastAt: last.at,
    partial: h.partial,
    stale: h.stale,
    sampled: h.sampled,
  };
}

export function usePriceChart(feed: ChartFeedId, range: ChartRange): ChartData {
  const [display] = useSetting('displayCurrency');
  const currency = chartCurrency(display, feed);
  const key = `${feed}:${range}:${currency}`;
  // What was read, and for which chart: another chart shows as loading until its own answer comes.
  const [got, setGot] = useState<{ key: string; data: ChartData } | null>(null);
  useEffect(() => {
    let live = true;
    loadChart(feed, range, currency).then(
      (data) => live && setGot({ key, data }),
      () => live && setGot({ key, data: { status: 'failed' } }),
    );
    return () => {
      live = false;
    };
  }, [feed, range, currency, key]);
  return got?.key === key ? got.data : { status: 'loading' };
}
