import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { easing, useTheme } from '@/theme';

import { useMotion } from './useMotion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

type Props = {
  /** 0 to 1. */
  progress: number;
  size?: number;
  strokeWidth?: number;
};

/** 04 Progress ring for how far a transfer has gone. */
export function ProgressRing({ progress, size = 64, strokeWidth = 7 }: Props) {
  const t = useTheme();
  const { ms } = useMotion();
  const r = (size - strokeWidth) / 2 - 1;
  const length = 2 * Math.PI * r;
  const value = useSharedValue(0);

  useEffect(() => {
    value.set(withTiming(Math.min(1, Math.max(0, progress)), { duration: ms(600), easing: easing.sheet }));
  }, [ms, progress, value]);

  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: length * (1 - value.value) }));

  return (
    <View
      accessibilityRole="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress * 100)}
      style={{ width: size, height: size }}
    >
      <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={t.colors.raise} strokeWidth={strokeWidth} />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={t.colors.accent}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={length}
          animatedProps={animatedProps}
        />
      </Svg>
    </View>
  );
}
