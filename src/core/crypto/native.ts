/**
 * Native (C++/OpenSSL) crypto through react-native-quick-crypto.
 *
 * Pure-JS KDFs measured ~1,600x slower on a device than on a desktop (M1-1),
 * so anything heavy (scrypt, Argon2id, PBKDF2) must run natively. The module
 * is loaded lazily so web and Jest, which have no native side, can still
 * import this file; callers get a clear error there instead.
 */
type QuickCrypto = typeof import('react-native-quick-crypto');

let cached: QuickCrypto | null | undefined;

export function nativeCrypto(): QuickCrypto {
  if (cached === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy so web/Jest can load this file
      cached = require('react-native-quick-crypto') as QuickCrypto;
    } catch {
      cached = null;
    }
  }
  if (!cached) throw new Error('Native crypto (react-native-quick-crypto) is not available on this platform.');
  return cached;
}

export function hasNativeCrypto(): boolean {
  try {
    nativeCrypto();
    return true;
  } catch {
    return false;
  }
}
