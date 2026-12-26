import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Button, sayOnIphone } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/**
 * 「ページを開けませんでした」 where a page of the browser should be, with 「もう一度」 (iPhone, 2026-12-24: a Wi-Fi with
 * no way out left the browser empty without a word).
 *
 * `page`: in the page's whole place. `line`: a strip at the foot of it, for a page that has not come yet and still may.
 * The rest is left free: an iPhone's own warning of a fraudulent site is drawn there, and is what the owner is to see.
 */
export function PageMissing({ over, onRetry }: { over: 'page' | 'line'; onRetry: () => void }) {
  const t = useTheme();
  const text = tl('ページを開けませんでした');
  useEffect(() => sayOnIphone(text), [text]);
  return (
    <Animated.View
      testID={`page-missing-${over}`}
      entering={FadeIn.duration(180)}
      style={[over === 'page' ? styles.page : styles.line, { backgroundColor: t.colors.bg }]}
    >
      <Text accessibilityLiveRegion="polite" style={[styles.text, over === 'line' && styles.beside, { color: t.colors.sub }]}>
        {text}
      </Text>
      <View>
        <Button label={tl('もう一度')} variant="secondary" onPress={onRetry} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 18, padding: 24 },
  // In the page's column, under the web view, which gives way by as much: nothing lies on it.
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 10 },
  text: { fontSize: 17, lineHeight: 25, fontWeight: '700', textAlign: 'center' },
  beside: { flex: 1, textAlign: 'left' },
});
