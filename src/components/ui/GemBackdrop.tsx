import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMotion } from '@/components/motion/useMotion';
import { useTheme } from '@/theme';

import { GemMark } from './GemMark';
import { useScreenScroll } from './Screen';

/** Height of the gem in points; about a third of it runs off the top and right edges. */
const SIZE = 280;
/** How thinly the pale blue is laid on. */
export const WATERMARK = 0.2;
/** It leans a little to the left, as if set down by hand. */
const TILT = -14;

/**
 * The gem of the app icon as one large, faint watermark in the top right
 * corner of a screen, behind everything. Only for neutral screens, where
 * no currency is meant (docs/SCREENS.md, the watermark rule). It settles
 * into place when the screen comes up, and drifts up and fades as the
 * screen scrolls. Pass it as the `backdrop` of a <Screen>.
 */
export function GemBackdrop() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { reduced } = useMotion();
  const scroll = useScreenScroll();
  const shown = useSharedValue(reduced ? 1 : 0);

  useFocusEffect(
    useCallback(() => {
      if (reduced) return;
      shown.set(0);
      shown.set(withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) }));
    }, [reduced, shown]),
  );

  const style = useAnimatedStyle(() => {
    const y = scroll ? scroll.value : 0;
    return {
      opacity: shown.value * interpolate(y, [0, 140], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: -y * 0.35 + (1 - shown.value) * 18 },
        { rotate: `${TILT + (1 - shown.value) * 6}deg` },
        { scale: 0.94 + 0.06 * shown.value },
      ],
    };
  });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" aria-hidden>
      <Animated.View style={[{ position: 'absolute', top: insets.top - SIZE * 0.16, right: -SIZE * 0.14 }, style]}>
        {/* One pale blue, with no panes (the owner's wish of 2026-12-11), and strong enough to be seen as the app's own
            mark at a glance (2026-12-08). */}
        <GemMark size={SIZE} color={t.colors.watermark} opacity={WATERMARK} />
      </Animated.View>
    </View>
  );
}
