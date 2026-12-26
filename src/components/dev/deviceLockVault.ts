// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { makeSecureStorage } from '@/core/vault/secureStorage';
import type { SecretStorage } from '@/core/vault/storage';
import { Vault, type Secret } from '@/core/vault/vault';

/**
 * The vaults of the ★ checks (docs/DEVICE_LOCK.md 10.4): the real code and the phone's real key store, but places of
 * their own. Nothing here can reach the wallet's: every service has a name that the app itself never uses.
 */
const services = (name: string) => ({
  plain: `ethpay.${name}.plain`,
  biometric: `ethpay.${name}.biometric`,
  device: `ethpay.${name}.device`,
  spare: `ethpay.${name}.spare`,
});

export const CHECK_SERVICES = { main: services('check'), other: services('check4') };

/** A made-up value, the same everywhere: it opens nothing and nobody's money is on it. */
export const CHECK_SECRET: Secret = { kind: 'privateKey', hex: `${'00'.repeat(31)}01` };
export const CHECK_ID = 'check';
/** The passcode of the throwaway vault, once it has one. Shown on the screen. */
export const CHECK_PIN = '482913';

/** What the phone said, in its own words, when it refused to hand the key out. No key is in it: an error has none. */
let refusal: string | null = null;
export function takeRefusal(): string | null {
  const said = refusal;
  refusal = null;
  return said;
}
/** `storage`, with the words of a refused read of the key kept for the record: the vault only says what it takes them for. */
export function listened(storage: SecretStorage): SecretStorage {
  const get: SecretStorage['get'] = async (key, o) => {
    try {
      return await storage.get(key, o);
    } catch (e) {
      if (o?.place === 'device') {
        const { code, message } = e as { code?: string; message?: string };
        refusal = `${code ? `${code} ` : ''}${(message ?? String(e)).slice(0, 300)}`;
      }
      throw e;
    }
  };
  // By way of the prototype: `places` is a getter, asked again each time.
  return Object.assign(Object.create(storage) as SecretStorage, { get });
}

const mainStorage = listened(makeSecureStorage(CHECK_SERVICES.main));
/** ★4, iPhone: the other way to keep the key. No spare after the first opening, so that what opens is that key alone. */
const otherStorage = listened(makeSecureStorage(CHECK_SERVICES.other, { deviceClass: 'unlocked' }));

export const CHECKS = {
  main: { storage: mainStorage, vault: new Vault({ storage: mainStorage }) },
  other: { storage: otherStorage, vault: new Vault({ storage: otherStorage, keepSpare: false }) },
};
