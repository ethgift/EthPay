import { useMemo } from 'react';
import { useReducedMotion, type WithTimingConfig } from 'react-native-reanimated';

/**
 * Motion settings for the current device. When the user turns on
 * "Reduce Motion" (iOS) / "Remove animations" (Android), every part jumps to
 * its end state and looping animations stay still (docs/SCREENS.md).
 *
 * The returned helpers keep their identity from render to render (they only
 * change with the setting), so they are safe in effect dependencies: an
 * effect that starts an animation must not start it again on every render.
 */
export function useMotion() {
  const reduced = useReducedMotion();
  return useMemo(
    () => ({
      reduced,
      /** Duration to use for a timing animation: 0 when motion is reduced. */
      ms: (duration: number) => (reduced ? 0 : duration),
      timing: (duration: number, config: Omit<WithTimingConfig, 'duration'> = {}): WithTimingConfig => ({
        ...config,
        duration: reduced ? 0 : duration,
      }),
    }),
    [reduced],
  );
}
