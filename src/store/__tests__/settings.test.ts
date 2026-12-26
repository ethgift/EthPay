import { migrate, SCHEMA_VERSION } from '../db/migrations';
import type { SqlDatabase } from '../db/types';
import { memoryDriver, sqliteDriver } from '../settings/drivers';
import { decodeSetting, defaultSettings, encodeSetting } from '../settings/schema';
import { createSettingsStore } from '../settings/store';

/** Minimal fake of the SQLite calls the migrations make. */
function fakeDb(version = 0) {
  const executed: string[] = [];
  let userVersion = version;
  const db: SqlDatabase = {
    execSync(sql) {
      executed.push(sql);
      const m = /PRAGMA user_version = (\d+)/.exec(sql);
      if (m) userVersion = Number(m[1]);
    },
    getFirstSync: <T,>() => ({ user_version: userVersion }) as T,
    runSync: jest.fn(),
    withTransactionSync: (task) => task(),
  };
  return { db, executed, version: () => userVersion };
}

describe('migrate', () => {
  it('creates the schema on a new database', () => {
    const f = fakeDb(0);
    expect(migrate(f.db)).toBe(0);
    expect(f.version()).toBe(SCHEMA_VERSION);
    expect(f.executed.some((s) => s.includes('CREATE TABLE IF NOT EXISTS settings'))).toBe(true);
  });

  it('does nothing when already up to date', () => {
    const f = fakeDb(SCHEMA_VERSION);
    migrate(f.db);
    expect(f.executed).toHaveLength(0);
  });

  it('refuses a database from a newer app version', () => {
    expect(() => migrate(fakeDb(SCHEMA_VERSION + 1).db)).toThrow(/newer/);
  });
});

describe('setting values', () => {
  it('falls back to the default for missing, broken or unknown values', () => {
    expect(decodeSetting('theme', null)).toBe(defaultSettings.theme);
    expect(decodeSetting('theme', '{oops')).toBe(defaultSettings.theme);
    expect(decodeSetting('theme', '"sepia"')).toBe(defaultSettings.theme);
    expect(decodeSetting('autoLockSeconds', '7')).toBe(defaultSettings.autoLockSeconds);
    expect(decodeSetting('theme', '"dark"')).toBe('dark');
    expect(decodeSetting('biometrics', 'false')).toBe(false);
  });

  it('rejects invalid values on write', () => {
    // @ts-expect-error -- checking the runtime guard
    expect(() => encodeSetting('theme', 'sepia')).toThrow();
  });
});

describe('createSettingsStore', () => {
  it('returns defaults, saves changes and notifies listeners', () => {
    const driver = memoryDriver();
    const store = createSettingsStore(driver);
    const listener = jest.fn();
    store.subscribe(listener);

    expect(store.getAll()).toEqual(defaultSettings);
    store.set('theme', 'dark');
    expect(store.get('theme')).toBe('dark');
    expect(driver.get('theme')).toBe('"dark"');
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }));
  });

  it('keeps settings across a restart (a new store on the same storage)', () => {
    const driver = memoryDriver();
    createSettingsStore(driver).set('biometrics', false);
    createSettingsStore(driver).set('autoLockSeconds', 300);
    const restarted = createSettingsStore(driver);
    expect(restarted.get('biometrics')).toBe(false);
    expect(restarted.get('autoLockSeconds')).toBe(300);
  });

  it('resets a setting to its default', () => {
    const store = createSettingsStore(memoryDriver({ theme: '"light"' }));
    expect(store.get('theme')).toBe('light');
    store.reset('theme');
    expect(store.get('theme')).toBe(defaultSettings.theme);
  });

  it('a reset of a setting not stored tells nobody (device check 2026-12-13: a warning on every start in Settings)', () => {
    const store = createSettingsStore(memoryDriver({ theme: '"light"' }));
    const heard = jest.fn();
    store.subscribe(heard);
    store.reset('autoLockSeconds');
    expect(heard).not.toHaveBeenCalled();
    expect(store.get('autoLockSeconds')).toBe(defaultSettings.autoLockSeconds);
    // One that is stored is still taken away, and told.
    store.reset('theme');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get('theme')).toBe(defaultSettings.theme);
  });
});

describe('sqliteDriver', () => {
  it('uses bound parameters for every value', () => {
    const runSync = jest.fn();
    const getFirstSync = jest.fn().mockReturnValue({ value: '"dark"' });
    const db = { execSync: jest.fn(), getFirstSync, runSync, withTransactionSync: jest.fn() } as unknown as SqlDatabase;
    const driver = sqliteDriver(db, () => 1000);

    expect(driver.get('theme')).toBe('"dark"');
    expect(getFirstSync).toHaveBeenCalledWith('SELECT value FROM settings WHERE key = ?', 'theme');

    driver.set('theme', '"light"');
    expect(runSync).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT(key)'), 'theme', '"light"', 1000);

    driver.delete('theme');
    expect(runSync).toHaveBeenLastCalledWith('DELETE FROM settings WHERE key = ?', 'theme');
  });
});
