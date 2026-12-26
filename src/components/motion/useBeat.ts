import { useEffect } from 'react';
import { Easing, cancelAnimation, useSharedValue, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';

import { useMotion } from './useMotion';

/** One beat, there and back, in ms. */
export const BEAT = 760;

/**
 * The beat of something in progress (a transaction that is out): a value that swings smoothly between -1 and 1 for
 * as long as the part is on screen, to grow and shrink a shape by. It stays at 0 when motion is reduced.
 */
export function useBeat(period = BEAT): SharedValue<number> {
  const { reduced } = useMotion();
  const beat = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    beat.set(-1);
    beat.set(withRepeat(withTiming(1, { duration: period / 2, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => {
      cancelAnimation(beat);
      beat.set(0);
    };
  }, [beat, period, reduced]);
  return beat;
}
