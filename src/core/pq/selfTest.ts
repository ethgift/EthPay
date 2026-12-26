import { nativeCrypto } from '@/core/crypto/native';
import { randomBytes } from '@/core/crypto/random';
import { wipe } from '@/core/wallet/wipe';

import { slhDsaN } from './hbkd';
import { isSlhDsaKeyType, slhDsaPublicKeyFromSeed, slhDsaSign, slhDsaVerify } from './slhDsa';

/**
 * Proves that a secret key really belongs to the public key about to be
 * registered, so an address is never handed to a key the phone cannot sign
 * with. Two questions, answered separately:
 *
 * - `pair`: does making the public key again from the secret seeds give the
 *   same public key?
 * - `signature`: does a signature by the secret key verify under the public
 *   key?
 *
 * On the device both secret-side steps are done by OpenSSL
 * (react-native-quick-crypto): importing the key makes OpenSSL compute the
 * public key from the seeds itself and refuse a pair that does not match,
 * and OpenSSL then signs. The verification is done by the JS library. So
 * two independent implementations of SLH-DSA have to agree with each other.
 * It is also the only practical way: a signature in JS alone took 160 s on
 * the test emulator, against about half a second this way (see slhDsa.ts).
 * Where there is no native side (Jest, the web build) everything runs in JS.
 *
 * The message is never a transaction and the signature never leaves this
 * function.
 */
export type KeyProof = { pair: boolean; signature: boolean; how: 'openssl+js' | 'js' };

const LABEL = new TextEncoder().encode('EthPay key self-test. Not a transaction. ');

type QuickCrypto = ReturnType<typeof nativeCrypto>;
type NativeKey = Awaited<ReturnType<QuickCrypto['createPrivateKeyAsync']>>;
type NativeKeyType = Parameters<QuickCrypto['createPrivateKeyAsync']>[0]['asymmetricKeyType'];

function quick(): QuickCrypto | null {
  try {
    const q = nativeCrypto();
    return typeof q.createPrivateKeyAsync === 'function' ? q : null;
  } catch {
    return null;
  }
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * `secretKey` is the complete FIPS 205 secret key
 * (SK.seed || SK.prf || PK.seed || PK.root, 4n bytes). The caller wipes it.
 */
export async function proveKeyPair(keyType: string, secretKey: Uint8Array, publicKey: Uint8Array): Promise<KeyProof> {
  const n = slhDsaN(keyType);
  const q = quick();
  const how = q ? 'openssl+js' : 'js';
  if (!isSlhDsaKeyType(keyType) || n === null || secretKey.length !== 4 * n || publicKey.length !== 2 * n) {
    return { pair: false, signature: false, how };
  }
  // The public half inside the secret key has to be the public key in question.
  if (!same(secretKey.subarray(2 * n), publicKey)) return { pair: false, signature: false, how };

  const message = new Uint8Array(LABEL.length + 16);
  message.set(LABEL);
  message.set(randomBytes(16), LABEL.length);

  if (!q) {
    const pair = same(slhDsaPublicKeyFromSeed(keyType, secretKey.subarray(0, 3 * n)), publicKey);
    if (!pair) return { pair, signature: false, how };
    const signature = slhDsaSign(keyType, secretKey, message);
    return { pair, signature: slhDsaVerify(keyType, publicKey, message, signature), how };
  }

  // The native side copies the bytes before the call returns; our copy is wiped below.
  const copy = new Uint8Array(secretKey);
  let key: NativeKey | null = null;
  try {
    try {
      key = await q.createPrivateKeyAsync({ key: copy.buffer, format: 'raw-private', asymmetricKeyType: keyType.toLowerCase() as NativeKeyType });
    } catch {
      return { pair: false, signature: false, how };
    }
    try {
      const signature = new Uint8Array(q.sign(null, q.Buffer.from(message), key));
      return { pair: true, signature: slhDsaVerify(keyType, publicKey, message, signature), how };
    } catch {
      return { pair: true, signature: false, how };
    }
  } finally {
    wipe(copy);
    key?.handle.dispose();
  }
}
