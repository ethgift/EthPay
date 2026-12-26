/**
 * docs/DEVICE_LOCK.md 2.2: what the patch of expo-secure-store adds for a key kept by the phone's own lock. It cannot run
 * here, so its lines are read in the installed module (the patch applied), as for audit A4-M9. Whether the phones behave
 * as their documents say is checked on real ones (10.4, ★).
 */
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const dir = 'node_modules/expo-secure-store';
const kotlin = `${dir}/android/src/main/java/expo/modules/securestore`;
const flat = (s: string) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');
const read = (path: string) => flat(readFileSync(path, 'utf8'));
const between = (s: string, from: string, to: string) => {
  const a = s.indexOf(from);
  const b = s.indexOf(to, a);
  expect(a).toBeGreaterThan(-1);
  expect(b).toBeGreaterThan(a);
  return s.slice(a, b);
};

describe('Android: a "deviceOwner" value', () => {
  const store = read(`${kotlin}/SecureStoreModule.kt`);

  const aes = read(`${kotlin}/encryptors/AESEncryptor.kt`);
  const make = between(aes, 'internal fun createDeviceOwnerItem(', 'override suspend fun createEncryptedItem(');

  it('has a key bound to the screen lock and a strong biometric, for each use, which only decrypts', () => {
    expect(make).toContain('KeyProtection.Builder(KeyProperties.PURPOSE_DECRYPT)');
    expect(make).toContain('.setUserAuthenticationRequired(true) .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)');
    // On Android 12 to 14 such a key is deleted with the screen lock: the spare would go just when it is needed.
    expect(aes).toContain('options.unlockedDeviceRequired && Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) { setUnlockedDeviceRequired(true)');
  });

  it('is written without asking: encrypted in the app, tried there, and only then the key goes into the Keystore', () => {
    expect(make).not.toContain('authenticate');
    const order = ['SecureRandom().nextBytes(raw)', 'cipher.init(Cipher.ENCRYPT_MODE, key)', 'check.doFinal(', 'keyStore.setEntry(', 'finally { raw.fill(0) }'];
    const at = order.map((line) => make.indexOf(line));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(store).toContain('if (options.requireAuthentication && options.isDeviceOwner) { createDeviceOwnerItem(key, value, options) } else {');
  });

  it('is asked for with the screen lock allowed and no cancel button, or with the biometric alone', () => {
    const prompt = read(`${kotlin}/AuthenticationPrompt.kt`);
    expect(prompt).toContain('if (allowScreenLock) { setAllowedAuthenticators(AuthenticationHelper.STRONG_OR_SCREEN_LOCK) } else { setNegativeButtonText(');
    expect(read(`${kotlin}/SecureStoreOptions.kt`)).toContain('allowScreenLock = isDeviceOwner && !biometricOnly');
  });

  it('is known by what was saved with it, not by what the reader says', () => {
    const item = between(store, 'private suspend fun readJSONEncodedItem(', 'private suspend fun probeItemImpl(');
    const policy = item.indexOf('options.authenticationPolicy = encryptedItem.optString(AuthenticationHelper.AUTHENTICATION_POLICY_PROPERTY)');
    expect(policy).toBeGreaterThan(-1);
    expect(policy).toBeLessThan(item.indexOf('val mayBeErased = requireAuthentication && !options.isDeviceOwner'));
    expect(store).toContain('encryptedItem.put(AuthenticationHelper.AUTHENTICATION_POLICY_PROPERTY, AuthenticationHelper.DEVICE_OWNER)');
  });

  it('is not written over, nor its key replaced, while it is there', () => {
    const write = between(store, 'private fun createDeviceOwnerItem(', 'private fun saveEncryptedItem(');
    const refused = write.indexOf('if (savedItems(options.keychainService, true).isNotEmpty()) { throw WriteException(');
    expect(refused).toBeGreaterThan(-1);
    expect(refused).toBeLessThan(write.indexOf('mAESEncryptor.createDeviceOwnerItem('));
    expect(write).not.toMatch(/delete|remove/);
    expect(store).toContain('if (!options.requireAuthentication || options.isDeviceOwner) { throw KeyMissingException(key, options.keychainService, e) } if (!keyIsInvalidated)');
  });

  it('is probed without erasing or asking; "no answer" is not "gone"', () => {
    const probe = between(store, 'private suspend fun probeItemImpl(', 'private suspend fun setItemImpl(');
    expect(probe).not.toMatch(/deleteItemImpl|deleteEntry|remove|authenticationHelper/);
    expect(probe).toContain('catch (e: KeyPermanentlyInvalidatedException) { return GONE }');
    expect(probe).toContain('throw KeyUnavailableException(key, e)');
    expect(probe).toContain('if (!findKey(alias)) { return GONE }');
  });

  it('forgetting a service never takes the one that holds the secrets', () => {
    const forget = between(store, 'AsyncFunction("forgetServiceAsync")', 'Function("canUseBiometricAuthentication")');
    expect(forget.indexOf('if (service == DEFAULT_KEYSTORE_ALIAS) { throw')).toBeGreaterThan(-1);
    expect(forget.indexOf('if (service == DEFAULT_KEYSTORE_ALIAS) { throw')).toBeLessThan(forget.indexOf('deleteEntry'));
  });
});

describe('iPhone: a "deviceOwner" value', () => {
  const swift = read(`${dir}/ios/SecureStoreModule.swift`);

  it('opens with Face ID, Touch ID or the passcode; the biometric one stays bound to who was enrolled', () => {
    expect(swift).toContain('options.isDeviceOwner ? .userPresence : .biometryCurrentSet');
  });

  it('is probed without showing anything; only "not found" is "gone"', () => {
    const probe = between(swift, 'AsyncFunction("probeValueAsync")', 'Function("canUseBiometricAuthentication")');
    expect(probe).toContain('context.interactionNotAllowed = true');
    expect(probe).toContain('case errSecSuccess, errSecInteractionNotAllowed: return "present" case errSecItemNotFound: return "gone" default: throw KeyChainException(status)');
    expect(probe).not.toContain('SecItemDelete');
  });
});

it('the words of the module that tell a closed prompt are still these (secureStorage.ts, CLOSED)', () => {
  const prompt = read(`${kotlin}/AuthenticationPrompt.kt`);
  expect(prompt).toContain('BiometricPrompt.ERROR_USER_CANCELED -> "User canceled the authentication"');
  expect(prompt).toContain('BiometricPrompt.ERROR_LOCKOUT -> "Lockout"');
  expect(prompt).toContain('BiometricPrompt.ERROR_TIMEOUT -> "Timeout"');
  expect(prompt).toContain('else -> "Unknown error (code: $code)"');
  const words = read(`${dir}/ios/SecureStoreExceptions.swift`);
  expect(words).toContain('case errSecUserCanceled: return "User canceled the operation."');
  expect(words).toContain('case errSecInteractionNotAllowed: return "User interaction is not allowed."');
  expect(words).toContain('case errSecAuthFailed: return "Authentication failed.');
});

it('all of it is in the patch file', () => {
  const patch = readFileSync('patches/expo-secure-store+58.0.3.patch', 'utf8');
  for (const line of ['AsyncFunction("probeValueAsync") Coroutine', 'AsyncFunction("probeValueAsync") {', 'AsyncFunction("forgetServiceAsync")', '.userPresence', 'val mayBeErased', 'setUserAuthenticationParameters(0,', 'KeyProtection.Builder(KeyProperties.PURPOSE_DECRYPT)']) {
    expect(patch.split('\n').some((l) => l.startsWith('+') && l.includes(line))).toBe(true);
  }
});
