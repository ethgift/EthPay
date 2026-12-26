import { useSyncExternalStore } from 'react';

import { getDatabase } from '../db/database';
import { memoryDriver, sqliteDriver } from './drivers';
import { createSettingsStore, type SettingsStore } from './store';
import type { SettingKey, Settings } from './schema';

export * from './drivers';
export * from './schema';
export * from './store';

let store: SettingsStore | null = null;

/** The app's settings store, backed by SQLite. */
export function getSettingsStore(): SettingsStore {
  if (store) return store;
  try {
    store = createSettingsStore(sqliteDriver(getDatabase()));
  } catch (error) {
    // Opening the database should not stop the app from starting. Settings
    // then last only for this session. Log without any user data.
    console.warn('Settings storage is unavailable; using memory.', error instanceof Error ? error.message : '');
    store = createSettingsStore(memoryDriver());
  }
  return store;
}

/** Reads one setting and re-renders when it changes. */
export function useSetting<K extends SettingKey>(key: K): [Settings[K], (value: Settings[K]) => void] {
  const s = getSettingsStore();
  const value = useSyncExternalStore(s.subscribe, () => s.get(key), () => s.get(key));
  return [value, (next) => s.set(key, next)];
}
