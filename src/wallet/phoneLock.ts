import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { screenLock } from '@/core/guard/screenLock';
import { secureStorage } from '@/core/vault/secureStorage';

/**
 * Whether the phone's own lock can keep the wallet's key (docs/DEVICE_LOCK.md 5.1, 5.2): it has a screen lock, and this
 * build can use it. A phone that does not say is asked again; if it never says, the answer is no: a passcode of the app's
 * own is then set, which is the safe side.
 */
export function phoneKeepsKey(): boolean {
  if (Platform.OS === 'web' || !secureStorage.places) return false;
  for (let i = 0; i < 3; i++) {
    const lock = screenLock();
    if (lock !== 'unknown') return lock === 'set';
  }
  return false;
}

/** The same for a screen, asked again each time the app is back: the owner may have been in the phone's settings. */
export function usePhoneKeepsKey(): boolean {
  const [keeps, setKeeps] = useState(phoneKeepsKey);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setKeeps(phoneKeepsKey()));
    return () => sub.remove();
  }, []);
  return keeps;
}
