/**
 * Cryptographically secure random bytes from the OS (CSPRNG).
 *
 * `react-native-get-random-values` (imported once in the root layout) backs
 * `crypto.getRandomValues` with SecRandomCopyBytes / SecureRandom on device.
 * There is deliberately no Math.random fallback: if the OS source is missing
 * we refuse to make keys at all.
 */
export function randomBytes(length: number): Uint8Array {
  const c = (globalThis as { crypto?: { getRandomValues?: <T extends ArrayBufferView>(a: T) => T } }).crypto;
  if (!c?.getRandomValues) {
    throw new Error('No secure random source (crypto.getRandomValues) is available.');
  }
  const out = new Uint8Array(length);
  // getRandomValues fills at most 65536 bytes per call.
  for (let i = 0; i < length; i += 65536) {
    c.getRandomValues(out.subarray(i, Math.min(i + 65536, length)));
  }
  return out;
}

/** True when the OS random source is wired up. Used by the dev benchmark. */
export function hasSecureRandom(): boolean {
  return typeof (globalThis as { crypto?: { getRandomValues?: unknown } }).crypto?.getRandomValues === 'function';
}
