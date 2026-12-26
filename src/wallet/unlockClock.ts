import { safeClockNow, type Stamp } from '@/core/guard/clock';
import { gap } from '@/core/guard/stamp';

/**
 * When the wallet was unlocked, on the clock nobody can set; null while locked. The WalletProvider sets it.
 *
 * If the phone's clock was set since then (audit M3: forward, in split screen, to empty the 24-hour window), or
 * the clock cannot be read, the window is not trusted and every send asks for the PIN until the next unlock. The
 * PIN sheet does not say why (D84).
 */
let unlockedAt: Stamp | null = null;

export function markUnlocked(at: Stamp | null): void {
  unlockedAt = at;
}

/** The moment to measure the 24-hour window from, or null when the window cannot be trusted now. */
export function trustedNow(): Stamp | null {
  const now = safeClockNow();
  if (!now || !unlockedAt) return null;
  const g = gap(unlockedAt, now);
  return g.moved || g.rebooted ? null : now;
}
