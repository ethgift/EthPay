/**
 * A4-I30 (docs/security/AUDIT_2026-12-23.md), the sheet's own part: a sheet on its way down (0.35 s) is no longer up.
 * A finger on its handle then took hold of it again, its way out never ended, and its empty window stayed over the
 * screen, which could not be pressed; and the phone's Back asked it to close a second time.
 */
import { act, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { renderWithTheme } from '@/test/render';
import { ThemeProvider } from '@/theme';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

// The way down takes 0.35 s of a clock the test moves, however busy the machine is.
beforeEach(() => void jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }));
afterEach(() => void jest.useRealTimers());
const later = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const onClose = jest.fn();
const onClosed = jest.fn();
const sheet = (visible: boolean) => (
  <ThemeProvider>
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <Text>中身</Text>
    </BottomSheet>
  </ThemeProvider>
);

type Json = { props: Record<string, unknown>; children: (Json | string)[] | null };
/** The sheet's window, as the phone's Back finds it. */
const windowOf = (n: Json | string | (Json | string)[] | null): Json | null => {
  if (!n || typeof n === 'string') return null;
  if (Array.isArray(n)) return n.map(windowOf).find(Boolean) ?? null;
  return typeof n.props.onRequestClose === 'function' ? n : windowOf(n.children);
};
const back = () => act(async () => void (windowOf(screen.toJSON() as never)?.props.onRequestClose as () => void)());
/** The sheet, at its place. (Drawn once before: renderWithTheme has a provider of its own round the first tree.) */
const shownSheet = async () => {
  const view = await renderWithTheme(sheet(false));
  await view.rerender(sheet(true));
  await later(1000);
  return view;
};
/** A finger pulls the handle down `to` points and lets go. */
const pull = (to: number) =>
  act(async () => {
    fireGestureHandler(getByGestureTestId('sheet-handle'), [
      { state: State.BEGAN, translationY: 0 },
      { state: State.ACTIVE, translationY: to / 2 },
      { state: State.ACTIVE, translationY: to },
      { state: State.END, translationY: to },
    ]);
  });

beforeEach(() => {
  onClose.mockClear();
  onClosed.mockClear();
});

it('while it is up, its handle and Back ask to close it, as before', async () => {
  await shownSheet();
  await pull(40);
  expect(onClose).not.toHaveBeenCalled();
  await pull(200);
  expect(onClose).toHaveBeenCalledTimes(1);
  await back();
  expect(onClose).toHaveBeenCalledTimes(2);
});

it.each([40, 200])('a finger on the handle (%s points) while it goes down does not keep its window up', async (to) => {
  const view = await shownSheet();
  await view.rerender(sheet(false));
  await later(100);
  expect(windowOf(screen.toJSON() as never)).toBeTruthy();
  await pull(to);
  expect(onClose).not.toHaveBeenCalled();
  await later(1000);
  expect(onClosed).toHaveBeenCalledTimes(1);
  expect(windowOf(screen.toJSON() as never)).toBeNull();
});

it('Back while it goes down is not a second no', async () => {
  const view = await shownSheet();
  await view.rerender(sheet(false));
  await later(100);
  expect(windowOf(screen.toJSON() as never)).toBeTruthy();
  await back();
  expect(onClose).not.toHaveBeenCalled();
  await later(1000);
  expect(onClosed).toHaveBeenCalledTimes(1);
});
