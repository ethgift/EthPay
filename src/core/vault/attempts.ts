/**
 * Wrong-PIN limit (screen 1-3): the first 3 mistakes are free; the 4th starts a one-minute wait, and every
 * further mistake makes it four times longer (4 min, 16 min, …), up to one day (D53). A correct PIN resets
 * the count.
 *
 * A wait is measured on the monotonic clock of this run of the app, which setting the phone's clock does not
 * move: setting it forward does not end a wait, setting it back does not stretch one (audit L1, L2). In
 * another run (the app or the phone was started again) that clock starts over, so the wait is counted again
 * from its full length: never shorter, and at most one wait lost to the owner.
 */
export type Clock = {
  /** The phone's clock (Date.now): only for records written before waits were measured this way. */
  wall: number;
  /** Which run of the monotonic clock `mono` belongs to. */
  boot: string;
  /** Milliseconds on the monotonic clock. */
  mono: number;
};

export type Wait = { boot: string; startMono: number; ms: number };

export type AttemptState = {
  failures: number;
  /** By the phone's clock; kept so that older app versions reading the record still wait. */
  lockedUntil: number;
  wait?: Wait;
};

export const FREE_ATTEMPTS = 3;
export const FIRST_WAIT_MS = 60_000;
export const GROWTH = 4;
export const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

export const NO_FAILURES: AttemptState = { failures: 0, lockedUntil: 0 };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** The wait that `failures` mistakes earn (0 while they are free). */
export function waitFor(failures: number): number {
  return failures <= FREE_ATTEMPTS ? 0 : Math.min(FIRST_WAIT_MS * GROWTH ** (failures - FREE_ATTEMPTS - 1), MAX_WAIT_MS);
}

export function afterFailure(state: AttemptState, c: Clock): AttemptState {
  const failures = state.failures + 1;
  const ms = waitFor(failures);
  if (!ms) return { failures, lockedUntil: 0 };
  return { failures, lockedUntil: c.wall + ms, wait: { boot: c.boot, startMono: c.mono, ms } };
}

/** Milliseconds left before the next try is allowed (0 = may try now); never more than MAX_WAIT_MS. */
export function waitRemaining(state: AttemptState, c: Clock): number {
  const w = state.wait;
  if (w && w.boot === c.boot) return clamp(w.ms - (c.mono - w.startMono), 0, Math.min(w.ms, MAX_WAIT_MS));
  // Another run: from the start (the vault writes it down again for this run, see `onThisRun`).
  if (w) return clamp(w.ms, 0, MAX_WAIT_MS);
  // A record from before: by the phone's clock, but never longer than any wait the rules make (L2).
  return clamp(state.lockedUntil - c.wall, 0, MAX_WAIT_MS);
}

/**
 * The record as it should be kept on this run: a wait from another run starts again now, at its full length;
 * a wait from a record written before is moved onto the monotonic clock with what is left of it (at most
 * MAX_WAIT_MS); a wait that is over is dropped (the count stays). Returns the same object when nothing changes.
 */
export function onThisRun(state: AttemptState, c: Clock): AttemptState {
  const w = state.wait;
  if (w && w.boot === c.boot) {
    return waitRemaining(state, c) > 0 ? state : { failures: state.failures, lockedUntil: 0 };
  }
  const left = waitRemaining(state, c);
  if (!left) return state.lockedUntil || w ? { failures: state.failures, lockedUntil: 0 } : state;
  return { failures: state.failures, lockedUntil: c.wall + left, wait: { boot: c.boot, startMono: c.mono, ms: left } };
}

function parseWait(v: unknown): Wait | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { boot, startMono, ms } = v as Partial<Wait>;
  if (typeof boot !== 'string' || !Number.isFinite(startMono) || !Number.isFinite(ms) || (ms as number) < 0) return undefined;
  return { boot, startMono: startMono as number, ms: ms as number };
}

export function parseAttempts(raw: string | null, c: Clock): AttemptState {
  if (!raw) return NO_FAILURES;
  try {
    const v = JSON.parse(raw) as Partial<AttemptState>;
    const failures = Number.isInteger(v.failures) && (v.failures as number) >= 0 ? (v.failures as number) : 0;
    const lockedUntil = Number.isFinite(v.lockedUntil) ? (v.lockedUntil as number) : 0;
    const wait = parseWait(v.wait);
    return wait ? { failures, lockedUntil, wait } : { failures, lockedUntil };
  } catch {
    // A damaged record must not reset the limit: treat it as already over it.
    return { failures: FREE_ATTEMPTS + 1, lockedUntil: c.wall + FIRST_WAIT_MS, wait: { boot: c.boot, startMono: c.mono, ms: FIRST_WAIT_MS } };
  }
}
