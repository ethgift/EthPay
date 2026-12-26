import { useSyncExternalStore } from 'react';

import { getShopsStore, movedHere } from './protectedStores';

/**
 * What was found changed outside the app in the owner's shops and registers, as the notices on the screens say it
 * (audit A4-I49):
 * - `held`: this one failed its own check (with no id: at least one did). Its coupon and 「手数料はお店」 were taken out
 *   and it was locked (strictShop); it waits for the owner's look, in its settings.
 * - `moved`: the same, only that nobody edited it: it came from another iPhone, whose key is not here (audit A4, C259).
 * - `list`: only the list itself is not as it was saved (one taken out, or an older list put back). Every one still on
 *   it passed its own check: nothing was stopped, but one may be missing.
 * While one is held, that is what is said, there and in the list; the others say nothing.
 */
export type ShopTamper = 'held' | 'moved' | 'list' | null;

export function shopTamper(id?: string): ShopTamper {
  const store = getShopsStore();
  const held = store.held();
  if (id === undefined ? held.length > 0 : held.includes(id)) return movedHere('shops.v1') ? 'moved' : 'held';
  return store.tampered() && !held.length ? 'list' : null;
}

const subscribe = (tell: () => void) => getShopsStore().subscribe(tell);

/**
 * The same, drawn again as soon as the store tells: the owner's look at a held register (release) changes nothing in
 * the list of shops, so a screen that only listens to that (useShops) kept the red notice after it.
 */
export function useShopTamper(id?: string): ShopTamper {
  const read = () => shopTamper(id);
  return useSyncExternalStore(subscribe, read, read);
}
