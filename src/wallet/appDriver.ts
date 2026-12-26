import { getDatabase } from '@/store/db/database';
import { memoryDriver, sqliteDriver, type KeyValueDriver } from '@/store/settings';

let driver: KeyValueDriver | null = null;
let persists = false;

/** The app database's key-value table (memory if it could not be opened). */
export function appDriver(): KeyValueDriver {
  if (!driver) {
    try {
      driver = sqliteDriver(getDatabase());
      persists = true;
    } catch {
      driver = memoryDriver();
    }
  }
  return driver;
}

/** False when the database could not be opened and data lasts only this session. */
export function driverPersists(): boolean {
  appDriver();
  return persists;
}
