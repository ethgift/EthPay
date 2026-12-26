import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Top edge of the on-screen keyboard in screen coordinates, or null while
 * it is closed. Android draws edge to edge, so the keyboard covers the
 * screen instead of shrinking it; use this to keep something just above
 * it. The top edge is used rather than the reported height, which on
 * Android can leave out the navigation bar
 * (measured 2026-12-02: height 281 but 297 of the screen covered). Always null on web, and while not `on`.
 */
export function useKeyboardTop(on = true): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    if (!on) return;
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
      const { screenY } = e.endCoordinates;
      // With iOS's 「クロスフェードトランジションを優先」 on, the place can come as 0 (as React Native's own
      // KeyboardAvoidingView has it): taken at its word, the keyboard would cover the whole screen.
      setTop(ios && screenY <= 0 ? null : screenY);
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setTop(null));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [on]);
  return top;
}
