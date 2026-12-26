import { router } from 'expo-router';

/** Opens the screen that sets a passcode of the app's own (settings/passcode), from the sheets and the red band. */
export function askForPasscode(): void {
  router.push('/settings/passcode');
}
