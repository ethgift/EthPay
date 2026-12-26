import { bytesToHex } from '@noble/hashes/utils.js';

import { wipe } from '@/core/wallet/wipe';

import { slhDsaN, statelessSeed } from './hbkd';
import { proveKeyPair, type KeyProof } from './selfTest';
import { slhDsaPublicKey } from './slhDsa';

/**
 * Gives the root secret R of one phrase to `fn` and wipes it afterwards.
 * Whoever supplies one has to open the vault and walk phrase → BIP-39
 * seed → R anew on every call, so that R is out of the vault only while a
 * key is being made, like the old private key at signing. The app does not
 * supply one yet (see registry.ts); the tests use a stand-in.
 */
export type RootSource = <T>(fn: (root: Uint8Array) => T | Promise<T>) => Promise<T>;

export const toHexKey = (publicKey: Uint8Array): string => `0x${bytesToHex(publicKey)}`;

/** The public key of one number, as 0x hex. Slow: over 20 s on the test emulator (see slhDsa.ts). */
export function derivePublicKey(withRoot: RootSource, keyType: string, number: number): Promise<string> {
  return withRoot((root) => toHexKey(slhDsaPublicKey(root, keyType, number)));
}

export type CheckedKey = {
  /** From the first derivation. */
  publicKey: string;
  /** The second, separate derivation gives the same public key. */
  agree: boolean;
  /** A signature by the derived secret key verifies under that public key. */
  signed: boolean;
  how: KeyProof['how'];
};

/**
 * The checks on a key before it is registered:
 *
 * 1. derive the public key from the phrase (JS library);
 * 2. go back to the vault, derive the secret seeds again, and have the
 *    public key made from them a second time, by OpenSSL on the device
 *    (another implementation), or by the JS library again where there is
 *    no native side. The two have to agree;
 * 3. sign a throwaway message with that second derivation's secret key and
 *    verify it with the first derivation's public key.
 *
 * Nothing secret is returned.
 */
export async function deriveTwiceAndProve(withRoot: RootSource, keyType: string, number: number): Promise<CheckedKey> {
  const n = slhDsaN(keyType);
  if (n === null) throw new Error('Not an SLH-DSA key type.');
  const first = await withRoot((root) => slhDsaPublicKey(root, keyType, number));
  const proof = await withRoot(async (root) => {
    const seed = statelessSeed(root, keyType, 3 * n, number);
    // FIPS 205 secret key: SK.seed || SK.prf || PK.seed || PK.root, with the root taken from the first derivation.
    const secretKey = new Uint8Array(4 * n);
    secretKey.set(seed);
    secretKey.set(first.subarray(n), 3 * n);
    try {
      return await proveKeyPair(keyType, secretKey, first);
    } finally {
      wipe(seed, secretKey);
    }
  });
  return { publicKey: toHexKey(first), agree: proof.pair, signed: proof.signature, how: proof.how };
}
