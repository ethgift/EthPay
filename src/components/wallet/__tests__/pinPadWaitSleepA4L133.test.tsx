/**
 * Audit A4-L133 (C361): the PIN pad counted the wait on a clock that stands still while the phone sleeps, the vault on
 * one that does not. After a sleep the pad still said 「あと 2 時間」 and took no digit, though the vault would have.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { setClockSource } from '@/core/guard/clock';
import { renderWithTheme } from '@/test/render';

import { PinPad, type PinResult } from '../PinPad';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));

const MIN = 60_000;
// The guard's clock (sleep counted), moved by the test; performance.now() hardly moves meanwhile, as in a sleep.
const phone = { ms: 5_000, unreadable: false };
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  Object.assign(phone, { ms: 5_000, unreadable: false });
  setClockSource({
    wall: () => Date.now(),
    mono: () => {
      if (phone.unreadable) throw new Error('no clock');
      return { boot: 'phone', ms: phone.ms };
    },
  });
});
afterEach(() => {
  jest.useRealTimers();
  setClockSource(null);
});

const tick = (ms = 600) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const type = async (pin: string) => {
  for (const d of pin) await act(async () => void fireEvent.press(screen.getByRole('button', { name: d })));
  await tick();
};

it('a wait from before: a sleep counts, and at its end the pad takes the PIN', async () => {
  const onSubmit = jest.fn(async (): Promise<PinResult> => ({ kind: 'clear' }));
  await renderWithTheme(<PinPad title="暗証番号" onSubmit={onSubmit} initialWaitMs={120 * MIN} />);
  expect(screen.getByText('あと 2 時間')).toBeTruthy();
  phone.ms += 110 * MIN;
  await tick();
  expect(screen.getByText('あと 10 分')).toBeTruthy();
  await type('135790');
  expect(onSubmit).not.toHaveBeenCalled();
  phone.ms += 11 * MIN;
  await tick();
  expect(screen.queryByText(/あと/)).toBeNull();
  await type('135790');
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it('a wait the vault gives for a wrong PIN is counted the same way', async () => {
  const onSubmit = jest.fn(async (): Promise<PinResult> => ({ kind: 'wait', ms: 16 * MIN }));
  await renderWithTheme(<PinPad title="暗証番号" onSubmit={onSubmit} />);
  await type('111111');
  expect(screen.getByText('あと 16 分')).toBeTruthy();
  phone.ms += 17 * MIN;
  await tick();
  expect(screen.queryByText(/あと/)).toBeNull();
  await type('135790');
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

it('a clock that cannot be read: no wait is shown, and the vault decides', async () => {
  const onSubmit = jest.fn(async (): Promise<PinResult> => ({ kind: 'wait', ms: 16 * MIN }));
  await renderWithTheme(<PinPad title="暗証番号" onSubmit={onSubmit} initialWaitMs={16 * MIN} />);
  phone.unreadable = true;
  await tick();
  expect(screen.queryByText(/あと/)).toBeNull();
  await type('111111');
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/あと/)).toBeNull();
  await type('111111');
  expect(onSubmit).toHaveBeenCalledTimes(2);
});
