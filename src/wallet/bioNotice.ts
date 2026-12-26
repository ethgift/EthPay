import { useSyncExternalStore } from 'react';

import { getSettingsStore, useSetting } from '@/store/settings';

/**
 * The phone dropped EthPay's biometric key, because its fingerprints or faces changed: said once on Home
 * (BioChangedSheet). The setting `bioInvalidated` keeps that it is still to be said.
 */
let closed = false;
const listeners = new Set<() => void>();
const close = (now: boolean) => {
  closed = now;
  listeners.forEach((l) => l());
};

export const bioNotice = {
  /** The key was lost (again): said, also when the notice of an earlier loss was closed on a full phone (audit A4-J206). */
  raise(): void {
    close(false);
    getSettingsStore().set('bioInvalidated', true);
  },
  /** Biometric unlock is on again: nothing to say until the next loss. */
  over(): void {
    getSettingsStore().set('bioInvalidated', false);
    close(false);
  },
  /** Closes the notice. On a phone too full to keep that, for this loss and this run of the app only (audit A4-J183). */
  answered(): void {
    try {
      bioNotice.over();
    } catch {
      close(true);
    }
  },
};

/** Whether the notice is due (the one-time sheets after it wait for it). */
export function useBioNotice(): boolean {
  const [changed] = useSetting('bioInvalidated');
  const gone = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => closed,
    () => closed,
  );
  return changed && !gone;
}
