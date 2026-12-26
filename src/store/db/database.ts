import { openDatabaseAsync, openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { migrate } from './migrations';

const DATABASE_NAME = 'ethpay.db';

let db: SQLiteDatabase | null = null;

/**
 * Call once before anything reads settings. On Android and iOS this does
 * nothing extra. On web the SQLite worker loads asynchronously, and the
 * synchronous API only works after one `openDatabaseAsync()` has finished.
 */
export async function prepareDatabase(): Promise<void> {
  if (process.env.EXPO_OS === 'web') {
    await openDatabaseAsync(DATABASE_NAME);
  }
  getDatabase();
}

/**
 * Opens the settings database once and migrates it. Synchronous so the theme
 * can be read before the first frame (no light/dark flash).
 */
export function getDatabase(): SQLiteDatabase {
  if (db) return db;
  const opened = openDatabaseSync(DATABASE_NAME);
  opened.execSync('PRAGMA journal_mode = WAL');
  migrate(opened);
  db = opened;
  return db;
}
