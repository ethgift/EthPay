import * as LocalAuthentication from 'expo-local-authentication';
import { AppState } from 'react-native';

/**
 * The phone's own question, by a strong biometric or its passcode: whether this is somebody who can open the phone. A plain
 * yes or no that opens no key, so it is only for the one case in which the key behind the phone's lock does not open
 * (docs/DEVICE_LOCK.md 1.5). False for everything but a yes.
 */
export async function confirmOwner(prompt: string): Promise<boolean> {
  // From the background Android never shows the question, and never answers (audit A4-L36).
  if (AppState.currentState !== 'active') return false;
  const r = await LocalAuthentication.authenticateAsync({
    promptMessage: prompt,
    biometricsSecurityLevel: 'strong',
    disableDeviceFallback: false,
  });
  return r.success;
}
