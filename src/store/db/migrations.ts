import type { SqlDatabase } from './types';

/**
 * Schema changes, applied in order. Entry `i` moves the database from
 * `PRAGMA user_version = i` to `i + 1`. Never edit an entry that has shipped;
 * add a new one instead.
 *
 * Secrets (the secret words, private keys, API keys) never go here. They live
 * in SecureStore (docs/PLAN.md「データの形」).
 */
export const migrations: string[] = [
  // 1: key-value settings (theme, biometrics, auto-lock).
  `CREATE TABLE IF NOT EXISTS settings (
     key TEXT PRIMARY KEY NOT NULL,
     value TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );`,
];

export const SCHEMA_VERSION = migrations.length;

/** Brings the database up to SCHEMA_VERSION. Returns the version it started from. */
export function migrate(db: SqlDatabase): number {
  const row = db.getFirstSync<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  if (from > SCHEMA_VERSION) {
    throw new Error(`Database version ${from} is newer than this app (${SCHEMA_VERSION})`);
  }
  for (let v = from; v < SCHEMA_VERSION; v++) {
    db.withTransactionSync(() => {
      db.execSync(migrations[v]);
      // PRAGMA does not accept bound parameters; `v + 1` is a trusted integer.
      db.execSync(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return from;
}
