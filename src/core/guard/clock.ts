import EthpayGuard from '../../../modules/ethpay-guard';

import { parseStamp, type Stamp } from './stamp';

/**
 * The clock the PIN wait, the auto-lock and the 24-hour window share (docs/security/fixes, D93; audit M1, M3, L2).
 *
 * `monotonicNow`: milliseconds that setting the phone's date or time does not move, and an id of where they are
 * counted from (a different id means the count started again, so two readings with different ids cannot be
 * compared). From modules/ethpay-guard: since the phone started, sleep included, the id naming that start; such a
 * reading may be saved and compared in a later run of the app.
 *
 * Without the module (Jest, the web, a build made before it was added) a weaker stand-in: this run of the app's own
 * `performance.now()`, with an id made when it started. It holds within one run only, and on a phone it stops
 * while the phone sleeps; measured against it, time away looks shorter than it was, and `gap` sees the phone's
 * clock run ahead of it: an auto-lock then locks, as if the clock had been moved.
 *
 * `lastLeave`: the moment the app last left the screen, as the native module took it on the main thread, numbered
 * (Android, builds made after 2026-12-12). The JS thread may get to the 'background' event much later, when a site
 * keeps it busy; the auto-lock counts from this moment then (audit A2-L58). Elsewhere there is none.
 */
export type ClockSource = {
  wall: () => number;
  mono: () => { boot: string; ms: number };
  /** The native record as it comes; lastLeave() checks it. */
  leave?: () => unknown;
};

const RUN = `r${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

function nativeSource(): ClockSource | null {
  const m = EthpayGuard;
  if (!m) return null;
  const s: ClockSource = { wall: () => Date.now(), mono: () => m.monotonicNow() };
  if (typeof m.lastLeave === 'function') s.leave = m.lastLeave.bind(m);
  return s;
}

const fallback: ClockSource = { wall: () => Date.now(), mono: () => ({ boot: RUN, ms: performance.now() }) };
const native = nativeSource();
let source: ClockSource = native ?? fallback;

/** Whether the native clock is there (it counts sleep and outlives a run of the app). */
export const clockIsStrong = native !== null;

export function monotonicNow(): { boot: string; ms: number } {
  return source.mono();
}

export type { Stamp } from './stamp';

export function clockNow(): Stamp {
  const m = source.mono();
  return { wall: source.wall(), boot: m.boot, ms: m.ms };
}

/** clockNow, or null when the clock could not be read (callers then lock, or ask). */
export function safeClockNow(): Stamp | null {
  try {
    const s = clockNow();
    return Number.isFinite(s.wall) && Number.isFinite(s.ms) ? s : null;
  } catch {
    return null;
  }
}

/** The last leave the native module took, with its number; null when there is none, it is malformed or unreadable. */
export function lastLeave(): (Stamp & { n: number }) | null {
  try {
    const v: unknown = source.leave?.();
    const s = parseStamp(v);
    if (!s) return null;
    const n = (v as { n?: unknown }).n;
    return typeof n === 'number' && Number.isFinite(n) ? { ...s, n } : null;
  } catch {
    return null;
  }
}

/** clockNow, or when it cannot be read a moment by the phone's clock alone (compared as from another start). */
export function clockNowOrWall(): Stamp {
  return safeClockNow() ?? { wall: Date.now(), boot: '', ms: 0 };
}

/** Calls `f` when the phone's date or time is set. Without the native module, never (the gap still shows it). */
export function onClockSet(f: () => void): () => void {
  const m = EthpayGuard;
  if (!m) return () => {};
  const sub = m.addListener('onClockSet', f);
  return () => sub.remove();
}

/** For tests: puts another clock in place (null puts the app's own back). */
export function setClockSource(s: ClockSource | null): void {
  source = s ?? native ?? fallback;
}
