/**
 * Audit A4-M9: the patch of expo-secure-store's Android module. It cannot run here, so its lines are read in the
 * installed module (the patch applied), as for D110; what the app does with its answers is in
 * src/wallet/__tests__/keystoreFaultA4M9.test.tsx.
 */
import { KEY_MISSING_CODE, KEY_UNAVAILABLE_CODE } from '../keyTrouble';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const kotlin = 'node_modules/expo-secure-store/android/src/main/java/expo/modules/securestore';
const module_ = readFileSync(`${kotlin}/SecureStoreModule.kt`, 'utf8');
const part = (from: string, to: string) => {
  const a = module_.indexOf(from);
  const b = module_.indexOf(to, a);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  return module_.slice(a, b);
};
const flat = (s: string) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');

describe('A4-M9: the patched expo-secure-store', () => {
  it('throws the codes the app knows', () => {
    const exceptions = readFileSync(`${kotlin}/SecureStoreExceptions.kt`, 'utf8');
    expect(exceptions).toContain(`CodedException("${KEY_MISSING_CODE}", `);
    expect(exceptions).toContain(`CodedException("${KEY_UNAVAILABLE_CODE}", `);
  });

  it('a read erases a value only if it is behind the biometric prompt, and never the key behind the phone lock', () => {
    const read = flat(part('private suspend fun readJSONEncodedItem(', 'private suspend fun setItemImpl('));
    const erasures = read.split('deleteItemImpl(key, options)').slice(0, -1);
    expect(erasures).toHaveLength(2);
    expect(read).toContain('val mayBeErased = requireAuthentication && !options.isDeviceOwner');
    for (const before of erasures) expect(before.lastIndexOf('if (!mayBeErased) { throw KeyMissingException(')).toBeGreaterThan(-1);
    // The key not found, the key invalidated, the key another one.
    expect(read.match(/if \(!mayBeErased\) \{ throw KeyMissingException\(/g)).toHaveLength(3);
    expect(read).toMatch(/catch \(e: BadPaddingException\) \{ if \(!mayBeErased\) \{ throw KeyMissingException\(/);
  });

  it('a write makes no new key while a value written with the old one is there', () => {
    const make = flat(part('private suspend fun <E : KeyStore.Entry> getOrCreateKeyEntry(', 'getKeyEntryCompat('));
    expect(make).toMatch(/else if \(unauthenticatedItems\(options\.keychainService\)\.isNotEmpty\(\)\) \{ throw KeyMissingException\(.*\) \} encryptor\.initializeKeyStoreEntry\(/);
    const write = flat(part('private suspend fun setItemImpl(', 'private fun saveEncryptedItem('));
    expect(write).toMatch(/catch \(e: KeyPermanentlyInvalidatedException\) \{ if \(!options\.requireAuthentication \|\| options\.isDeviceOwner\) \{ throw KeyMissingException\(/);
  });

  it('asks again over a new connection, and tells "no such key" from "no answer" on Android 12 and later', () => {
    const find = flat(part('private suspend fun findKey(', 'private fun unauthenticatedItems('));
    expect(find).toContain('if (attempt > 0) { keyStore.load(null) }');
    expect(find).toContain('if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) { return keyStore.getKey(keystoreAlias, null) != null }');
    expect(find).toContain('failure?.let { throw KeyUnavailableException(keystoreAlias, it) }');
    // The biometric item's key is asked for as before.
    expect(flat(module_)).toContain('if (requireAuthentication && !options.isDeviceOwner) keyStore.containsAlias(keystoreAlias) else findKey(keystoreAlias)');
  });

  // C274: Android reads the file once, says "empty" when that failed, and writes it anew at the next save.
  it('neither reads nor writes beside a file it could not read, until the first answer that can be believed', () => {
    const prefs = flat(part('fun getSharedPreferences()', 'private fun createKeychainAwareKey('));
    expect(prefs).toContain('if (!fileWasRead) { if (prefs.all.isEmpty() && fileHasItems()) { throw FileUnreadException() } fileWasRead = true } return prefs');
    // Looked at with an answer of its own for "not there": any other failure counts as items that were not read.
    expect(prefs).toContain('Os.stat(path).st_size > EMPTY_FILE_BYTES } catch (e: ErrnoException) { e.errno != OsConstants.ENOENT }');
    expect(prefs).toContain('listOf(file, "$file.bak")');
    // Every reader and writer of the file goes through it.
    expect(module_.match(/reactContext\.getSharedPreferences\(/g)).toHaveLength(1);
    expect(readFileSync(`${kotlin}/SecureStoreExceptions.kt`, 'utf8')).toMatch(/class FileUnreadException :\s+CodedException\("ERR_SECURESTORE_KEY_UNAVAILABLE", /);
  });

  it('is in the patch file', () => {
    const patch = readFileSync('patches/expo-secure-store+58.0.3.patch', 'utf8');
    for (const line of ['private suspend fun findKey(', 'AsyncFunction("forgetUnauthenticatedValuesAsync")', 'internal class KeyMissingException(', 'internal class KeyUnavailableException(', 'internal class FileUnreadException', 'private fun fileHasItems(']) {
      expect(patch).toMatch(new RegExp(`^\\+.*${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'));
    }
  });
});
