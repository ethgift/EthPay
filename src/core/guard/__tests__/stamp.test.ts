import { gap, parseStamp, SKEW_MS, type Stamp } from '../stamp';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
const at = (wall: number, ms: number, boot = 'a1'): Stamp => ({ wall, boot, ms });
const from = at(T0, 1_000_000);

describe('gap: time between two moments (one clock for the PIN wait, the auto-lock and the window)', () => {
  it('on one start: the monotonic clock alone, whatever the phone\'s clock says', () => {
    expect(gap(from, at(T0 - 24 * HOUR, from.ms + 3 * HOUR))).toEqual({ ms: 3 * HOUR, moved: true, rebooted: false });
    expect(gap(from, at(T0 + 25 * HOUR, from.ms + MIN))).toEqual({ ms: MIN, moved: true, rebooted: false });
  });

  it('the network setting the time by seconds is not "moved"', () => {
    expect(gap(from, at(T0 + HOUR + 5_000, from.ms + HOUR)).moved).toBe(false);
    expect(gap(from, at(T0 + HOUR + SKEW_MS + 1, from.ms + HOUR)).moved).toBe(true);
  });

  it('across a new start: the phone\'s clock, never negative', () => {
    expect(gap(from, at(T0 + 2 * HOUR, 10, 'a2'))).toEqual({ ms: 2 * HOUR, moved: false, rebooted: true });
    expect(gap(from, at(T0 - HOUR, 10, 'a2')).ms).toBe(0);
    // The count went back on the same id (an id that could not be read is ''): a new start too.
    expect(gap(at(T0, 5_000, ''), at(T0 + HOUR, 10, '')).rebooted).toBe(true);
  });
});

describe('parseStamp', () => {
  it('reads three numbers\' worth and nothing else', () => {
    expect(parseStamp({ wall: 1, boot: 'a1', ms: 2 })).toEqual({ wall: 1, boot: 'a1', ms: 2 });
    expect(parseStamp({ wall: 1, boot: 'a1', ms: -1 })).toBeUndefined();
    expect(parseStamp({ wall: 'x', boot: 'a1', ms: 2 })).toBeUndefined();
    expect(parseStamp({ wall: 1, boot: 3, ms: 2 })).toBeUndefined();
    expect(parseStamp(null)).toBeUndefined();
  });
});
