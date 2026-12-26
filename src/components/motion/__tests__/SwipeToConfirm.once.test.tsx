/**
 * Audit A4-L50 and A4-L51: one swipe confirms once, also when a second touch ends before the next draw or is cut off
 * by it; and a touch the phone takes away (CANCELLED, FAILED) decides nothing, wherever the knob is.
 */
import { act, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { renderWithTheme } from '@/test/render';
import { layOutSwipe } from '@/test/swipe';

import { SwipeToConfirm } from '../SwipeToConfirm';

const LABEL = 'スワイプで送る';
const onConfirm = jest.fn();
let mockReset: ((k: number) => void) | null = null;
function Host() {
  const [key, setKey] = useState(1);
  useEffect(() => {
    mockReset = setKey;
  }, []);
  return <SwipeToConfirm label={LABEL} assistPrompt="1 ETH を送金します。" onConfirm={onConfirm} resetKey={key} />;
}

/** A finger on the knob that moves it by `by` points; how it ends. (340 wide: the knob travels 268.) */
const touch = (by: number, end: State = State.END) =>
  fireGestureHandler(getByGestureTestId(`swipe:${LABEL}`), [
    { state: State.BEGAN, translationX: 0 },
    { state: State.ACTIVE, translationX: 8 },
    { state: State.ACTIVE, translationX: by },
    { state: end, translationX: by },
  ]);

beforeEach(async () => {
  onConfirm.mockClear();
  await renderWithTheme(<Host />);
  await layOutSwipe(LABEL);
});

it('two releases at the end before the next draw confirm once', async () => {
  await act(async () => {
    touch(400);
    touch(10);
    touch(400, State.CANCELLED);
  });
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('after a reset it confirms again', async () => {
  await act(async () => touch(400));
  await act(async () => mockReset!(2));
  await act(async () => touch(400));
  expect(onConfirm).toHaveBeenCalledTimes(2);
});

it.each([
  ['CANCELLED', State.CANCELLED],
  ['FAILED', State.FAILED],
])('a touch taken away past the mark (%s) decides nothing, and the knob can be swiped again', async (_n, end) => {
  await act(async () => touch(260, end));
  expect(onConfirm).not.toHaveBeenCalled();
  await act(async () => touch(400));
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('a release before the mark decides nothing', async () => {
  await act(async () => touch(120));
  expect(onConfirm).not.toHaveBeenCalled();
});

it('J33: the words of the bar are made smaller with large text, on two lines at most, and never cut; the bar stays as high', async () => {
  const words = screen.getByText(LABEL);
  expect(words.props).toMatchObject({ numberOfLines: 2, adjustsFontSizeToFit: true });
  expect(StyleSheet.flatten(words.props.style)).toMatchObject({ flexShrink: 1 });
  expect(StyleSheet.flatten(screen.getByLabelText(LABEL).props.style)).toMatchObject({ height: 72 });
});
