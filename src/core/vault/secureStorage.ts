import { requireOptionalNativeModule } from 'expo';
import * as SecureStore from 'expo-secure-store';

import type { ItemOptions, Place, SecretStorage } from './storage';

/**
 * SecretStorage on the OS keystore (iOS Keychain, Android Keystore-encrypted
 * preferences). Everything is THIS_DEVICE_ONLY so it never leaves the phone
 * in an iCloud/device-transfer backup; the SecureStore config plugin already
 * keeps it out of Android Auto Backup.
 *
 * Biometric items use their own keychainService: SecureStore needs a freshly
 * generated key for requireAuthentication and cannot share one with
 * non-authenticated items. So do the two places of the phone's own lock (docs/DEVICE_LOCK.md 1.4, 3.2).
 */

/** The options patches/expo-secure-store+58.0.3.patch adds; the package's own JS hands them on as they are. */
type Options = SecureStore.SecureStoreOptions & {
  authenticationPolicy?: 'deviceOwner';
  biometricOnly?: boolean;
  unlockedDeviceRequired?: boolean;
};

/** The functions the patch adds (audit A4-M9, docs/DEVICE_LOCK.md 2.2); the package's own JS has none for them. */
type Patched = {
  forgetUnauthenticatedValuesAsync?: (options: Options) => Promise<void>;
  probeValueAsync?: (key: string, options: Options) => Promise<string>;
  /** Android. */
  forgetServiceAsync?: (options: Options) => Promise<void>;
};

/**
 * What the module says when the prompt was closed or could not be shown now; its texts are its own, in English on every
 * phone (Android: AuthenticationPrompt.kt, AuthenticationHelper.kt; iPhone: SecureStoreExceptions.swift). Code 5 is
 * Android's own cancel, as when the app is left. Everything else is taken for a key that does not open, which opens
 * nothing by itself (docs/DEVICE_LOCK.md 1.5).
 */
const CLOSED =
  /User canceled the (authentication|operation)|Lockout|Timeout|\(code: 5\)|not in the foreground|already in progress|User interaction is not allowed/;

/**
 * iPhone, errSecAuthFailed: Face ID and the passcode were both failed or are locked out for now, and also a key that the
 * phone will not open. Its words do not say which (seen on no real iPhone yet: the ★ checks write down what comes).
 */
const NOT_PASSED = /Authentication failed/i;

const native = () => requireOptionalNativeModule<Patched>('ExpoSecureStore');

const textOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Services = { plain?: string; biometric: string; device: string; spare: string };

export type SecureStorageChoices = {
  /**
   * iPhone: how the phone keeps the `device` value. 'passcode' (the app's): it is deleted when the passcode is turned
   * off. 'unlocked' is only for the check of docs/DEVICE_LOCK.md 1.1 on a real iPhone (★4).
   */
  deviceClass?: 'passcode' | 'unlocked';
};

export function makeSecureStorage(services: Services, { deviceClass = 'passcode' }: SecureStorageChoices = {}): SecretStorage {
  const plain: Options = {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    ...(services.plain ? { keychainService: services.plain } : null),
  };
  const place: Record<Place, Options> = {
    device: {
      keychainAccessible:
        deviceClass === 'passcode' ? SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY : SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      keychainService: services.device,
      requireAuthentication: true,
      authenticationPolicy: 'deviceOwner',
    },
    spare: {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      keychainService: services.spare,
      unlockedDeviceRequired: true,
    },
  };
  const options = (o?: ItemOptions): Options => {
    if (o?.place) {
      // Without the patch the policy would be passed over without a word, and the key kept as a biometric item is.
      if (!native()?.probeValueAsync) throw new Error('This build cannot use the phone lock.');
      return o.place === 'device' ? { ...place.device, authenticationPrompt: o.prompt, biometricOnly: o.biometricOnly ?? false } : place.spare;
    }
    if (!o?.biometric) return plain;
    return {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      keychainService: services.biometric,
      requireAuthentication: true,
      authenticationPrompt: o.prompt,
    };
  };

  return {
    get: async (key, o) => SecureStore.getItemAsync(key, options(o)),
    set: async (key, value, o) => SecureStore.setItemAsync(key, value, options(o)),
    delete: async (key, o) => SecureStore.deleteItemAsync(key, o?.biometric ? { keychainService: services.biometric } : options(o)),
    async forget() {
      await native()?.forgetUnauthenticatedValuesAsync?.(plain);
    },
    get places() {
      const module = native();
      const probe = module?.probeValueAsync;
      if (!module || !probe) return undefined;
      return {
        async probe(key, at) {
          const answer = await module.probeValueAsync!(key, place[at]);
          if (answer !== 'present' && answer !== 'gone') throw new Error('The phone did not say.');
          return answer;
        },
        async clear(key, at) {
          if (module.forgetServiceAsync) await module.forgetServiceAsync(place[at]);
          else await SecureStore.deleteItemAsync(key, place[at]);
        },
        closed: (error) => CLOSED.test(textOf(error)),
        notPassed: (error) => NOT_PASSED.test(textOf(error)),
      } satisfies SecretStorage['places'];
    },
  };
}

export const secureStorage: SecretStorage = makeSecureStorage({
  biometric: 'ethpay.biometric',
  device: 'ethpay.device',
  spare: 'ethpay.spare',
});
