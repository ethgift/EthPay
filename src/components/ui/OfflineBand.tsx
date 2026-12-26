import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { t as tl, useLanguage } from '@/i18n';
import { useTheme } from '@/theme';
import { useOffline } from '@/wallet/online';

/** How tall the strip is (px). Every screen's top safe area grows by this much while it shows. */
export const OFFLINE_BAND = 20;

/** Whether the strip shows, and where the status bar ends (the real top inset, before the strip is added). */
const OfflineContext = createContext<{ offline: boolean; top: number }>({
  offline: false,
  top: 0,
});

/**
 * Says on every screen that the phone cannot reach the internet (the owner, 2026-12-17): balances and site icons
 * cannot come then, and without it a screen only showed its loading shapes.
 *
 * While the strip shows, the top safe area every part below reads (`useSafeAreaInsets`) is made taller by the
 * strip's height, so each screen, the lock screen, the browser page, the toasts and the development build's band
 * move down under it and nothing is hidden. The strip itself lies right under the status bar, over everything,
 * and lets every touch through.
 */
export function OfflineArea({ children }: { children: ReactNode }) {
  const offline = useOffline();
  const insets = useSafeAreaInsets();
  const inner = useMemo(() => (offline ? { ...insets, top: insets.top + OFFLINE_BAND } : insets), [offline, insets]);
  const state = useMemo(() => ({ offline, top: insets.top }), [offline, insets.top]);
  return (
    <OfflineContext.Provider value={state}>
      <SafeAreaInsetsContext.Provider value={inner}>{children}</SafeAreaInsetsContext.Provider>
      <OfflineBand announce />
    </OfflineContext.Provider>
  );
}

/**
 * The red strip itself. Besides the one {@link OfflineArea} draws, a part that opens its own window (a sheet: a
 * Modal is a separate window on Android) draws one too, at the same place, so the strip stays in sight over it.
 * Only the one in OfflineArea speaks to a screen reader (`announce`), so it is heard once.
 */
export function OfflineBand({ announce = false }: { announce?: boolean }) {
  const t = useTheme();
  const { offline, top } = useContext(OfflineContext);
  // Drawn anew in a new language.
  useLanguage();
  const text = tl('ネットに接続できていません');
  useEffect(() => {
    if (announce && offline) AccessibilityInfo.announceForAccessibility(text);
    // Once as it appears, not again on a change of language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announce, offline]);
  if (!offline) return null;
  return (
    <Animated.View
      testID="offline-band"
      pointerEvents="none"
      entering={FadeIn.duration(180)}
      exiting={FadeOut.duration(180)}
      style={[styles.band, { top, backgroundColor: t.colors.dangerSoft }]}
    >
      <Text
        style={[styles.text, { color: t.colors.danger }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        maxFontSizeMultiplier={1.2}
      >
        {text}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: OFFLINE_BAND,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  text: { fontSize: 12, lineHeight: 15, fontWeight: '800' },
});
