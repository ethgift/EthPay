import { AppState } from 'react-native';

/**
 * Resolves once the app is back in front, if it is in the background; at once if it is not. The phone's biometric prompt cannot be
 * started from the background: Android's BiometricPrompt drops it ("Called after onSaveInstanceState()") and never
 * answers, so the first run's PIN screen turned forever when the app was left right after the PIN was set (device
 * check 2026-12-13).
 */
export function whenNotInBackground(): Promise<void> {
  if (AppState.currentState !== 'background') return Promise.resolve();
  return new Promise((resolve) => {
    const sub = AppState.addEventListener('change', (s) => {
      // Not on 'inactive', which can come first on the way back: the auto-lock looks at 'active' (audit A4-L36).
      if (s !== 'active') return;
      sub.remove();
      resolve();
    });
  });
}
