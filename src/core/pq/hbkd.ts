import { expand, extract } from '@noble/hashes/hkdf.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/**
 * ERC-8499 "Hash-Based Key Derivation from BIP-39", core derivation only.
 *
 * Written from the primary text while it was a Draft (read 2026-12-04):
 * https://github.com/ethereum/ERCs/blob/master/ERCS/erc-8499.md
 * Re-read it before relying on this; a later draft may differ.
 *
 *   S    = BIP39-Seed(mnemonic, passphrase)             (core/wallet/derive seedFromMnemonic)
 *   R    = HKDF-Extract(salt = "HBKD/v1", IKM = S)      64 bytes, as secret as the phrase
 *   seed = HKDF-Expand(R, 0x01 || be32(account) || be16(L) || len8(t) || t, L)
 *
 * with SHA-512 throughout. The ERC forbids deriving any of these through
 * BIP-32 or any elliptic-curve step, so nothing here may import
 * core/wallet/bip32 or a curve library (a test checks the imports).
 *
 * The optional derivations (stateful keys, application secrets) are not
 * implemented: EthPay does not use them.
 */

/** The ERC's version string. It is the HKDF salt, and what an account records as "how the key was made". */
export const HBKD_VERSION = 'HBKD/v1';

const SALT = new TextEncoder().encode(HBKD_VERSION);
const STATELESS = 0x01;

export const ROOT_BYTES = 64;
/** Accounts are 0 ... 2^32 - 1. */
export const MAX_ACCOUNT = 2 ** 32 - 1;
const MIN_LENGTH = 32;
const MAX_LENGTH = 16320;

export type HbkdErrorCode = 'input-key-material' | 'root' | 'account' | 'length' | 'key-type';

export class HbkdError extends Error {
  constructor(readonly code: HbkdErrorCode) {
    super(`HBKD: bad ${code}`);
    this.name = 'HbkdError';
  }
}

/** Hash length n in bytes of each SLH-DSA parameter set, by its FIPS 205 name. Its seed is 3n bytes. */
const SLH_DSA_N: Readonly<Record<string, number>> = Object.fromEntries(
  ['SHA2', 'SHAKE'].flatMap((h) => [128, 192, 256].flatMap((bits) => ['s', 'f'].map((v) => [`SLH-DSA-${h}-${bits}${v}`, bits / 8]))),
);

/** n for an SLH-DSA key type of the ERC, or null for any other string. */
export function slhDsaN(keyType: string): number | null {
  return Object.hasOwn(SLH_DSA_N, keyType) ? SLH_DSA_N[keyType] : null;
}

/**
 * The root secret R of a BIP-39 seed (or of at least 32 random bytes).
 * As secret as the phrase: use it, then wipe() it.
 */
export function rootFromSeed(ikm: Uint8Array): Uint8Array {
  if (!(ikm instanceof Uint8Array) || ikm.length < 32) throw new HbkdError('input-key-material');
  return extract(sha512, ikm, SALT);
}

/**
 * A key type is 1 to 255 printable ASCII characters without the space
 * (0x21 to 0x7e): either a name the ERC defines itself (the SLH-DSA
 * parameter sets), or `definer/name`.
 */
function keyTypeBytes(keyType: string): Uint8Array {
  if (typeof keyType !== 'string' || keyType.length < 1 || keyType.length > 255) throw new HbkdError('key-type');
  const out = new Uint8Array(keyType.length);
  for (let i = 0; i < keyType.length; i++) {
    const c = keyType.charCodeAt(i);
    if (c < 0x21 || c > 0x7e) throw new HbkdError('key-type');
    out[i] = c;
  }
  if (slhDsaN(keyType) === null && keyType.indexOf('/') <= 0) throw new HbkdError('key-type');
  return out;
}

/** info = purpose || be32(account) || be16(L) || len8(name) || name */
function info(purpose: number, account: number, length: number, name: Uint8Array): Uint8Array {
  if (!Number.isInteger(account) || account < 0 || account > MAX_ACCOUNT) throw new HbkdError('account');
  if (!Number.isInteger(length) || length < MIN_LENGTH || length > MAX_LENGTH) throw new HbkdError('length');
  const out = new Uint8Array(8 + name.length);
  const view = new DataView(out.buffer);
  out[0] = purpose;
  view.setUint32(1, account, false);
  view.setUint16(5, length, false);
  out[7] = name.length;
  out.set(name, 8);
  return out;
}

/**
 * The seed of the stateless key of type `keyType` for `account`: `length`
 * bytes, the length the key type defines. Secret: use it, then wipe() it.
 */
export function statelessSeed(root: Uint8Array, keyType: string, length: number, account = 0): Uint8Array {
  if (!(root instanceof Uint8Array) || root.length !== ROOT_BYTES) throw new HbkdError('root');
  const name = keyTypeBytes(keyType);
  const n = slhDsaN(keyType);
  if (n !== null && length !== 3 * n) throw new HbkdError('length');
  return expand(sha512, root, info(STATELESS, account, length, name), length);
}

/**
 * The fingerprint of a root: the first 4 bytes of SHA-256 of its
 * SLH-DSA-SHA2-128s public key for account 0, as 8 hex digits. It must be
 * computed from that public key and never from R or a seed.
 */
export function fingerprintOf(publicKey: Uint8Array): string {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== 32) throw new HbkdError('key-type');
  return bytesToHex(sha256(publicKey).subarray(0, 4));
}
