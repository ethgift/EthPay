// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme';
import { useDevLoopback } from '@/wallet/devLoopback';

/** What the band says (audit L35). */
export const DEV_BAND = '開発用のビルド：本物のお金を入れないでください';
/** What it says while the stand-in for the AI company is on (audit L36). */
export const STUB_BAND = 'AI ではなく、127.0.0.1 のスタブと話しています';

/**
 * A thin band over every screen of a development build (audit L35, D33).
 * A development build loads its JavaScript from wherever a link or the
 * network says, so a wallet with real money must never be kept in one; the
 * band says so on every screen, and the rules are in docs/EAS.md. It lies
 * in the gap the screens leave under the status bar, and lets every touch
 * through. Release builds (preview, production) never show it.
 */
export function DevBand() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { stub } = useDevLoopback();
  return (
    <View testID="dev-band" pointerEvents="none" style={[styles.band, { top: insets.top, backgroundColor: t.colors.dangerSoft }, stub ? styles.two : null]}>
      <Text style={[styles.text, { color: t.colors.danger }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {DEV_BAND}
      </Text>
      {/* While the stand-in for the AI company is on, on every screen (audit L36). */}
      {stub ? (
        <Text style={[styles.text, { color: t.colors.danger }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
          {STUB_BAND}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  band: { position: 'absolute', left: 0, right: 0, height: 15, alignItems: 'center', justifyContent: 'center', opacity: 0.92 },
  two: { height: 28 },
  text: { fontSize: 10, lineHeight: 13, fontWeight: '800' },
});
