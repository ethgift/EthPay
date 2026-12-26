import { useCallback } from 'react';
import { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { haptic } from './haptics';
import { useMotion } from './useMotion';

/**
 * 12 Shake (0.4s): left 9, right 9, left 5, right 5, rest, with the "wrong"
 * haptic. For a wrong PIN, a short balance and dangerous signatures.
 */
export function useShake() {
  const x = useSharedValue(0);
  const { reduced } = useMotion();

  const shake = useCallback(() => {
    haptic.error();
    if (reduced) return;
    const step = 80;
    x.set(withSequence(
      withTiming(-9, { duration: step }),
      withTiming(9, { duration: step }),
      withTiming(-5, { duration: step }),
      withTiming(5, { duration: step }),
      withTiming(0, { duration: step }),
    ));
  }, [reduced, x]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return { style, shake };
}
