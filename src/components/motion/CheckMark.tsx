import { useEffect } from 'react';
import Animated, { useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';

import { easing, useTheme } from '@/theme';

import { useMotion } from './useMotion';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const LENGTH = 24;

type Props = {
  checked: boolean;
  size?: number;
  /** Stagger several checks (ms). */
  delay?: number;
};

/** 05 Check. A rounded box fills and the tick draws itself. */
export function CheckMark({ checked, size = 22, delay = 0 }: Props) {
  const t = useTheme();
  const { ms } = useMotion();
  const v = useSharedValue(checked ? 1 : 0);

  useEffect(() => {
    v.set(withDelay(ms(delay), withTiming(checked ? 1 : 0, { duration: ms(300), easing: easing.out })));
  }, [checked, delay, ms, v]);

  const boxStyle = useAnimatedStyle(() => ({ transform: [{ scale: 0.85 + 0.15 * v.value }] }));
  const tickProps = useAnimatedProps(() => ({ strokeDashoffset: LENGTH * (1 - v.value) }));

  return (
    <Animated.View style={boxStyle} accessibilityRole="checkbox" aria-checked={checked}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Rect x={2} y={2} width={20} height={20} rx={6} fill={checked ? t.colors.accent : t.colors.raise} />
        <AnimatedPath
          d="M6.5 12.5l3.5 3.5 7.5-8"
          fill="none"
          stroke={t.colors.onAccent}
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={LENGTH}
          animatedProps={tickProps}
        />
      </Svg>
    </Animated.View>
  );
}
