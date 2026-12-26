import { act, render } from '@testing-library/react-native';

import { StayAwake } from '../StayAwake';

/** Whether the screen is kept on: the keep-awake hook counts while it is mounted. */
const mockAwake = { on: 0 };
jest.mock('expo-keep-awake', () => ({
  useKeepAwake: () => {
    jest.requireActual<typeof import('react')>('react').useEffect(() => {
      mockAwake.on += 1;
      return () => {
        mockAwake.on -= 1;
      };
    }, []);
  },
}));

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  mockAwake.on = 0;
});
afterEach(() => jest.useRealTimers());

describe('the screen kept on while a payment is waited for (audit A2-L71, D147)', () => {
  it('stays on until the limit, then lets the screen go dark', async () => {
    const view = await render(<StayAwake until={1_000_000 + 5 * 60_000} />);
    expect(mockAwake.on).toBe(1);
    await act(async () => {
      jest.advanceTimersByTime(5 * 60_000 - 5_000);
    });
    expect(mockAwake.on).toBe(1);
    await act(async () => {
      jest.advanceTimersByTime(5_000);
    });
    expect(mockAwake.on).toBe(0);
    await view.unmount();
    expect(mockAwake.on).toBe(0);
  });

  it('a later limit keeps it on again; a limit passed keeps nothing on', async () => {
    const view = await render(<StayAwake until={1_000_000 + 10_000} />);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(mockAwake.on).toBe(0);
    await view.rerender(<StayAwake until={Date.now() + 5 * 60_000} />);
    await act(async () => {});
    expect(mockAwake.on).toBe(1);
    await view.rerender(<StayAwake until={Date.now() - 1} />);
    await act(async () => {});
    expect(mockAwake.on).toBe(0);
  });

  it('going off the screen lets it go', async () => {
    const view = await render(<StayAwake until={1_000_000 + 60_000} />);
    expect(mockAwake.on).toBe(1);
    await view.unmount();
    expect(mockAwake.on).toBe(0);
  });
});
