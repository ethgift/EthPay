import { useSyncExternalStore } from 'react';

import { getSettingsStore, useSetting } from '@/store/settings';

import { driverPersists } from './appDriver';
import { consume } from './authGate';
import { getLockStore, integrityLoaded, movedHere } from './protectedStores';

/**
 * How long after leaving the app it locks, in seconds. Kept signed where the database is kept (lock.v1, D134, audit
 * A2-L43): before the integrity key is loaded nothing is open, and it is 0. Without the database nothing outlives the
 * start: the setting in memory, as before.
 */
export function autoLockSeconds(): number {
  if (!driverPersists()) return getSettingsStore().get('autoLockSeconds');
  return integrityLoaded() ? getLockStore().get().autoLockSeconds : 0;
}

/** Whether `next` leaves the app unlocked longer than now. */
export function isLongerAutoLock(next: number): boolean {
  return next > autoLockSeconds();
}

/**
 * Sets how long after leaving the app it locks. Longer needs authorize(…, 'autolock.longer') (audit L32): it widens
 * the time an unattended phone stays open. Shorter asks nothing.
 */
export function setAutoLockSeconds(next: number): void {
  if (isLongerAutoLock(next)) consume('autolock.longer');
  if (driverPersists()) getLockStore().update(() => ({ autoLockSeconds: next }));
  else getSettingsStore().set('autoLockSeconds', next);
}

/**
 * Once after the auto-lock time was found changed outside the app and put back to 「すぐ」 (D134): the settings
 * say so under the row, that once. Saving 「すぐ」 signed ends it. 'moved': it came from another iPhone (C259).
 */
export function takeAutoLockNotice(): 'changed' | 'moved' | null {
  if (!driverPersists() || !integrityLoaded()) return null;
  const s = getLockStore();
  if (!s.tampered()) return null;
  const how = movedHere('lock.v1') ? 'moved' : 'changed';
  try {
    s.update(() => ({ autoLockSeconds: 0 }));
  } catch {
    // The phone is full: said again the next time.
  }
  return how;
}

const noSubscribe = () => () => {};

/** The auto-lock time, kept up to date (the settings row). */
export function useAutoLockSeconds(): number {
  const [plain] = useSetting('autoLockSeconds');
  const signed = driverPersists() && integrityLoaded() ? getLockStore() : null;
  const v = useSyncExternalStore(signed ? signed.subscribe : noSubscribe, () => signed?.get().autoLockSeconds ?? null);
  return v ?? (driverPersists() ? 0 : plain);
}
