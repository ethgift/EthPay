/** The scroll that follows the field typed in, on an iPhone: what is measured, and when. */
import { act, renderHook } from '@testing-library/react-native';
import { PixelRatio, Platform, TextInput } from 'react-native';

import { useFieldInView } from '../useFieldInView';

/** A scroll view of 700 with a bar of 90 over its top; its content, and two inputs of 44 in it. */
let at = 0;
const scrollTo = jest.fn(({ y }: { y: number }) => (at = y));
const box = (y: () => number, h: number) => ({ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, y(), 390, h) });
const refs = { scroller: { current: { scrollTo, ...box(() => 0, 700) } }, origin: { current: box(() => -at, 0) as never } };
const input = (top: number) => box(() => top - at, 44);

const open = () =>
  renderHook(({ bottom }: { bottom: number }) => useFieldInView({ ...refs, covered: { top: 90, bottom }, animated: false }), { initialProps: { bottom: 0 } });
const holds = (top: number) => jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(input(top) as never);

beforeEach(() => {
  at = 0;
  scrollTo.mockClear();
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(1);
});
afterEach(() => jest.restoreAllMocks());

it('goes to the field once there is room for it, on to the next field, and back once the keyboard has gone', async () => {
  const { result, rerender } = await open();
  holds(450);
  await act(async () => {
    result.current.onContentSizeChange(390, 720);
    result.current.onFocus();
  });
  // No keyboard yet: it can be seen.
  expect(scrollTo).not.toHaveBeenCalled();
  await rerender({ bottom: 300 });
  await act(async () => result.current.onContentSizeChange(390, 1020));
  // 450 + 44, and 98 under it: at the 400 above the keyboard.
  expect(at).toBe(192);
  holds(560);
  await act(async () => {
    result.current.onBlur();
    result.current.onFocus();
  });
  expect(at).toBe(302);
  await act(async () => result.current.onBlur());
  await rerender({ bottom: 0 });
  await act(async () => result.current.onContentSizeChange(390, 720));
  expect(at).toBe(20);
  // From then on the scroll is the finger's again.
  at = 60;
  await act(async () => result.current.onContentSizeChange(390, 725));
  expect(at).toBe(60);
});

it('leaves Android to itself', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { result, rerender } = await open();
  holds(450);
  await rerender({ bottom: 300 });
  await act(async () => {
    result.current.onFocus();
    result.current.onContentSizeChange(390, 1020);
  });
  expect(scrollTo).not.toHaveBeenCalled();
});
