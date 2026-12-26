import { useCallback, useEffect, useRef, type ReactElement } from 'react';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

/**
 * A swipe to the left across its child goes on to the next step of a flow
 * (docs/SCREENS.md 共通ルール). Only leftward drags are taken; up-and-down
 * drags are left to scrolling, and rightward ones to the system's own
 * "back". The child must be one view.
 *
 * `onNext` comes and goes as the step is filled in; the wrapper itself
 * stays, so what is inside (a field being typed in, its keyboard) is not
 * built again when it does. Without `onNext` a swipe does nothing.
 *
 * A swipe that starts at the very edge of the screen never reaches this:
 * Android's gesture navigation takes it as "back", from either edge.
 */
export function SwipeNext({ onNext, children }: { onNext?: () => void; children: ReactElement }) {
  const latest = useRef(onNext);
  useEffect(() => {
    latest.current = onNext;
  });
  const run = useCallback(() => latest.current?.(), []);
  const swipe = usePanGesture({
    activeOffsetX: -20,
    failOffsetY: [-15, 15],
    onDeactivate: (e) => {
      if (e.translationX < -60) scheduleOnRN(run);
    },
  });
  return <GestureDetector gesture={swipe}>{children}</GestureDetector>;
}
