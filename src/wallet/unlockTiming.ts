import { isDevelopmentBuild } from '@/core/guard/devBuild';

/**
 * Timing of an unlock, from the PIN typed (or Face ID / the fingerprint passed) to the home screen's first frame
 * (docs/TECH.md: ロック解除からホームまで). Development builds only (isDevelopmentBuild): each step's name and the
 * milliseconds since the unlock began go to the log as `PERF unlock <step> +<ms>ms`, read with
 * `adb logcat -s ReactNativeJS`. Nothing else is ever written: no PIN, no key, no address, no amount.
 *
 * While an unlock is being timed, a stall of the JavaScript thread (a timer that came more than STALL_MS late) is
 * logged too, with the step it came after, so the time can be told apart: work that holds the thread, or a wait.
 */

const STALL_MS = 200;
const TICK_MS = 50;
/** An unlock whose home never drew (the app left) stops being timed after this. */
const GIVE_UP_MS = 60_000;

const now = (): number => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

let start: number | null = null;
let last = '';
let ticker: ReturnType<typeof setInterval> | null = null;
let tick = 0;
let enabled: boolean | null = null;

function on(): boolean {
  // Not under Jest (whose __DEV__ is true): the tests turn it on themselves.
  if (enabled === null) enabled = process.env.NODE_ENV !== 'test' && isDevelopmentBuild();
  return enabled;
}

function log(step: string): void {
  if (start === null) return;
  // Step names and durations only (the rule for timing logs).
  console.log(`PERF unlock ${step} +${Math.round(now() - start)}ms`);
}

function stopTicker(): void {
  if (ticker !== null) clearInterval(ticker);
  ticker = null;
}

/** The unlock begins: the PIN was typed, or Face ID / the fingerprint is asked. */
export function unlockTimingStart(step: string): void {
  if (!on()) return;
  stopTicker();
  start = now();
  last = step;
  log(step);
  tick = now();
  ticker = setInterval(() => {
    const at = now();
    const late = at - tick - TICK_MS;
    tick = at;
    if (late > STALL_MS) log(`stall ${Math.round(late)}ms after ${last}`);
    if (start !== null && at - start > GIVE_UP_MS) unlockTimingEnd('given-up');
  }, TICK_MS);
}

/** A step of the unlock, if one is being timed. */
export function unlockMark(step: string): void {
  if (start === null) return;
  last = step;
  log(step);
}

/** How long stalls are still logged after the home screen has drawn (ms): work that comes right after it shows too. */
const TAIL_MS = 3000;

/** The home screen has drawn: marked, and the timing ends a moment later (TAIL_MS). */
export function unlockHomeDrawn(): void {
  if (start === null) return;
  unlockMark('home-drawn');
  const at = start;
  setTimeout(() => {
    // Not one begun since.
    if (start === at) unlockTimingEnd('tail-end');
  }, TAIL_MS);
}

/** The last step: the unlock is no longer timed. */
export function unlockTimingEnd(step: string): void {
  if (start === null) return;
  unlockMark(step);
  start = null;
  stopTicker();
}

/** Whether an unlock is being timed now (for marks that cost something to take). */
export function unlockTiming(): boolean {
  return start !== null;
}

/** For tests. */
export function resetUnlockTiming(force?: boolean): void {
  stopTicker();
  start = null;
  last = '';
  enabled = force ?? null;
}

