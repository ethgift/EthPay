/**
 * How often one site may put a question in front of the owner (browser-links.md 0-3; D72): three refusals within
 * a minute stop its questions for a minute, then twice as long each time, ten minutes at most. Kept in memory
 * only; times are monotonic milliseconds.
 */
export type Gate = { refusals: number[]; until: number; strikes: number };
export const REFUSALS = 3;
export const WINDOW = 60_000;
export const PAUSE = 60_000;
export const MAX_PAUSE = 600_000;

export function mayAsk(g: Gate | undefined, now: number): boolean {
  return !g || now >= g.until;
}

export function refused(g: Gate | undefined, now: number): Gate {
  const r = [...(g?.refusals ?? []).filter((t) => now - t < WINDOW), now];
  if (r.length < REFUSALS) return { refusals: r, until: g?.until ?? 0, strikes: g?.strikes ?? 0 };
  const strikes = (g?.strikes ?? 0) + 1;
  return { refusals: [], until: now + Math.min(PAUSE * 2 ** (strikes - 1), MAX_PAUSE), strikes };
}

export const approved = (g: Gate | undefined): Gate | undefined => (g ? { ...g, refusals: [] } : g);
