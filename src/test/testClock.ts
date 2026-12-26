import { screen } from '@testing-library/react-native';

import { setClockSource } from '@/core/guard/clock';

/** What the phone does as soon as it draws a request sheet: says that its content is laid out (Jest lays nothing out). */
function layOutRequest(): void {
  let boxes: { props: Record<string, unknown> }[] = [];
  try {
    boxes = screen.queryAllByTestId('request-box', { includeHiddenElements: true });
  } catch {
    // Nothing is rendered in this test.
  }
  for (const box of boxes) (box.props.onLayout as () => void)();
}

/**
 * A monotonic clock the test moves (core/guard/clock): `later(ms)` lets that much time pass, for what waits on it
 * (the request sheet's buttons take a tap only once what they show has been on screen for some time, audit L25). With
 * `frozen`, the phone's screen stands still meanwhile: what was rendered since is not laid out (audit A4-I6). Call at
 * the top of a describe or a file; the app's own clock is put back after each test.
 */
export function testClock(): { later: (ms?: number, opts?: { frozen?: boolean }) => void } {
  const c = { ms: 1_000_000 };
  beforeEach(() => setClockSource({ wall: () => Date.now(), mono: () => ({ boot: 'test', ms: c.ms }) }));
  afterEach(() => setClockSource(null));
  return {
    later: (ms = 1_000, { frozen = false } = {}) => {
      if (!frozen) layOutRequest();
      c.ms += ms;
    },
  };
}
