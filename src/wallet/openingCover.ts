import { useSyncExternalStore } from 'react';

/**
 * The cover between the lock screen and the home screen's first frame (docs/SCREENS.md 1-3, docs/TECH.md: ロック解除から
 * ホームまで). The lock screen goes in the same frame as the wallet opens; the home screen is drawn after, and on a slow
 * phone that takes a moment, which was a black screen (the owner's report of 2026-12-17). The cover stands there
 * instead, on the lock screen's ground: raised by the lock screen as it opens the wallet, dropped by the home screen
 * once it has drawn (or by any other screen of the wallet the app goes to first, or after MAX_COVER_MS).
 *
 * It shows nothing of the wallet and asks nothing: the wallet is already open under it.
 *
 * Opened with the PIN, the wallet opens as soon as the vault has accepted it (audit A2-L36's first fix), and the
 * cover plays the done ring the lock screen played before (2026-12-18): the home screen is drawn under it while the
 * ring plays, not after. The cover then stands at least as long as the ring (RING_MS), so the ring is seen whole.
 */

/** Longest the cover stands, whatever happens (ms). A timer: it fires late while the JavaScript thread is busy. */
export const MAX_COVER_MS = 8000;

/** How long the done ring plays (ms): as long as PinPad shows it before its onDone. */
export const RING_MS = 650;

const now = (): number => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

let up = false;
/** When the cover was raised with the done ring (performance.now()), or null: raised without it. */
let ringAt: number | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let dropTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

function clearTimers(): void {
  if (timer !== null) clearTimeout(timer);
  if (dropTimer !== null) clearTimeout(dropTimer);
  timer = null;
  dropTimer = null;
}

export const openingCover = {
  /**
   * The wallet opens from the lock screen: the cover stands until the home screen has drawn. `ring`: opened with the
   * PIN, so the cover plays the done ring (Face ID and the fingerprint have no ring).
   */
  raise(opts?: { ring?: boolean }): void {
    clearTimers();
    timer = setTimeout(() => openingCover.drop(), MAX_COVER_MS);
    ringAt = opts?.ring ? now() : null;
    if (up) return;
    up = true;
    changed();
  },
  /** The home screen has drawn: the cover goes, once the done ring has played whole (RING_MS). */
  homeDrawn(): void {
    if (!up) return;
    const left = ringAt === null ? 0 : RING_MS - (now() - ringAt);
    if (left <= 0) {
      openingCover.drop();
      return;
    }
    if (dropTimer !== null) clearTimeout(dropTimer);
    dropTimer = setTimeout(() => openingCover.drop(), left);
  },
  /** The cover is no longer wanted: it goes now. */
  drop(): void {
    clearTimers();
    ringAt = null;
    if (!up) return;
    up = false;
    changed();
  },
  get: (): boolean => up,
  /** Whether the cover stands with the done ring (raised with `ring`). */
  ring: (): boolean => up && ringAt !== null,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** Whether the cover stands now. */
export function useOpeningCover(): boolean {
  return useSyncExternalStore(openingCover.subscribe, openingCover.get, openingCover.get);
}
