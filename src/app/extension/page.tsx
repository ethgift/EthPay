// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { InfoPageView } from '@/components/extensions/InfoPageView';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Button, Screen } from '@/components/ui';
import { useTheme } from '@/theme';
import { pageStore, usePages } from '@/wallet/pageStore';

/** AI拡張 情報の画面: one kept page, as the app draws it. It can only be looked at, or removed. */
export default function PageScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const entry = usePages().find((e) => e.id === id);
  const [removing, setRemoving] = useState(false);
  // The picture's hash is checked once per page shown, not on every draw.
  const imageUri = useMemo(() => (entry ? pageStore.imageUri(entry.page) : null), [entry]);

  if (!entry) {
    return (
      <Screen title="画面が見つかりません" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>消したか、端末の外で書きかえられたため、表示しません。</Text>
      </Screen>
    );
  }
  return (
    // The header is the app's own words: the AI's title stands inside the page, under 「AI がウェブからまとめた画面」, where
    // it cannot pass for a notice of the app's (audit A4-PI-12).
    <Screen title="情報の画面" back scroll>
      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <InfoPageView page={entry.page} imageUri={imageUri} plate={t.colors.bg} />
      </View>
      <Button label="この画面を消す" variant="secondary" onPress={() => setRemoving(true)} />
      <BottomSheet visible={removing} onClose={() => setRemoving(false)} accessibilityLabel="画面を消す">
        <View style={{ gap: 14 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>この画面を消しますか？</Text>
          {/* As for a recipe (the AI拡張 tab): what is removed does not come back (found 2026-12-17: nothing was said here). */}
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>消すと、保存した画像といっしょに、元にもどせません。もう一度見るには、AIと作り直します。</Text>
          <Button
            label="消す"
            variant="danger"
            onPress={() => {
              pageStore.remove(entry.id);
              setRemoving(false);
              toast.show('消しました');
              router.back();
            }}
          />
          <Button label="キャンセル" variant="secondary" onPress={() => setRemoving(false)} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 20, gap: 12 },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
});
