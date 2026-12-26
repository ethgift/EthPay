import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Icon, Screen } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { openAccessibilitySettings } from '@/wallet/a11yGuard';

/** What is said of the services that are on: by name when they could be read. */
export function blockedText(names: string): string {
  return names
    ? tl('{names}というアプリが、画面を読める設定になっています。そのアプリを止めてから、もう一度開いてください。', { names })
    : tl('画面を読めるアプリが有効になっています。そのアプリを止めてから、もう一度開いてください。');
}

/**
 * In place of a screen that shows or takes the secret words, while an accessibility service the app does not
 * know is on (the strict guard; audit R2-M1, accessibility-secrets.md §5 and §6).
 */
export function A11yBlocked({ title, names }: { title: string; names: string }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <Screen
      footer={
        <View style={styles.buttons}>
          <Button label={tl('ユーザー補助の設定を開く')} onPress={() => void openAccessibilitySettings()} />
          <Button label={tl('あとで')} variant="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        </View>
      }
    >
      <View style={styles.center}>
        <View style={[styles.mark, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={34} color={t.colors.danger} />
        </View>
        <Text style={[t.type.h1, styles.title, { color: t.colors.ink }]} accessibilityRole="header">
          {title}
        </Text>
        <Text style={[t.type.body, styles.body, { color: t.colors.sub }]}>{blockedText(names)}</Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 8 },
  mark: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  title: { textAlign: 'center' },
  body: { textAlign: 'center' },
  buttons: { gap: 10 },
});
