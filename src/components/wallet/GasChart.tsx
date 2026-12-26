import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { DAY, gweiText, HOUR, quantile, WINDOW_DAYS, type Level } from '@/core/chain/gasStats';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { BAND_COLORS } from './gasColors';

const H = 150;
const PAD_TOP = 8;

type Props = {
  /** The 30 days, oldest first (gasStats.series). */
  points: readonly { t: number; p: number }[];
  /** For the faint stripes of the five bands; none while the 30 days are not all read. */
  level: Level | null;
  /** The price of now, drawn as a dashed line. */
  price: number | null;
  /** Now, unix seconds. */
  now: number;
};

/**
 * 「過去 30 日のガス価格」: the hourly prices of the last 30 days as a line over a soft area, with faint stripes for
 * the five bands of the meter and a dashed line at the price of now. The top is the 99th percentile (a rare spike
 * would flatten the rest): the few hours above it run along the top.
 */
export function GasChart({ points, level, price, now }: Props) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const sorted = points.map((x) => x.p).sort((a, b) => a - b);
  const top = Math.max(quantile(sorted, 0.99), price ?? 0) * 1.1 || 1;
  const from = now - WINDOW_DAYS * DAY;
  const x = (time: number) => ((time - from) / (WINDOW_DAYS * DAY)) * w;
  const y = (p: number) => PAD_TOP + (1 - Math.min(p, top) / top) * (H - PAD_TOP);

  // A gap of more than two hours (not read yet) breaks the line.
  let line = '';
  let area = '';
  let start: number | null = null;
  let prev: { t: number; p: number } | null = null;
  const close = () => {
    if (prev && start !== null) area += ` L ${x(prev.t).toFixed(1)} ${H} L ${x(start).toFixed(1)} ${H} Z`;
  };
  for (const pt of points) {
    const px = x(pt.t).toFixed(1);
    const py = y(pt.p).toFixed(1);
    if (!prev || pt.t - prev.t > 2 * HOUR) {
      close();
      line += ` M ${px} ${py}`;
      area += ` M ${px} ${H} L ${px} ${py}`;
      start = pt.t;
    } else {
      line += ` L ${px} ${py}`;
      area += ` L ${px} ${py}`;
    }
    prev = pt;
  }
  close();

  const stripes = level ? [0, ...level.cuts, top].map((v) => Math.min(v, top)) : null;

  return (
    <View>
      <View style={styles.axis}>
        <Text style={[styles.axisText, { color: t.colors.sub }]}>{gweiText(top)} gwei</Text>
      </View>
      <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: H }} accessible accessibilityRole="image" accessibilityLabel={tl('過去 30 日のガス価格のグラフ')}>
        {w > 0 ? (
          <Svg width={w} height={H}>
            <Defs>
              <LinearGradient id="gasArea" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={t.colors.accent} stopOpacity={0.32} />
                <Stop offset="1" stopColor={t.colors.accent} stopOpacity={0.02} />
              </LinearGradient>
            </Defs>
            {stripes
              ? BAND_COLORS.map((c, i) => {
                  const y0 = y(stripes[i + 1]);
                  const y1 = y(stripes[i]);
                  return y1 - y0 > 0.5 ? <Rect key={c} x={0} y={y0} width={w} height={y1 - y0} fill={c} opacity={0.12} /> : null;
                })
              : null}
            {area ? <Path d={area} fill="url(#gasArea)" /> : null}
            {line ? <Path d={line} stroke={t.colors.accent} strokeWidth={1.6} strokeLinejoin="round" fill="none" /> : null}
            {price !== null ? <Line x1={0} x2={w} y1={y(price)} y2={y(price)} stroke={t.colors.ink} strokeWidth={1.2} strokeDasharray="4 4" opacity={0.6} /> : null}
          </Svg>
        ) : null}
      </View>
      <View style={styles.dates}>
        {[tl('{n} 日前', { n: 30 }), tl('{n} 日前', { n: 20 }), tl('{n} 日前', { n: 10 }), tl('いま')].map((d) => (
          <Text key={d} style={[styles.axisText, { color: t.colors.sub }]}>
            {d}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  axis: { flexDirection: 'row', marginBottom: 2 },
  axisText: { fontSize: 12, fontWeight: '700' },
  dates: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
});
