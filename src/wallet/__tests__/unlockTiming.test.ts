/**
 * The timing of an unlock (docs/TECH.md: ロック解除からホームまで): development builds only, and only step names and
 * milliseconds in the log.
 */
import { resetUnlockTiming, unlockHomeDrawn, unlockMark, unlockTiming, unlockTimingEnd, unlockTimingStart } from '../unlockTiming';

let log: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  resetUnlockTiming();
  log.mockRestore();
  jest.useRealTimers();
});

const lines = () => log.mock.calls.map((c) => String(c[0]));

it('logs nothing outside a development build', () => {
  resetUnlockTiming(false);
  unlockTimingStart('pin-typed');
  unlockMark('pin-checked');
  unlockHomeDrawn();
  jest.advanceTimersByTime(10_000);
  expect(unlockTiming()).toBe(false);
  expect(log).not.toHaveBeenCalled();
});

it('logs each step with the time since the unlock began, and nothing else', () => {
  resetUnlockTiming(true);
  unlockTimingStart('pin-typed');
  unlockMark('pin-checked');
  unlockMark('opened');
  unlockHomeDrawn();
  expect(unlockTiming()).toBe(true);
  // A moment after the home screen drew, the timing ends.
  jest.advanceTimersByTime(3000);
  expect(unlockTiming()).toBe(false);
  unlockMark('late');
  const said = lines();
  expect(said.map((l) => l.replace(/\+\d+ms$/, '+Nms'))).toEqual([
    'PERF unlock pin-typed +Nms',
    'PERF unlock pin-checked +Nms',
    'PERF unlock opened +Nms',
    'PERF unlock home-drawn +Nms',
    'PERF unlock tail-end +Nms',
  ]);
  for (const l of said) expect(l).toMatch(/^PERF unlock [a-z-]+ \+\d+ms$/);
});

it('says when the thread was held, after which step', () => {
  resetUnlockTiming(true);
  let now = 0;
  const clock = jest.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    unlockTimingStart('pin-typed');
    unlockMark('opened');
    // The next tick comes 900 ms late.
    now += 950;
    jest.advanceTimersByTime(50);
    expect(lines().some((l) => /^PERF unlock stall 900ms after opened \+950ms$/.test(l))).toBe(true);
  } finally {
    clock.mockRestore();
    unlockTimingEnd('done');
  }
});
