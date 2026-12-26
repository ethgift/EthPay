import { useEffect, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Says `text` with VoiceOver. For the iPhone only: there `accessibilityLiveRegion` does nothing (React Native 0.88).
 * Android has its live regions, and using both would say it twice (audit A4, C272).
 */
export function sayOnIphone(text: string): void {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
}

/**
 * A few words that come up by themselves and must be heard as a whole: how a send ended. Android reads them as one live
 * region, the iPhone is told them once. Not for what changes often (a fee, each digit typed), and not for what is
 * already said elsewhere (`quiet`: a transaction's end, which TxNoticeHost says).
 */
export function Spoken({ text, quiet = false, style, children }: { text: string; quiet?: boolean; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  useEffect(() => {
    if (!quiet) sayOnIphone(text);
  }, [text, quiet]);
  return (
    <View accessible accessibilityLabel={text} accessibilityLiveRegion={quiet ? 'none' : 'polite'} style={style}>
      {children}
    </View>
  );
}
