/**
 * Touch feedback (design v2). Small taps for keys and switches, a firmer one
 * for main actions, and the OS's own "done" and "wrong" patterns. Loaded
 * guarded: a build without the native module (older dev builds, Jest) just
 * stays quiet.
 */
import { Platform } from 'react-native';

type Haptics = typeof import('expo-haptics');

let cached: Haptics | null | undefined;
function lib(): Haptics | null {
  if (cached === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- guarded, see above
      cached = require('expo-haptics') as Haptics;
    } catch {
      cached = null;
    }
  }
  return cached;
}

function run(fn: (h: Haptics) => Promise<void>): void {
  const h = lib();
  if (!h) return;
  try {
    fn(h).catch(() => {});
  } catch {
    // no vibrator, or the OS said no
  }
}

const android = Platform.OS === 'android';

/**
 * On Android the OS's own effects are used (View.performHapticFeedback):
 * they are short and crisp where the simulated iOS-style ones run ~55 ms,
 * and they follow the phone's "touch feedback" setting.
 */
function effect(h: Haptics, kind: 'Keyboard_Tap' | 'Virtual_Key' | 'Context_Click' | 'Confirm' | 'Reject'): Promise<void> {
  return h.performAndroidHapticsAsync(h.AndroidHaptics[kind]);
}

export const haptic = {
  /** Keys, toggles, list picks, slider notches. */
  select: () => run((h) => (android ? effect(h, 'Keyboard_Tap') : h.selectionAsync())),
  /** Buttons. */
  tap: () => run((h) => (android ? effect(h, 'Virtual_Key') : h.impactAsync(h.ImpactFeedbackStyle.Light))),
  /** Committing something: the swipe reaching the end. */
  thud: () => run((h) => (android ? effect(h, 'Context_Click') : h.impactAsync(h.ImpactFeedbackStyle.Medium))),
  /** Sent, unlocked, saved. */
  success: () => run((h) => (android ? effect(h, 'Confirm') : h.notificationAsync(h.NotificationFeedbackType.Success))),
  /** Wrong PIN, not enough, refused. */
  error: () => run((h) => (android ? effect(h, 'Reject') : h.notificationAsync(h.NotificationFeedbackType.Error))),
};
