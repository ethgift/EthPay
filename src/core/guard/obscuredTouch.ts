import { useSyncExternalStore } from 'react';

import EthpayGuard from '../../../modules/ethpay-guard';

/**
 * A touch the app's window threw away because another app's window was drawn over it (audit L34): below Android 12,
 * while a request sheet, the PIN sheet, the secret words or the send confirmation is open (protect.ts). The owner is
 * told for a few seconds after each one (ObscuredTouchNotice), so a screen that does not answer is not a mystery.
 * Builds made before 2026-12-11 do not tell; protect.ts then keeps such windows off only from Android 12.
 */
export const OBSCURED_SHOWN_MS = 4000;

let shown = false;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
let native: { remove(): void } | null = null;

function set(next: boolean) {
  if (shown === next) return;
  shown = next;
  for (const l of [...listeners]) l();
}

/** One touch was thrown away: said now, and for a few seconds after the last one. */
export function noticeObscuredTouch(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    set(false);
  }, OBSCURED_SHOWN_MS);
  set(true);
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (!native && typeof EthpayGuard?.reportsObscuredTouches === 'function') {
    try {
      native = EthpayGuard.addListener('onObscuredTouch', noticeObscuredTouch);
    } catch {
      native = null;
    }
  }
  return () => {
    listeners.delete(l);
    if (!listeners.size && native) {
      native.remove();
      native = null;
    }
  };
}

/** True for a few seconds after a touch was thrown away. */
export function useObscuredTouch(): boolean {
  return useSyncExternalStore(subscribe, () => shown, () => false);
}

/** For tests. */
export function resetObscuredTouch(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  set(false);
}
