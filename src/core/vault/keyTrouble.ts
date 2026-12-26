/**
 * The phone's key store and what it could not answer (audit A4-M9; Android).
 *
 * expo-secure-store asked Android's Keystore whether its key was there, took every "no" for a reinstalled app, and
 * erased the value, or made a new key over the old one. Android also says "no" when the question itself failed: on
 * Android 11 for good once the system's Keystore service has restarted. One such answer erased the wallet's key and
 * phrase. patches/expo-secure-store+58.0.3.patch now asks again, erases nothing by itself, and throws one of these codes
 * (package.json builds that module from source, so the patch is part of the build).
 *
 * The app then never takes "could not be read" for "there is no wallet" (the welcome screen) or for a wrong PIN.
 */
import { msg } from '@/i18n';

/** The Keystore did not answer: the same question may work a moment later. */
export const KEY_UNAVAILABLE_CODE = 'ERR_SECURESTORE_KEY_UNAVAILABLE';

/** The Keystore answered that the key a saved value was encrypted with is not there: the value opens for no one. */
export const KEY_MISSING_CODE = 'ERR_SECURESTORE_KEY_MISSING';

/** Shown on a PIN pad when the PIN could not be checked at all: not 「番号がちがいます」, which only the vault says. */
export const NOT_CHECKED_TEXT = msg('確かめられませんでした。アプリを閉じて、もう一度開いてください。');

export function isKeyMissing(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === KEY_MISSING_CODE;
}
