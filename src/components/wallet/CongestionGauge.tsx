import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { useMotion } from '@/components/motion/useMotion';
import { gweiText, type Level } from '@/core/chain/gasStats';
import { t as tl } from '@/i18n';
import { easing, useTheme } from '@/theme';

import { BAND_COLORS } from './gasColors';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const W = 240;
const R = 96;
const STROKE = 18;
const CX = W / 2;
const CY = R + STROKE / 2 + 4;
const H = CY + 16;
/** The gap between two bands, as a fraction of the half circle. */
const GAP = 0.012;

/** The point at fraction `f` of the half circle: 0 at the left end, 1 at the right. */
function at(f: number): { x: number; y: number } {
  const a = Math.PI * (1 - f);
  return { x: CX + R * Math.cos(a), y: CY - R * Math.sin(a) };
}

function arc(from: number, to: number): string {
  const a = at(from);
  const b = at(to);
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${R} ${R} 0 0 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

type Props = {
  /** Where the price of now sits among the 30 days; null while they are being read (pale, no knob). */
  level: Level | null;
  /** The price of now, wei per gas; null when not known. */
  price: number | null;
  /** What the meter says of it, for a screen reader. */
  words: string;
};

/**
 * 「ネットワークの混雑状況」: a half circle in five bands, each a fifth of the last 30 days' hours (quiet on the left,
 * busy on the right), a knob where the price of now sits among them, and the price of now in gwei in the middle.
 */
export function CongestionGauge({ level, price, words }: Props) {
  const t = useTheme();
  const { ms } = useMotion();
  const f = useSharedValue(level ? level.rank : 0.5);
  const rank = level?.rank ?? null;

  useEffect(() => {
    if (rank !== null) f.set(withTiming(Math.min(1, Math.max(0, rank)), { duration: ms(700), easing: easing.sheet }));
  }, [f, ms, rank]);

  const knob = useAnimatedProps(() => {
    const a = Math.PI * (1 - f.value);
    return { cx: CX + R * Math.cos(a), cy: CY - R * Math.sin(a) };
  });
  const gwei = price !== null ? gweiText(price) : null;

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={gwei ? `${tl('いまのガス価格 {gwei} gwei。', { gwei })}${words}` : words} style={styles.wrap}>
      <Svg width={W} height={H}>
        {BAND_COLORS.map((c, i) => (
          <Path
            key={c}
            d={arc(i / 5 + (i ? GAP : 0), (i + 1) / 5 - (i < 4 ? GAP : 0))}
            stroke={level ? c : t.colors.raise}
            strokeWidth={STROKE}
            strokeLinecap={i === 0 || i === 4 ? 'round' : 'butt'}
            fill="none"
          />
        ))}
        {level ? (
          <>
            <AnimatedCircle r={14} fill={t.colors.knob} stroke={t.colors.mute} strokeWidth={1} animatedProps={knob} />
            <AnimatedCircle r={6.5} fill={BAND_COLORS[level.band]} animatedProps={knob} />
          </>
        ) : null}
      </Svg>
      <View pointerEvents="none" style={styles.centre}>
        <Text style={[t.type.num, styles.gwei, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
          {gwei ?? '—'}
        </Text>
        <Text style={[styles.unit, { color: t.colors.sub }]}>gwei</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: W, height: H, alignSelf: 'center' },
  centre: { position: 'absolute', left: CX - 70, width: 140, top: CY - 58, alignItems: 'center' },
  gwei: { fontSize: 34, lineHeight: 40 },
  unit: { fontSize: 14, fontWeight: '800' },
});
