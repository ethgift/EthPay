import { useEffect, useState } from 'react';
import { View, type DimensionValue, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { t as tl } from '@/i18n';
import { duration, useTheme } from '@/theme';

import { useMotion } from './useMotion';

type Props = {
  width: DimensionValue;
  height: number;
  radius?: number;
};

/** 08 Skeleton. A light band sweeps across a placeholder while loading. */
export function Skeleton({ width, height, radius = 10 }: Props) {
  const t = useTheme();
  const { reduced } = useMotion();
  const [w, setW] = useState(0);
  const x = useSharedValue(0);

  useEffect(() => {
    if (reduced || w === 0) {
      cancelAnimation(x);
      x.set(0);
      return;
    }
    x.set(0);
    x.set(withRepeat(withTiming(1, { duration: duration.shimmer, easing: Easing.linear }), -1));
    return () => cancelAnimation(x);
  }, [reduced, w, x]);

  const band = 400;
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: -band + (w + band) * x.value }] }));

  return (
    <View
      accessibilityLabel={tl('読み込み中')}
      accessibilityRole="progressbar"
      onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
      style={{ width, height, borderRadius: radius, overflow: 'hidden', backgroundColor: t.colors.raise }}
    >
      {!reduced ? (
        <Animated.View
          style={[
            { position: 'absolute', top: 0, bottom: 0, width: band, backgroundImage: t.gradients.shimmer },
            style,
          ]}
        />
      ) : null}
    </View>
  );
}
