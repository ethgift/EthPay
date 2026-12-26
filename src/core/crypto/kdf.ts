import { argon2id } from '@noble/hashes/argon2.js';

import { nativeCrypto } from './native';

/**
 * Argon2id parameters, stored next to whatever they protect so they can be
 * raised later without breaking existing vaults.
 *
 * `m` is memory in KiB, `t` the number of passes, `p` the lanes.
 */
export type KdfParams = { alg: 'argon2id'; m: number; t: number; p: number };

/**
 * Default for the PIN. OWASP's minimum Argon2id setting is m=19 MiB, t=2;
 * a 6-digit PIN is only 10^6 guesses, so the real protection is that the
 * wrapped key sits in Keystore/Keychain storage and the attempt limit.
 * Measured on the test Android phone (Android 11, native Argon2id,
 * 2026-12-02): 366 ms per unlock, so it stays here.
 */
export const PIN_KDF: KdfParams = { alg: 'argon2id', m: 19456, t: 2, p: 1 };

/** Derives a 32-byte key. Native on device; @noble/hashes elsewhere (tests use tiny params). */
export function deriveKey(secret: Uint8Array, salt: Uint8Array, params: KdfParams): Uint8Array {
  if (params.alg !== 'argon2id') throw new Error(`Unsupported KDF ${String(params.alg)}`);
  let q: ReturnType<typeof nativeCrypto> | null = null;
  try {
    q = nativeCrypto();
  } catch {
    q = null;
  }
  if (q) {
    return new Uint8Array(
      q.argon2Sync('argon2id', {
        message: secret,
        nonce: salt,
        parallelism: params.p,
        tagLength: 32,
        memory: params.m,
        passes: params.t,
      }),
    );
  }
  return argon2id(secret, salt, { m: params.m, t: params.t, p: params.p, dkLen: 32 });
}
