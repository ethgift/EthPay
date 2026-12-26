/** Audit A4-L36: the patch of expo-secure-store's biometric prompt, read in the installed module (as for A4-M9). */
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

it('a prompt that cannot be shown (the screen is stopped) fails at once, and the next one can be asked', () => {
  const helper = readFileSync('node_modules/expo-secure-store/android/src/main/java/expo/modules/securestore/AuthenticationHelper.kt', 'utf8');
  const flat = helper.replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ');
  // Looked at on the main thread, right before the prompt, inside the try whose finally frees `isAuthenticating`.
  expect(flat).toMatch(/isAuthenticating = true try \{ .*withContext\(Dispatchers\.Main\.immediate\) \{ if \(fragmentActivity\.supportFragmentManager\.isStateSaved\) \{ throw AuthenticationException\("[^"]*"\) \} return@withContext authenticationPrompt\.authenticate\(cipher\).*\} finally \{ isAuthenticating = false \}/);
});
