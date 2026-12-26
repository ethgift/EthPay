import type { ItemOptions, SecretStorage } from '@/core/vault/storage';
import { STORAGE_FULL_CODE } from '@/core/vault/storageFull';

/**
 * A phone for the tests of the device lock (docs/DEVICE_LOCK.md): its key store, its screen lock and its prompt. For
 * jest.mock of '@/core/vault/secureStorage' (storage), '@/core/guard/screenLock' (lock) and '@/core/guard/ownerConfirm'.
 */
const items = new Map<string, string>();

export const phone = {
  lock: 'set' as 'set' | 'none' | 'unknown',
  /** What the owner does at the prompt; 'stuck': passes it, and the key does not open. */
  answer: 'yes' as 'yes' | 'cancel' | 'stuck',
  /** Heard while the prompt is up, before its answer. */
  up: async () => {},
  /** The prompts for a key, with whether each took a biometric only. */
  prompts: [] as { prompt?: string; biometricOnly: boolean }[],
  /** The phone's own questions (confirmOwner). */
  questions: 0,
  /** Each write of a key fails; 'full': for want of free space. */
  broken: false as boolean | 'full',
  has: (key: string) => items.has(key),
  reset() {
    items.clear();
    phone.lock = 'set';
    phone.answer = 'yes';
    phone.up = async () => {};
    phone.prompts = [];
    phone.questions = 0;
    phone.broken = false;
  },
  /** The owner takes the screen lock off: the phone erases what is behind it. */
  dropLock() {
    phone.lock = 'none';
    items.delete('vault.device');
    items.delete('vault.bio');
  },
  dropSpare: () => void items.delete('vault.spare'),
};

class Closed extends Error {}

async function ask(o?: ItemOptions) {
  if (o?.place !== 'device' && !o?.biometric) return;
  if (phone.lock !== 'set') throw new Error('No screen lock.');
  phone.prompts.push({ prompt: o.prompt, biometricOnly: !!o.biometricOnly });
  await phone.up();
  if (phone.answer === 'cancel') throw new Closed('closed');
  if (phone.answer === 'stuck') throw new Error('did not open');
}

export const secureStorage: SecretStorage = {
  async get(key, o) {
    if (items.has(key)) await ask(o);
    return items.get(key) ?? null;
  },
  async set(key, value, o) {
    if (phone.broken) throw Object.assign(new Error('not kept'), phone.broken === 'full' ? { code: STORAGE_FULL_CODE } : {});
    if (o?.biometric) await ask(o);
    items.set(key, value);
  },
  async delete(key) {
    items.delete(key);
  },
  places: {
    probe: async (key) => (items.has(key) ? 'present' : 'gone'),
    clear: async (key) => void items.delete(key),
    closed: (e) => e instanceof Closed,
  },
};

export const screenLock = () => phone.lock;
export const openScreenLockSettings = async () => false;
export async function confirmOwner(): Promise<boolean> {
  phone.questions++;
  await phone.up();
  return phone.lock === 'set' && phone.answer !== 'cancel';
}
