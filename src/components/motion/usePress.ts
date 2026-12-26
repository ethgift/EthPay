import { useCallback, useState } from 'react';
import { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { duration, spring } from '@/theme';

import { useMotion } from './useMotion';

/**
 * 01 Button press (design v2): parts shrink a little under the finger and
 * spring back when let go. `scale` is for small parts (95%), `sink` for wide
 * ones such as buttons (97%).
 */
export function usePress(kind: 'scale' | 'sink' = 'scale') {
  const progress = useSharedValue(0);
  const [pressed, setPressed] = useState(false);
  const { reduced, ms } = useMotion();
  const depth = kind === 'sink' ? 0.03 : 0.06;

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 - depth * progress.value }] }));

  const onPressIn = useCallback(() => {
    setPressed(true);
    progress.set(withTiming(1, { duration: ms(duration.press) }));
  }, [ms, progress]);

  const onPressOut = useCallback(() => {
    setPressed(false);
    progress.set(reduced ? 0 : withSpring(0, spring.press));
  }, [progress, reduced]);

  return { animatedStyle, pressed, onPressIn, onPressOut };
}
