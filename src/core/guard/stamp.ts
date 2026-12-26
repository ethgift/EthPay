/**
 * Moments and the time between them, measured on the clock nobody can set (see ./clock.ts). Only arithmetic here,
 * so that the rules that use it (the 24-hour window, the auto-lock) can be tested with any moments.
 */

/** A moment: the phone's clock (for showing, and for a record from another start) and the clock nobody can set. */
export type Stamp = { wall: number; boot: string; ms: number };

/**
 * How far the phone's clock may drift from the monotonic one before it counts as moved. The network's own time
 * setting moves it by seconds; setting it by hand to win time moves it by minutes or more.
 */
export const SKEW_MS = 60_000;

export type Gap = {
  /** Milliseconds that really went by (never negative). */
  ms: number;
  /** The phone's clock was set in between (it ran more than SKEW_MS apart from the monotonic one). */
  moved: boolean;
  /** The count started again in between (the phone, or without the native clock the app, was started again). */
  rebooted: boolean;
};

/**
 * The time from `from` to `to`. On one count of the monotonic clock, that clock alone. Across a new start (another
 * id, or the count went back) only the phone's clock is left (D88); a time it says is negative is 0.
 */
export function gap(from: Stamp, to: Stamp): Gap {
  if (from.boot === to.boot && to.ms >= from.ms) {
    const ms = to.ms - from.ms;
    return { ms, moved: Math.abs(to.wall - from.wall - ms) > SKEW_MS, rebooted: false };
  }
  return { ms: Math.max(0, to.wall - from.wall), moved: false, rebooted: true };
}

/** A saved moment read back: three numbers' worth, or nothing. */
export function parseStamp(v: unknown): Stamp | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { wall, boot, ms } = v as Partial<Stamp>;
  if (!Number.isFinite(wall) || typeof boot !== 'string' || boot.length > 80 || !Number.isFinite(ms) || (ms as number) < 0) return undefined;
  return { wall: wall as number, boot, ms: ms as number };
}
