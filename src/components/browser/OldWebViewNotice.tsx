import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { Button, Icon } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { laterOldWebView, updateOldWebView, useOldWebViewNotice } from '@/wallet/webViewAge';

/**
 * 「WebView が古くなっています」 (the owner's decision of 2026-12-17, core/browser/webViewAge): a card of the app on
 * the browser's home and over the pages of the page screen, when the phone's WebView is too old for today's sites.
 * 「更新する」 opens the WebView's page in the Play Store; 「あとで」 puts it away for a day. It never stands in the way:
 * the browser works behind and under it all the same. Nothing on iOS, and nothing while the WebView is new enough.
 */
export function OldWebViewNotice({ style }: { style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const age = useOldWebViewNotice();
  if (!age) return null;
  return (
    <Animated.View
      testID="old-webview-notice"
      entering={FadeIn.duration(220)}
      exiting={FadeOut.duration(180)}
      accessibilityLiveRegion="polite"
      style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }, style]}
    >
      <View style={styles.head}>
        <View style={[styles.sign, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="reload" size={22} color={t.colors.accent} />
        </View>
        <Text accessibilityRole="header" style={[styles.title, { color: t.colors.ink }]}>
          {tl('WebView が古くなっています')}
        </Text>
      </View>
      <Text style={[styles.text, { color: t.colors.ink }]}>
        {tl('このスマホの WebView（版 {version}）は古いため、新しいサイトが正しく表示されないことがあります。Play ストアで「{app}」を更新してください。', {
          version: age.version,
          app: age.appName,
        })}
      </Text>
      <View style={styles.buttons}>
        <Button label={tl('更新する')} onPress={() => void updateOldWebView(age.packageName)} />
        <Button label={tl('あとで')} variant="ghost" onPress={laterOldWebView} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 20, gap: 14 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sign: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 18, lineHeight: 25, fontWeight: '800' },
  text: { fontSize: 15, lineHeight: 24, fontWeight: '600' },
  // One above the other: 「更新する」 is long in some languages (Aktualisieren).
  buttons: { gap: 4 },
});
