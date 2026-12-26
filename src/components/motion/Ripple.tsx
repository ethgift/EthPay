import { forwardRef, useImperativeHandle } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useMotion } from './useMotion';

export type RippleHandle = { pressIn: () => void; pressOut: () => void };

/**
 * 10 Ripple. Put it as the first child of a part with `overflow: 'hidden'`
 * and forward the part's press events through the ref. A soft circle in the
 * part's color appears under the finger and spreads out when released.
 */
export const Ripple = forwardRef<RippleHandle, { color: string }>(function Ripple({ color }, ref) {
  const scale = useSharedValue(10);
  const opacity = useSharedValue(0);
  const { reduced } = useMotion();

  useImperativeHandle(
    ref,
    () => ({
      pressIn() {
        if (reduced) return;
        scale.set(0);
        opacity.set(0.28);
      },
      pressOut() {
        if (reduced) return;
        scale.set(withTiming(10, { duration: 550, easing: Easing.out(Easing.quad) }));
        opacity.set(withTiming(0, { duration: 700, easing: Easing.out(Easing.quad) }));
      },
    }),
    [opacity, reduced, scale],
  );

  const style = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return <Animated.View pointerEvents="none" style={[styles.dot, { backgroundColor: color }, style]} />;
});

const styles = StyleSheet.create({
  dot: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 24,
    height: 24,
    marginLeft: -12,
    marginTop: -12,
    borderRadius: 12,
  },
});
