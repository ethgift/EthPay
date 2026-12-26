import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { DataUnreadable } from './unreadable';

/**
 * That this install of the app has a wallet, kept in a file of its own beside ethpay.db (audit A4-L27). Both go when the
 * app is removed, and the Keychain does not (iOS): a vault with neither mark was left by an earlier install. With this
 * one alone, ethpay.db was lost or made anew, and the vault is the owner's.
 */
const NAME = 'install.db';

function open(): SQLiteDatabase {
  const db = openDatabaseSync(NAME);
  db.execSync('CREATE TABLE IF NOT EXISTS mark (name TEXT PRIMARY KEY NOT NULL)');
  return db;
}

/** Throws when it could not be read: that is not "no mark". */
export function installMarked(): boolean {
  try {
    const db = open();
    try {
      return db.getFirstSync("SELECT name FROM mark WHERE name = 'install'") !== null;
    } finally {
      db.closeSync();
    }
  } catch {
    throw new DataUnreadable();
  }
}

/** False when it could not be written: tried again at the next start. */
export function markInstall(): boolean {
  try {
    const db = open();
    try {
      db.runSync("INSERT OR IGNORE INTO mark (name) VALUES ('install')");
    } finally {
      db.closeSync();
    }
    return true;
  } catch {
    return false;
  }
}
