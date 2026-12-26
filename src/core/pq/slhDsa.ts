import {
  slh_dsa_sha2_128f,
  slh_dsa_sha2_128s,
  slh_dsa_sha2_192f,
  slh_dsa_sha2_192s,
  slh_dsa_sha2_256f,
  slh_dsa_sha2_256s,
  slh_dsa_shake_128f,
  slh_dsa_shake_128s,
  slh_dsa_shake_192f,
  slh_dsa_shake_192s,
  slh_dsa_shake_256f,
  slh_dsa_shake_256s,
} from '@noble/post-quantum/slh-dsa.js';

import { wipe } from '@/core/wallet/wipe';

import { HbkdError, slhDsaN, statelessSeed } from './hbkd';

/**
 * SLH-DSA (FIPS 205) keys from an ERC-8499 root, in pure JS
 * (@noble/post-quantum). The ERC cuts the 3n-byte seed into
 * SK.seed || SK.prf || PK.seed and runs slh_keygen_internal (Algorithm 18);
 * that is exactly what the library's keygen(seed) does, and the ERC's test
 * values check it (__tests__/hbkd.test.ts).
 *
 * It is slow. One key of the 128s set costs about 290,000 hashes and a
 * signature about eight times that. Measured on 2026-12-04 on the test
 * emulator (Android 15, Hermes, development build, Apple-silicon host)
 * with the dev speed screen (components/dev/CryptoBench): 21 to 23 s for
 * one key, 160 s for one signature, 0.3 s to verify one. Inside a screen
 * that was drawing and animating meanwhile, one key took 35 to 50 s on the
 * same emulator; the cause was not checked. Not measured on a real phone
 * or in a release build. In Node the same key takes 0.26 s.
 *
 * So public keys are derived once and remembered (core/pq/keyBook), and a
 * signature is not made in JS on a device: core/pq/selfTest hands that to
 * OpenSSL (the speed screen's JS row is there only to measure).
 * react-native-quick-crypto 1.1.10 has SLH-DSA natively but cannot make a
 * key from given seeds, which is why keys are made in JS.
 */

const SIGNERS = {
  'SLH-DSA-SHA2-128s': slh_dsa_sha2_128s,
  'SLH-DSA-SHA2-128f': slh_dsa_sha2_128f,
  'SLH-DSA-SHA2-192s': slh_dsa_sha2_192s,
  'SLH-DSA-SHA2-192f': slh_dsa_sha2_192f,
  'SLH-DSA-SHA2-256s': slh_dsa_sha2_256s,
  'SLH-DSA-SHA2-256f': slh_dsa_sha2_256f,
  'SLH-DSA-SHAKE-128s': slh_dsa_shake_128s,
  'SLH-DSA-SHAKE-128f': slh_dsa_shake_128f,
  'SLH-DSA-SHAKE-192s': slh_dsa_shake_192s,
  'SLH-DSA-SHAKE-192f': slh_dsa_shake_192f,
  'SLH-DSA-SHAKE-256s': slh_dsa_shake_256s,
  'SLH-DSA-SHAKE-256f': slh_dsa_shake_256f,
} as const;

export type SlhDsaKeyType = keyof typeof SIGNERS;

export function isSlhDsaKeyType(keyType: string): keyType is SlhDsaKeyType {
  return Object.hasOwn(SIGNERS, keyType);
}

function signer(keyType: string) {
  if (!isSlhDsaKeyType(keyType)) throw new HbkdError('key-type');
  return SIGNERS[keyType];
}

/** Bytes of a public key (PK.seed || PK.root = 2n) of this key type. */
export function publicKeyBytes(keyType: string): number {
  const n = slhDsaN(keyType);
  if (n === null) throw new HbkdError('key-type');
  return 2 * n;
}

export type HashKeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };

/**
 * The key pair of `account` under root R. `secretKey` is as secret as a
 * private key: use it, then wipe() it. Slow (see above).
 */
export function slhDsaKeyPair(root: Uint8Array, keyType: string, account: number): HashKeyPair {
  const s = signer(keyType);
  const n = slhDsaN(keyType) as number;
  const seed = statelessSeed(root, keyType, 3 * n, account);
  try {
    const { publicKey, secretKey } = s.keygen(seed);
    // The public key must start with PK.seed, the last third of the seed.
    // If it does not, the library cut the seed another way than the ERC does.
    for (let i = 0; i < n; i++) {
      if (publicKey[i] !== seed[2 * n + i]) {
        wipe(secretKey);
        throw new Error('SLH-DSA key generation did not follow ERC-8499.');
      }
    }
    return { publicKey, secretKey };
  } finally {
    wipe(seed);
  }
}

/**
 * The public key that the 3n-byte seed (SK.seed || SK.prf || PK.seed) makes,
 * computed anew. Slow, like every key generation here.
 */
export function slhDsaPublicKeyFromSeed(keyType: string, seed: Uint8Array): Uint8Array {
  const n = slhDsaN(keyType);
  if (n === null || seed.length !== 3 * n) throw new HbkdError('length');
  // keygen() may keep or wipe what it is given, so it gets a copy of its own.
  const copy = new Uint8Array(seed);
  try {
    const { publicKey, secretKey } = signer(keyType).keygen(copy);
    wipe(secretKey);
    return publicKey;
  } finally {
    wipe(copy);
  }
}

/** Only the public key of `account`; the secret half is wiped before returning. */
export function slhDsaPublicKey(root: Uint8Array, keyType: string, account: number): Uint8Array {
  const pair = slhDsaKeyPair(root, keyType, account);
  wipe(pair.secretKey);
  return pair.publicKey;
}

/**
 * How a key signs (hedged or deterministic, pure or pre-hashed, the context
 * string) is for the standard that verifies the signature, which did not
 * exist when this was written. These two are only for checking that a
 * derived secret key matches its public key; do not use them for anything
 * that leaves the phone.
 */
export function slhDsaSign(keyType: string, secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  return signer(keyType).sign(message, secretKey);
}

export function slhDsaVerify(keyType: string, publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return signer(keyType).verify(signature, message, publicKey);
  } catch {
    return false;
  }
}
