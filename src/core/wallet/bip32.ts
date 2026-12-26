import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha512 } from '@noble/hashes/sha2.js';

import { nativeCrypto } from '@/core/crypto/native';

import { wipe } from './wipe';

/**
 * BIP32 private derivation for the Ethereum path, done with native HMAC and
 * native secp256k1 public keys on the device (docs/PLAN.md M2-12): the
 * curve maths in JS took ~0.5 s per address, plus a ~2.7 s warm-up on the
 * first one after launch. Falls back to @noble where there is no native side
 * (web, Jest); both give the same bytes (checked against BIP32 vectors).
 */

const N = secp256k1.Point.CURVE().n;
const HARDENED = 0x80000000;
const enc = new TextEncoder();

type Backend = {
  hmacSha512(key: Uint8Array, data: Uint8Array): Uint8Array;
  /** 33-byte compressed public key. */
  publicKey(priv: Uint8Array): Uint8Array;
  /** 65-byte uncompressed public key (for the Ethereum address). */
  publicKeyFull(priv: Uint8Array): Uint8Array;
};

const jsBackend: Backend = {
  hmacSha512: (key, data) => hmac(sha512, key, data),
  publicKey: (priv) => secp256k1.getPublicKey(priv, true),
  publicKeyFull: (priv) => secp256k1.getPublicKey(priv, false),
};

function nativeBackend(): Backend | null {
  let q: ReturnType<typeof nativeCrypto>;
  try {
    q = nativeCrypto();
  } catch {
    return null;
  }
  const full = (priv: Uint8Array) => {
    const ecdh = q.createECDH('secp256k1');
    ecdh.setPrivateKey(q.Buffer.from(priv));
    return new Uint8Array(ecdh.getPublicKey() as unknown as ArrayLike<number>);
  };
  return {
    hmacSha512: (key, data) => new Uint8Array(q.createHmac('sha512', q.Buffer.from(key)).update(q.Buffer.from(data)).digest()),
    publicKeyFull: full,
    publicKey: (priv) => {
      const f = full(priv);
      // 0x04 || x || y → 0x02/0x03 || x
      const out = new Uint8Array(33);
      out[0] = f[64] & 1 ? 3 : 2;
      out.set(f.subarray(1, 33), 1);
      return out;
    },
  };
}

let backend: Backend | null = null;
function be(): Backend {
  if (!backend) backend = nativeBackend() ?? jsBackend;
  return backend;
}

/** For tests: force the JS or a given backend. */
export function setBip32Backend(b: 'js' | Backend | null): void {
  backend = b === 'js' ? jsBackend : b;
}

export type Node = { key: Uint8Array; chain: Uint8Array };

function toBig(b: Uint8Array): bigint {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  return n;
}

function to32(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

export function masterNode(seed: Uint8Array): Node {
  const I = be().hmacSha512(enc.encode('Bitcoin seed'), seed);
  const key = I.slice(0, 32);
  const chain = I.slice(32);
  wipe(I);
  const k = toBig(key);
  if (k === 0n || k >= N) throw new Error('Invalid master key.');
  return { key, chain };
}

/** CKDpriv. `index` ≥ 2^31 is hardened. */
export function childNode(parent: Node, index: number, parentPub?: Uint8Array): Node {
  const data = new Uint8Array(37);
  if (index >= HARDENED) {
    data.set(parent.key, 1);
  } else {
    data.set(parentPub ?? be().publicKey(parent.key), 0);
  }
  new DataView(data.buffer).setUint32(33, index >>> 0, false);
  const I = be().hmacSha512(parent.chain, data);
  wipe(data);
  const il = toBig(I.subarray(0, 32));
  const chain = I.slice(32);
  wipe(I);
  if (il >= N) throw new Error('Invalid child key; use the next index.');
  const k = (il + toBig(parent.key)) % N;
  if (k === 0n) throw new Error('Invalid child key; use the next index.');
  return { key: to32(k), chain };
}

export function wipeNode(n: Node): void {
  wipe(n.key, n.chain);
}

/** m/44'/60'/0'/0, the parent of every Ethereum address. The caller wipes it. */
export function ethParentNode(seed: Uint8Array): Node {
  const h = (i: number) => i + HARDENED;
  let n = masterNode(seed);
  for (const i of [h(44), h(60), h(0), 0]) {
    const next = childNode(n, i);
    wipeNode(n);
    n = next;
  }
  return n;
}

export function publicKeyOf(priv: Uint8Array, compressed = true): Uint8Array {
  return compressed ? be().publicKey(priv) : be().publicKeyFull(priv);
}
