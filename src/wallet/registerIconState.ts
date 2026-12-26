import { useSyncExternalStore } from 'react';

import { isRegisterIconUri } from '@/core/shop/registerIcon';
import type { KeyValueDriver } from '@/store/settings';

/**
 * The icons of the owner's レジ (core/shop/registerIcon.ts), one per
 * register, in the app's database, as the pictures of added tokens are
 * (tokenIconState). Apart from the signed list of shops (protectedStores):
 * an icon decides nothing about money, and a picture in every signed save
 * of the list would make each save heavy. A value that is not an icon this
 * app wrote is not shown.
 *
 * Kept on this phone only: never sent, never in a backup (registers are not
 * in one either).
 */
const INDEX = 'registerIcon.v1.index';
const key = (id: string) => `registerIcon.v1:${id}`;

const cache = new Map<string, string | null>();
const listeners = new Set<() => void>();

/**
 * Where the icons are kept. The app hands this over once at start
 * (app/_layout.tsx); until then, and in tests that do not, there are none
 * and setting one keeps nothing.
 */
let storage: (() => KeyValueDriver) | null = null;
export function provideRegisterIconStorage(driver: (() => KeyValueDriver) | null) {
  storage = driver;
  cache.clear();
  listeners.forEach((l) => l());
}

function index(d: KeyValueDriver): string[] {
  try {
    const v: unknown = JSON.parse(d.get(INDEX) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** A register's icon, or null when it has none. */
export function registerIcon(id: string | null | undefined): string | null {
  if (!id || !storage) return null;
  if (!cache.has(id)) {
    const raw = storage().get(key(id));
    cache.set(id, isRegisterIconUri(raw) ? raw : null);
  }
  return cache.get(id) ?? null;
}

/** Gives a register its icon (an icon from pickRegisterIcon), or takes it away with null. */
export function setRegisterIcon(id: string, icon: string | null) {
  if (!storage) return;
  const d = storage();
  const ids = index(d).filter((x) => x !== id);
  if (icon !== null) {
    if (!isRegisterIconUri(icon)) throw new Error('not an icon');
    d.set(key(id), icon);
    ids.push(id);
  } else d.delete(key(id));
  d.set(INDEX, JSON.stringify(ids));
  cache.set(id, icon);
  listeners.forEach((l) => l());
}

/**
 * Takes away the icons of registers that are no longer on the list (one removed, or dropped from a changed list). On a
 * phone with no room, at a later look: it is called as the list is drawn, and must not end that (audit A4-J221).
 */
export function keepRegisterIcons(ids: readonly string[]) {
  if (!storage) return;
  const d = storage();
  const keep = new Set(ids);
  const kept = index(d);
  const gone = kept.filter((x) => !keep.has(x));
  if (!gone.length) return;
  try {
    for (const id of gone) {
      d.delete(key(id));
      cache.set(id, null);
    }
    d.set(INDEX, JSON.stringify(kept.filter((x) => keep.has(x))));
  } catch {
    return;
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** A register's icon, kept up to date. */
export function useRegisterIcon(id: string | null | undefined): string | null {
  return useSyncExternalStore(
    subscribe,
    () => registerIcon(id),
    () => registerIcon(id),
  );
}
