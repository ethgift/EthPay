// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Polyline, Rect } from 'react-native-svg';

import { CHART_FEEDS, type ChartCurrency, type ChartFeedId, type ChartRange } from '@/core/extensions/priceHistory';
import { formatDateTime } from '@/i18n/dates';
import { useTheme } from '@/theme';
import { usePriceChart, type ChartData } from '@/wallet/priceChart';

/**
 * A price chart the app draws itself (AI拡張 情報の画面): the AI picks only
 * the feed, the range and candles or a line; every number comes from
 * Chainlink on Ethereum, read by the app. For looking at, not for trading:
 * the chart says where its numbers come from and that it is no advice.
 */
const RANGE_NAME: Record<ChartRange, string> = { '1d': '24時間', '7d': '7日', '30d': '30日', '90d': '90日' };
const SYMBOL: Record<ChartCurrency, string> = { usd: '$', jpy: '¥', eur: '€' };
const CURRENCY_NAME: Record<ChartCurrency, string> = { usd: 'ドル', jpy: '円', eur: 'ユーロ' };
const HEIGHT = 180;

function money(v: number, c: ChartCurrency): string {
  const digits = v >= 1000 ? 0 : v >= 1 ? 2 : 4;
  return `${SYMBOL[c]}${v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function PriceChart({ feed, range, style, plate }: { feed: ChartFeedId; range: ChartRange; style: 'candle' | 'line'; plate: string }) {
  const data = usePriceChart(feed, range);
  return <PriceChartView feed={feed} range={range} style={style} plate={plate} data={data} />;
}

export function PriceChartView({ feed, range, style, plate, data }: { feed: ChartFeedId; range: ChartRange; style: 'candle' | 'line'; plate: string; data: ChartData }) {
  const t = useTheme();
  const [width, setWidth] = useState(0);
  // Named by what is drawn: the asset, the currency the prices are in, the range (the feed itself is in dollars).
  const shownIn = data.status === 'ok' ? CURRENCY_NAME[data.currency] : null;
  const name = `${CHART_FEEDS[feed].label}${shownIn ? `（${shownIn}）` : ''}・${RANGE_NAME[range]}`;
  return (
    <View style={[styles.box, { backgroundColor: plate }]} onLayout={(e) => setWidth(e.nativeEvent.layout.width - 28)} accessibilityLabel={`${name} の値動きのグラフ`}>
      <Text style={[styles.name, { color: t.colors.sub }]}>{name}</Text>
      {data.status === 'loading' ? (
        <View style={[styles.empty, { height: HEIGHT }]}>
          <ActivityIndicator color={t.colors.sub} />
        </View>
      ) : data.status === 'failed' ? (
        <View style={[styles.empty, { height: HEIGHT }]}>
          <Text style={[styles.note, { color: t.colors.sub }]}>価格を読めませんでした。少しして、もう一度ひらいてください。</Text>
        </View>
      ) : (
        <>
          <Text style={[styles.last, { color: t.colors.ink }]}>{money(data.last, data.currency)}</Text>
          {width > 0 ? <Drawing data={data} width={width} style={style} /> : <View style={{ height: HEIGHT }} />}
          <Text style={[styles.note, { color: t.colors.sub }]}>
            Chainlink の価格（Ethereum 上）をアプリが読んで描いています。最新 {formatDateTime(data.lastAt * 1000)}
            {data.currency !== 'usd' ? '・ドルの値を Chainlink の為替で換算' : ''}
            {data.partial ? '・はじめの方はデータがありません' : ''}
            {data.sampled ? '・期間中の価格から間を空けて選んだもので、短い上げ下げは描かれないことがあります' : ''}
          </Text>
          {data.stale ? <Text style={[styles.note, { color: t.colors.warn }]}>しばらく価格が更新されていません。古い値かもしれません。</Text> : null}
          <Text style={[styles.note, { color: t.colors.sub }]}>見るためのグラフです。投資の助言ではありません。</Text>
        </>
      )}
    </View>
  );
}

function Drawing({ data, width, style }: { data: Extract<ChartData, { status: 'ok' }>; width: number; style: 'candle' | 'line' }) {
  const t = useTheme();
  const values = style === 'candle' ? data.candles.flatMap((c) => [c.high, c.low]) : data.line.map((p) => p.value);
  if (values.length === 0) return <View style={{ height: HEIGHT }} />;
  const hi = Math.max(...values);
  const lo = Math.min(...values);
  const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
  const top = hi + pad;
  const span = top - (lo - pad);
  const y = (v: number) => ((top - v) / span) * HEIGHT;
  const up = t.colors.ok;
  const down = t.colors.danger;

  if (style === 'line') {
    const first = data.line[0].at;
    const last = data.line[data.line.length - 1].at;
    const x = (at: number) => (last === first ? width : ((at - first) / (last - first)) * width);
    const points = data.line.map((p) => `${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
    return (
      <View>
        <Svg width={width} height={HEIGHT}>
          <Polyline points={points} fill="none" stroke={t.colors.accent} strokeWidth={2} />
        </Svg>
        <Scale hi={hi} lo={lo} currency={data.currency} />
      </View>
    );
  }

  const n = data.candles.length;
  const slot = width / Math.max(n, 1);
  const body = Math.max(2, slot * 0.6);
  return (
    <View>
      <Svg width={width} height={HEIGHT}>
        {data.candles.map((c, i) => {
          const cx = slot * i + slot / 2;
          const color = c.close >= c.open ? up : down;
          const yo = y(c.open);
          const yc = y(c.close);
          return [
            <Line key={`w${i}`} x1={cx} x2={cx} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth={1} />,
            <Rect key={`b${i}`} x={cx - body / 2} y={Math.min(yo, yc)} width={body} height={Math.max(1, Math.abs(yc - yo))} fill={color} />,
          ];
        })}
      </Svg>
      <Scale hi={hi} lo={lo} currency={data.currency} />
    </View>
  );
}

function Scale({ hi, lo, currency }: { hi: number; lo: number; currency: ChartCurrency }) {
  const t = useTheme();
  return (
    <View style={styles.scale}>
      <Text style={[styles.note, { color: t.colors.sub }]}>高 {money(hi, currency)}</Text>
      <Text style={[styles.note, { color: t.colors.sub }]}>安 {money(lo, currency)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 20, padding: 14, gap: 8 },
  name: { fontSize: 13, fontWeight: '700' },
  last: { fontSize: 24, fontWeight: '800' },
  empty: { alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 12, fontWeight: '600', lineHeight: 18 },
  scale: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
});
