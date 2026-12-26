import { gcm } from '@noble/ciphers/aes.js';

import { nativeCrypto } from './native';
import { randomBytes } from './random';

/**
 * AES-256-GCM sealing. Output layout (one byte string, stored base64):
 *
 *   [0x01 version][12-byte nonce][ciphertext][16-byte tag]
 *
 * A fresh random nonce per seal; `aad` binds the blob to where it is stored
 * (e.g. the secret's id) so blobs cannot be swapped between slots. Uses the
 * native cipher on device and @noble/ciphers elsewhere (same output format).
 */
const VERSION = 0x01;
const NONCE = 12;
const TAG = 16;

export class DecryptError extends Error {
  constructor() {
    super('Could not decrypt (wrong key or damaged data).');
    this.name = 'DecryptError';
  }
}

export function seal(key: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Uint8Array {
  if (key.length !== 32) throw new RangeError('AES-256 needs a 32-byte key.');
  const nonce = randomBytes(NONCE);
  const sealed = encrypt(key, nonce, plaintext, aad);
  const out = new Uint8Array(1 + NONCE + sealed.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(sealed, 1 + NONCE);
  return out;
}

export function open(key: Uint8Array, blob: Uint8Array, aad?: Uint8Array): Uint8Array {
  if (key.length !== 32) throw new RangeError('AES-256 needs a 32-byte key.');
  if (blob.length < 1 + NONCE + TAG || blob[0] !== VERSION) throw new DecryptError();
  const nonce = blob.subarray(1, 1 + NONCE);
  const sealed = blob.subarray(1 + NONCE);
  try {
    return decrypt(key, nonce, sealed, aad);
  } catch {
    throw new DecryptError();
  }
}

function encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, aad?: Uint8Array): Uint8Array {
  const q = tryNative();
  if (!q) return gcm(key, nonce, aad).encrypt(plaintext);
  const c = q.createCipheriv('aes-256-gcm', key, nonce);
  if (aad) c.setAAD(q.Buffer.from(aad));
  const head = c.update(plaintext);
  const tail = c.final();
  const tag = c.getAuthTag();
  const out = new Uint8Array(head.length + tail.length + TAG);
  out.set(head, 0);
  out.set(tail, head.length);
  out.set(tag, head.length + tail.length);
  return out;
}

function decrypt(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array, aad?: Uint8Array): Uint8Array {
  const q = tryNative();
  if (!q) return gcm(key, nonce, aad).decrypt(sealed);
  const d = q.createDecipheriv('aes-256-gcm', key, nonce);
  if (aad) d.setAAD(q.Buffer.from(aad));
  d.setAuthTag(q.Buffer.from(sealed.subarray(sealed.length - TAG)));
  const head = d.update(sealed.subarray(0, sealed.length - TAG));
  const tail = d.final();
  const out = new Uint8Array(head.length + tail.length);
  out.set(head, 0);
  out.set(tail, head.length);
  return out;
}

function tryNative() {
  try {
    return nativeCrypto();
  } catch {
    return null;
  }
}
