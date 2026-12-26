import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { t as tl } from '@/i18n';
import { duration, spring, useTheme } from '@/theme';

import { haptic } from './haptics';
import { useMotion } from './useMotion';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const CHECK = 'M5 12.5l4.5 4.5L19 7.5';
const CHECK_LENGTH = 24;
const SPARKS = 10;

type Props = {
  state: 'loading' | 'done';
  size?: number;
  accessibilityLabel?: string;
  /** Fill of the done circle and the spinner's moving arc. Defaults to ink. */
  color?: string;
  /** Check mark colour on the circle. */
  onColor?: string;
  /** The spinner's resting ring. */
  trackColor?: string;
  /**
   * Shown first already `done`, it still plays its pop, check and sparks (and the haptic), as after `loading`: the
   * opening cover takes the lock screen's ring over at that moment (wallet/openingCover). Without it, a ring shown
   * first `done` stands still.
   */
  appear?: boolean;
};

/**
 * 11 Loading to done. A ring turns while waiting; then a solid circle pops
 * in, a check mark draws itself, and a ring of sparks flies out, with the
 * "done" haptic.
 */
export function DoneRing({ state, size = 120, accessibilityLabel, color, onColor, trackColor, appear = false }: Props) {
  const t = useTheme();
  const { reduced, ms } = useMotion();
  const spin = useSharedValue(0);
  const first = state === 'done' && !appear ? 1 : 0;
  const pop = useSharedValue(first);
  const draw = useSharedValue(first);
  const burst = useSharedValue(first);

  useEffect(() => {
    if (state === 'loading') {
      pop.set(0);
      draw.set(0);
      burst.set(0);
      if (reduced) return;
      spin.set(0);
      spin.set(withRepeat(withTiming(1, { duration: duration.spin, easing: Easing.linear }), -1));
      return () => cancelAnimation(spin);
    }
    cancelAnimation(spin);
    haptic.success();
    if (reduced) {
      pop.set(1);
      draw.set(1);
      burst.set(1);
      return;
    }
    pop.set(withSpring(1, spring.pop));
    draw.set(withDelay(180, withTiming(1, { duration: ms(380), easing: Easing.out(Easing.quad) })));
    burst.set(withDelay(120, withTiming(1, { duration: ms(700), easing: Easing.out(Easing.cubic) })));
  }, [burst, draw, ms, pop, reduced, spin, state]);

  const spinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));
  const popStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, pop.value * 1.6),
    transform: [{ scale: 0.4 + 0.6 * pop.value }],
  }));
  const checkProps = useAnimatedProps(() => ({ strokeDashoffset: CHECK_LENGTH * (1 - draw.value) }));

  const fill = color ?? t.colors.action;
  const mark = color ? (onColor ?? '#FFFFFF') : t.colors.onAction;
  const ring = size / 2;
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? (state === 'done' ? tl('完了しました') : tl('処理中'))}
      style={{ width: size, height: size }}
    >
      {state === 'loading' ? (
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: ring,
              borderWidth: Math.round(size / 14),
              borderColor: trackColor ?? t.colors.raise,
              borderTopColor: fill,
            },
            spinStyle,
          ]}
        />
      ) : (
        <>
          {!reduced
            ? Array.from({ length: SPARKS }, (_, i) => <Spark key={i} index={i} burst={burst} size={size} color={fill} />)
            : null}
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, { borderRadius: ring, backgroundColor: fill }, popStyle]}>
            <Svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24">
              <AnimatedPath
                d={CHECK}
                fill="none"
                stroke={mark}
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={CHECK_LENGTH}
                animatedProps={checkProps}
              />
            </Svg>
          </Animated.View>
        </>
      )}
    </View>
  );
}

/** One spark of the burst: flies out from the ring's edge and fades. */
function Spark({ index, burst, size, color }: { index: number; burst: SharedValue<number>; size: number; color: string }) {
  const angle = (index / SPARKS) * Math.PI * 2 + 0.3;
  const big = index % 2 === 0;
  const d = big ? size * 0.09 : size * 0.055;
  const style = useAnimatedStyle(() => {
    const p = burst.value;
    const r = size * (0.42 + (big ? 0.5 : 0.38) * p);
    return {
      opacity: p === 0 ? 0 : 1 - p,
      transform: [{ translateX: Math.cos(angle) * r }, { translateY: Math.sin(angle) * r }, { scale: 1 - 0.5 * p }],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', left: size / 2 - d / 2, top: size / 2 - d / 2, width: d, height: d, borderRadius: d / 2, backgroundColor: color },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});
