import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { mnemonicToSeedSync } from '@scure/bip39';
import { getAddress, type Address, type Hex } from 'viem';
import { privateKeyToAddress, publicKeyToAddress } from 'viem/accounts';

import { nativeCrypto } from '@/core/crypto/native';

import { normalizeMnemonic } from './mnemonic';
import { childNode, ethParentNode, publicKeyOf, wipeNode } from './bip32';
import { wipe } from './wipe';

/** BIP44 path for Ethereum: m/44'/60'/0'/0/n. */
export function ethPath(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= 2 ** 31) throw new RangeError('Bad address index.');
  return `m/44'/60'/0'/0/${index}`;
}

/**
 * BIP39 seed = PBKDF2-HMAC-SHA512(NFKD(mnemonic), "mnemonic" + passphrase, 2048, 64).
 * Runs natively on the device (JS PBKDF2 is far too slow there); falls back
 * to @scure/bip39 where there is no native side (web, Jest). Both give the
 * same bytes. The caller must wipe() the result.
 */
export function seedFromMnemonic(mnemonic: string, passphrase = ''): Uint8Array {
  const m = normalizeMnemonic(mnemonic);
  try {
    const q = nativeCrypto();
    return new Uint8Array(q.pbkdf2Sync(m, `mnemonic${passphrase}`.normalize('NFKD'), 2048, 64, 'sha512'));
  } catch {
    return mnemonicToSeedSync(m, passphrase);
  }
}

export type DerivedAccount = { index: number; path: string; address: Address };

/** Addresses only (no private keys), e.g. for the "pick an address" list. */
export function deriveAddresses(seed: Uint8Array, from: number, count: number): DerivedAccount[] {
  // Walk the shared m/44'/60'/0'/0 once; each address is then one step.
  const parent = ethParentNode(seed);
  const parentPub = publicKeyOf(parent.key);
  const out: DerivedAccount[] = [];
  try {
    for (let i = from; i < from + count; i++) {
      const child = childNode(parent, i, parentPub);
      const pub = publicKeyOf(child.key, false);
      wipeNode(child);
      out.push({ index: i, path: ethPath(i), address: publicKeyToAddress(`0x${bytesToHex(pub)}` as Hex) });
    }
  } finally {
    wipeNode(parent);
  }
  return out;
}

/**
 * Private key for one address, for signing. Use it immediately and wipe()
 * it; never store or log it.
 */
export function derivePrivateKey(seed: Uint8Array, index: number): Uint8Array {
  ethPath(index); // range check
  const parent = ethParentNode(seed);
  try {
    const child = childNode(parent, index);
    const key = child.key;
    wipe(child.chain);
    return key;
  } finally {
    wipeNode(parent);
  }
}

export type PrivateKeyCheck = { ok: true; key: Uint8Array; address: Address } | { ok: false };

/**
 * Accepts a pasted private key (64 hex characters, with or without 0x) and
 * checks it is a valid secp256k1 secret. The caller must wipe() `key`.
 */
export function checkPrivateKey(input: string): PrivateKeyCheck {
  const hex = input.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return { ok: false };
  const key = hexToBytes(hex.toLowerCase());
  if (!secp256k1.utils.isValidSecretKey(key)) {
    wipe(key);
    return { ok: false };
  }
  return { ok: true, key, address: addressFromPrivateKey(key) };
}

export function addressFromPrivateKey(key: Uint8Array): Address {
  return getAddress(privateKeyToAddress(`0x${bytesToHex(key)}` as Hex));
}
