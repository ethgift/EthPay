/** The vault's record: in the phone's secure storage whenever there is a wallet. */
export const VAULT_META = 'vault.meta';

/**
 * The two places of the data key while EthPay opens with the phone's own lock (docs/DEVICE_LOCK.md 1):
 * - `device`: behind Face ID / a fingerprint or the phone's passcode, for reading; writing asks nothing. The phone deletes
 *   it with its screen lock.
 * - `spare`: the same key, read without asking, for when the phone deleted the other (1.4) or it does not open (1.5). In
 *   use only then, and never there while the app has a passcode of its own.
 */
export type Place = 'device' | 'spare';

export type ItemOptions = {
  biometric?: boolean;
  place?: Place;
  /** `device`: the prompt takes Face ID / a fingerprint only, not the phone's passcode (4.2; Android). */
  biometricOnly?: boolean;
  prompt?: string;
};

/**
 * Where the vault keeps its (already encrypted) blobs. The app uses the OS
 * secure storage (Keychain / Keystore); tests use the in-memory one.
 *
 * `biometric: true` stores the value behind a biometric prompt: reading it
 * asks for Face ID / fingerprint, and the OS throws the value away if the
 * enrolled biometrics change. A read then returns null.
 *
 * A read that throws says nothing about what is kept: only null means there is none (audit A4-M9).
 */
export type SecretStorage = {
  get(key: string, opts?: ItemOptions): Promise<string | null>;
  set(key: string, value: string, opts?: ItemOptions): Promise<void>;
  delete(key: string, opts?: ItemOptions): Promise<void>;
  /**
   * Erases every value that is not behind the biometric prompt, whatever its name: for when the phone lost the key they
   * are encrypted with, and the owner starts over (audit A4-M9). Only where that can happen (Android).
   */
  forget?(): Promise<void>;
  /** What the places need. Not there in a build without the patch of expo-secure-store: it cannot use the phone's lock. */
  places?: {
    /**
     * Whether the value can still be opened, without asking: 'gone' only when the phone said that it, or the key it was
     * encrypted with, is not there. Throws when the phone did not say.
     */
    probe(key: string, place: Place): Promise<'present' | 'gone'>;
    /** Removes the value, and on Android the key it was encrypted with, so that nothing left in the file can be opened. */
    clear(key: string, place: Place): Promise<void>;
    /** A read of `device` threw this: whether its prompt was closed (the owner, the phone, too many tries) or not shown. */
    closed(error: unknown): boolean;
    /**
     * It threw this: whether the phone only said that nobody passed it, too many tries among them (iPhone says no more).
     * Taken for a closed prompt, but not without end: the key itself may be what it does not take (docs/DEVICE_LOCK.md 1.5).
     */
    notPassed?(error: unknown): boolean;
  };
};

export function memoryStorage(): SecretStorage & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async set(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
    places: {
      probe: async (key) => (map.has(key) ? 'present' : 'gone'),
      clear: async (key) => void map.delete(key),
      closed: () => false,
    },
    dump() {
      return Object.fromEntries(map);
    },
  };
}
