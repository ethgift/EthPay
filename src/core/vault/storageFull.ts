/**
 * The phone has no free space, and secure storage could not write (D110, audit A2-L37; Android).
 *
 * expo-secure-store's Android module used to throw away the answer of SharedPreferences.commit(): with no free space
 * the value changed in memory only, so the wrong-PIN count was lost at the next start and the PIN could be tried
 * again with no wait. patches/expo-secure-store+58.0.3.patch makes it throw this code instead (package.json builds
 * that module from source, so the patch is part of the build). The vault counts a try before it checks the PIN, so
 * the PIN is then not checked at all, and the pads say why rather than 「番号がちがいます」: someone who typed the
 * right PIN must not think they forgot it and reinstall (D60's worry). iOS is unchanged: a Keychain write that fails
 * was already a failure.
 */
import { msg } from '@/i18n';

export const STORAGE_FULL_CODE = 'ERR_SECURESTORE_STORAGE_FULL';

/** Shown on a PIN pad when the PIN could not be checked (the try could not be counted). */
export const STORAGE_FULL_CHECK_TEXT = msg('空き容量が足りないため、確かめられません。スマホの空きを作ってから、もう一度お試しください。');

/** Shown on a PIN pad when what it sets (a new PIN, a new wallet) could not be saved. */
export const STORAGE_FULL_SAVE_TEXT = msg('空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。');

/** Secure storage, or the app's database (SQLite's words for it, on both phones; audit A4-I68), could not write. */
export function isStorageFull(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { code, message } = e as { code?: unknown; message?: unknown };
  return code === STORAGE_FULL_CODE || (typeof message === 'string' && message.includes('database or disk is full'));
}
