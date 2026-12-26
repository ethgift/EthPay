import { act, fireEvent, screen } from '@testing-library/react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

/** Whether Jest's modern fake timers are on (@sinonjs/fake-timers marks its setTimeout with its clock). */
const fakeTimersOn = () => 'clock' in (globalThis.setTimeout as unknown as object);

/**
 * Lays a SwipeToConfirm's track out (340 wide), and with `armMs` lets a swipe that waits before it takes a finger
 * (its armDelayMs, audit M17) wait that long, on fake timers (the test's own if they are on).
 */
export async function layOutSwipe(label: string | RegExp, armMs = 0): Promise<void> {
  const track = screen.getByLabelText(label);
  const own = armMs > 0 && !fakeTimersOn();
  if (own) jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  try {
    await act(async () => {
      fireEvent(track, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 340, height: 72 } } });
    });
    if (armMs > 0) {
      await act(async () => {
        jest.advanceTimersByTime(armMs);
      });
    }
  } finally {
    if (own) jest.useRealTimers();
  }
}

/**
 * Swipes a SwipeToConfirm with a finger: lays the track out (layOutSwipe, with `armMs`), then drags its knob `to`
 * points (all the way by default).
 * (The screen reader's double tap is another way, behind パスワード認証: see SwipeToConfirm.a11y.test.tsx.)
 */
export async function swipeToConfirm(label: string, opts: { to?: number; armMs?: number } = {}): Promise<void> {
  const to = opts.to ?? 400;
  await layOutSwipe(label, opts.armMs);
  await act(async () => {
    fireGestureHandler(getByGestureTestId(`swipe:${label}`), [
      { state: State.BEGAN, translationX: 0 },
      { state: State.ACTIVE, translationX: 20 },
      { state: State.ACTIVE, translationX: to },
      { state: State.END, translationX: to },
    ]);
  });
}
