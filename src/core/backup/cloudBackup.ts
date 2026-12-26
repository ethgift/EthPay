import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64 } from '@scure/base';

import { DecryptError, open, seal } from '@/core/crypto/aead';
import { bytesToHex } from '@/core/crypto/hex';
import { deriveKey, type KdfParams } from '@/core/crypto/kdf';
import { randomBytes } from '@/core/crypto/random';
import { checkMnemonic } from '@/core/wallet/mnemonic';
import { wipe } from '@/core/wallet/wipe';

import { digitsOnly, effectiveLength, judgedForm } from './passwordRules';

/**
 * Encrypted cloud backup of one secret phrase (M1-7, screen 6-3).
 *
 * Unlike the on-phone vault, this file leaves the device (iCloud / Google
 * Drive app folder), so anyone who gets it can guess passwords offline with
 * no attempt limit. It is therefore protected only by a user password run
 * through a much heavier Argon2id than the PIN, and a password that is short
 * or easy to guess is refused when it is chosen (passwordRules.ts). The file
 * says nothing about the wallet except its format.
 */

/**
 * Heavier than the PIN KDF: the memory and passes of RFC 9106's second recommended Argon2id setting (64 MiB, 3
 * passes), with one lane where that has four; heavier than each setting in OWASP's list. About
 * 1.8 s on the test Android phone (2026-12-02); it only runs when saving or
 * restoring a backup.
 */
export const BACKUP_KDF: KdfParams = { alg: 'argon2id', m: 65536, t: 3, p: 1 };

export const MIN_PASSWORD_LENGTH = 8;

export type BackupFile = {
  format: 'ethpay-backup';
  v: 1;
  kdf: KdfParams;
  salt: string;
  data: string;
};

const AAD = new TextEncoder().encode('ethpay-backup/v1');

/** `easy`: long enough, but made of what is tried first (a well-known password, a date, a run, a PIN twice). */
export type PasswordCheck = { ok: true } | { ok: false; reason: 'short' | 'same-char' | 'easy' };

/** Letters, counted in the form the key is made from (NFKC): half-width ｶﾞ is one, a full-width ａ is an a (audit A4-I12). */
const lengthOf = (password: string) => Math.min([...password].length, [...judgedForm(password)].length);

/** For choosing a password only. Never asked when a backup is opened: one saved under older rules must stay readable. */
export function checkBackupPassword(password: string): PasswordCheck {
  if (lengthOf(password) < MIN_PASSWORD_LENGTH) return { ok: false, reason: 'short' };
  if (new Set(judgedForm(password)).size === 1) return { ok: false, reason: 'same-char' };
  if (effectiveLength(password) < MIN_PASSWORD_LENGTH) return { ok: false, reason: 'easy' };
  return { ok: true };
}

/**
 * A length the screens press for. With random letters, guessing it off the phone at Argon2id's price is hopeless; with
 * words, a name and a birthday, or a password used elsewhere, it is not (audit A4-M8). So the meter never calls a
 * password strong for its length: it says the length is enough, and not to use one from elsewhere.
 */
export const GOOD_PASSWORD_LENGTH = 12;

/**
 * For the meter on screen 6-3: nothing typed; refused, and why; accepted but better longer (`length`), with letters
 * (`digits`) or with less that is well known (`parts`); long enough.
 */
export type PasswordLevel =
  | { level: 'empty' | 'good' }
  | { level: 'refused'; reason: 'short' | 'same-char' | 'easy' }
  | { level: 'weak'; reason: 'length' | 'digits' | 'parts' };

export function backupPasswordLevel(password: string): PasswordLevel {
  if (!password) return { level: 'empty' };
  const check = checkBackupPassword(password);
  if (!check.ok) return { level: 'refused', reason: check.reason };
  if (digitsOnly(password)) return { level: 'weak', reason: 'digits' };
  if (lengthOf(password) < GOOD_PASSWORD_LENGTH) return { level: 'weak', reason: 'length' };
  return effectiveLength(password) < GOOD_PASSWORD_LENGTH ? { level: 'weak', reason: 'parts' } : { level: 'good' };
}

const NAME_LABEL = new TextEncoder().encode('ethpay-backup/name/v1');

/**
 * What the file of one secret phrase is named after (cloudStore.ts): HMAC-SHA256 keyed with the phrase over a label of
 * its own, the first 32 hex digits. The same phrase always gives the same one, so a new save finds and replaces the
 * earlier file whichever install made it (audit A4-L57); a phrase, or an address, cannot be got back from it.
 */
export function backupId(mnemonic: string): string {
  const check = checkMnemonic(mnemonic);
  if (!check.ok) throw new Error('Only a valid secret phrase can be backed up.');
  const phrase = new TextEncoder().encode(check.mnemonic);
  try {
    return bytesToHex(hmac(sha256, phrase, NAME_LABEL)).slice(0, 32);
  } finally {
    wipe(phrase);
  }
}

export function encryptBackup(mnemonic: string, password: string, kdf: KdfParams = BACKUP_KDF): BackupFile {
  const check = checkMnemonic(mnemonic);
  if (!check.ok) throw new Error('Only a valid secret phrase can be backed up.');
  if (!checkBackupPassword(password).ok) throw new Error('Password too weak.');
  const salt = randomBytes(SALT_BYTES);
  const pw = new TextEncoder().encode(password.normalize('NFKC'));
  const key = deriveKey(pw, salt, kdf);
  const plain = new TextEncoder().encode(check.mnemonic);
  try {
    return {
      format: 'ethpay-backup',
      v: 1,
      kdf,
      salt: base64.encode(salt),
      data: base64.encode(seal(key, plain, AAD)),
    };
  } finally {
    wipe(key, pw, plain);
  }
}

/**
 * `phone`: the calculation of the key failed on this phone; it says nothing of the file or the password.
 * `newer`: one of the app's own backups, in a form this version does not know yet: the app is to be updated.
 */
export type RestoreResult = { ok: true; mnemonic: string } | { ok: false; reason: 'wrong-password' | 'not-a-backup' | 'phone' | 'newer' };

const SALT_BYTES = 16;
/** Version byte, nonce and tag (aead.ts), and at least a letter between them: shorter is no backup, whatever the password. */
const MIN_DATA_BYTES = 1 + 12 + 1 + 16;
const DATA_VERSION = 0x01;

export function decryptBackup(file: unknown, password: string): RestoreResult {
  // Before the rest is looked at, which a later version may have changed: not a broken file (audit A4-I65).
  if (isNewerBackup(file)) return { ok: false, reason: 'newer' };
  if (!isBackupFile(file)) return { ok: false, reason: 'not-a-backup' };
  let salt: Uint8Array;
  let data: Uint8Array;
  try {
    // Not base64, or not the shape the app writes: a file that is no backup, not an error of the cloud, nor a wrong
    // password (audit A4-I9).
    salt = base64.decode(file.salt);
    data = base64.decode(file.data);
  } catch {
    return { ok: false, reason: 'not-a-backup' };
  }
  if (salt.length !== SALT_BYTES || data.length < MIN_DATA_BYTES || data[0] !== DATA_VERSION) return { ok: false, reason: 'not-a-backup' };
  const pw = new TextEncoder().encode(password.normalize('NFKC'));
  let key: Uint8Array | null = null;
  try {
    try {
      key = deriveKey(pw, salt, file.kdf);
    } catch {
      return { ok: false, reason: 'phone' };
    }
    const plain = open(key, data, AAD);
    const mnemonic = new TextDecoder().decode(plain);
    wipe(plain);
    const check = checkMnemonic(mnemonic);
    return check.ok ? { ok: true, mnemonic: check.mnemonic } : { ok: false, reason: 'not-a-backup' };
  } catch (e) {
    if (e instanceof DecryptError) return { ok: false, reason: 'wrong-password' };
    return { ok: false, reason: 'not-a-backup' };
  } finally {
    if (key) wipe(key);
    wipe(pw);
  }
}

/**
 * The heaviest calculation a file may ask for when it is opened: every backup so far says 64 MiB and 3 passes
 * (BACKUP_KDF). More memory or passes than these, or four times the work in all, and the phone would stand still for
 * minutes or run out of memory (audit A4-I13). To be raised before BACKUP_KDF is, or the new files cannot be opened.
 */
const MAX_KDF = { m: 262_144, t: 6, p: 4, work: 4 * BACKUP_KDF.m * BACKUP_KDF.t };

function isNewerBackup(x: unknown): boolean {
  const f = x as { format?: unknown; v?: unknown } | null;
  return !!f && f.format === 'ethpay-backup' && Number.isInteger(f.v) && (f.v as number) > 1;
}

function isBackupFile(x: unknown): x is BackupFile {
  const f = x as Partial<BackupFile> | null;
  return (
    !!f &&
    f.format === 'ethpay-backup' &&
    f.v === 1 &&
    typeof f.salt === 'string' &&
    typeof f.data === 'string' &&
    f.kdf?.alg === 'argon2id' &&
    // Refuse absurd parameters from a tampered file (memory bomb / no-op KDF).
    Number.isInteger(f.kdf.m) && f.kdf.m >= 8 && f.kdf.m <= MAX_KDF.m &&
    Number.isInteger(f.kdf.t) && f.kdf.t >= 1 && f.kdf.t <= MAX_KDF.t &&
    Number.isInteger(f.kdf.p) && f.kdf.p >= 1 && f.kdf.p <= MAX_KDF.p &&
    f.kdf.m * f.kdf.t <= MAX_KDF.work
  );
}
