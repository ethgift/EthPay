import { useSyncExternalStore } from 'react';

import { getSettingsStore } from '@/store/settings';

/**
 * D54: the owner of a PIN that is easy to guess (chosen before such PINs were refused, audit L1) is asked once,
 * after unlocking with it, whether to change it. The lock screen raises this; the home screen asks. Only that a
 * question is due is kept, in memory: never the PIN.
 */
let due = false;
/** Answered, and the phone is too full to keep that: not asked again in this run of the app, only at the next start (audit A4-J183). */
let closed = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export const weakPinNotice = {
  /** After an unlock with a weak PIN: ask, unless asked before. */
  raise(): void {
    if (due || closed || getSettingsStore().get('weakPinAsked')) return;
    due = true;
    tell();
  },
  /** Answered either way: never asked again (the PIN can still be changed in Settings). */
  answered(): void {
    try {
      getSettingsStore().set('weakPinAsked', true);
    } catch {
      closed = true;
    }
    due = false;
    tell();
  },
  /** The passcode is gone (the phone's own lock opens EthPay): nothing to ask, now; one chosen later is not weak. */
  drop(): void {
    due = false;
    tell();
  },
  get: (): boolean => due,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useWeakPinNotice(): boolean {
  return useSyncExternalStore(weakPinNotice.subscribe, weakPinNotice.get, weakPinNotice.get);
}
