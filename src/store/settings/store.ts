import type { KeyValueDriver } from './drivers';
import { decodeSetting, encodeSetting, settingKeys, type SettingKey, type Settings } from './schema';

type Listener = (settings: Settings) => void;

export type SettingsStore = {
  get<K extends SettingKey>(key: K): Settings[K];
  getAll(): Settings;
  set<K extends SettingKey>(key: K, value: Settings[K]): void;
  /** Puts a setting back to its default. */
  reset(key: SettingKey): void;
  subscribe(listener: Listener): () => void;
};

/**
 * Typed settings on top of a key-value driver. Reads are cached; writes go
 * straight to storage so they survive a restart.
 */
export function createSettingsStore(driver: KeyValueDriver): SettingsStore {
  const listeners = new Set<Listener>();
  let cache: Settings | null = null;

  // One that cannot be read is at its default: the first screen, which says that the data cannot be read, is drawn with
  // the theme and the language from here (audit A4-L28). None of these guards money: those are signed (protectedStores).
  const read = (key: SettingKey): string | null => {
    try {
      return driver.get(key);
    } catch {
      return null;
    }
  };

  const load = (): Settings => {
    if (cache) return cache;
    const next = {} as Record<SettingKey, unknown>;
    for (const key of settingKeys) next[key] = decodeSetting(key, read(key));
    cache = next as Settings;
    return cache;
  };

  const emit = () => {
    const snapshot = load();
    for (const l of listeners) l(snapshot);
  };

  return {
    get: (key) => load()[key],
    getAll: load,
    set(key, value) {
      driver.set(key, encodeSetting(key, value));
      cache = { ...load(), [key]: value };
      emit();
    },
    reset(key) {
      // Nothing stored: nothing changes, and nobody is told. getLockStore resets 'autoLockSeconds' on every start, the
      // first time it is built, which can be while a screen renders (Settings): telling then made React warn of a
      // component updated while another rendered (device check 2026-12-13, red toast in dev builds).
      if (driver.get(key) === null) return;
      driver.delete(key);
      cache = null;
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
