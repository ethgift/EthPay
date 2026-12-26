import { useEffect, useState } from 'react';

import { movedHere, type ProtectedStore } from './protectedStores';

/**
 * For a signed value found changed outside the app with nothing in it for the owner to look at one by one: said on this
 * visit to the screen, and today's value saved, so that it is not said again (audit A4, C306). A red notice that never
 * goes is not read any more when it matters. `when`: whether that is so here. 'moved': the value came from another
 * iPhone (C259).
 */
export function useTamperOnce<T>(store: ProtectedStore<T>, label: Parameters<typeof movedHere>[0], when = true): 'changed' | 'moved' | null {
  const [how] = useState(() => (when && store.tampered() ? (movedHere(label) ? ('moved' as const) : ('changed' as const)) : null));
  useEffect(() => {
    if (!how || !store.tampered()) return;
    try {
      store.update((v) => v);
    } catch {
      // The phone is full: said again the next time.
    }
  }, [how, store]);
  return how;
}
