import { useSyncExternalStore } from 'react';

import type { KeyValueDriver } from './settings/drivers';

export type JsonStore<T> = {
  get(): T;
  update(fn: (v: T) => T): T;
  subscribe(listener: () => void): () => void;
};

/**
 * One JSON value under one key of the settings table, parsed (and so
 * validated) once on load, then kept in memory. For small lists only.
 */
export function createJsonStore<T>(driver: KeyValueDriver, key: string, parse: (raw: string | null) => T): JsonStore<T> {
  let value = parse(driver.get(key));
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    update(fn) {
      const next = fn(value);
      driver.set(key, JSON.stringify(next, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
      value = next;
      listeners.forEach((l) => l());
      return value;
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export function useJsonStore<T>(store: JsonStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
