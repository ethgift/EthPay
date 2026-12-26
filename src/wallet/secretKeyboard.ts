import { Platform, type KeyboardTypeOptions } from 'react-native';

/**
 * The phone's keyboard for the password of a cloud backup, the one secret typed on it (the words and a private key are
 * typed on EthPay's own keys, D9: components/wallet/SecretKeys): it opens in English letters even when the phone's own is
 * Japanese, and the keyboard app is asked not to learn or suggest what is typed: whether it keeps to that is its own say.
 * Android's password-style keyboard, iOS's ASCII keyboard. The field belongs in `<Sensitive secretInputs>`, which on
 * Android tells the keyboard what React Native 0.88 leaves out (audit A4-L9).
 *
 * Shown and hidden differ on Android: a hidden field (`secureTextEntry`) is a password field already, and
 * 'visible-password' would take it out of that kind; a shown one is plain text unless it asks for 'visible-password',
 * and then the owner's Japanese keyboard comes up (owner's phone, 2026-12-22).
 */
export function secretKeyboard(shown: boolean): KeyboardTypeOptions {
  if (Platform.OS !== 'android') return 'ascii-capable';
  return shown ? 'visible-password' : 'default';
}
