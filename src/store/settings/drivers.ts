import type { SqlDatabase } from '../db/types';
import { DataUnreadable } from '../db/unreadable';

/** Synchronous key-value storage under the settings store. */
export type KeyValueDriver = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
};

/** Stores settings in the `settings` table (see db/migrations.ts). */
export function sqliteDriver(db: SqlDatabase, now: () => number = Date.now): KeyValueDriver {
  return {
    get(key) {
      try {
        return db.getFirstSync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
      } catch {
        // A damaged file: not the same as nothing saved (audit A4-L28).
        throw new DataUnreadable();
      }
    },
    set(key, value) {
      db.runSync(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        key,
        value,
        now(),
      );
    },
    delete(key) {
      db.runSync('DELETE FROM settings WHERE key = ?', key);
    },
  };
}

/** In-memory driver for tests and as a fallback. */
export function memoryDriver(initial: Record<string, string> = {}): KeyValueDriver {
  const map = new Map(Object.entries(initial));
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    delete: (key) => void map.delete(key),
  };
}
