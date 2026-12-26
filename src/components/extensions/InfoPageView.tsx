// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { Image, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui';
import { hostOfUrl, type InfoPage } from '@/core/extensions/page';
import { formatDateTime } from '@/i18n/dates';
import { useTheme } from '@/theme';

import { PriceChart } from './PriceChart';

/**
 * An information page (AI拡張 情報の画面) as the app draws it: one of three
 * fixed templates, every text in the app's own type, framed as words the
 * AI wrote from the web, with the date and the sites they came from. There
 * is nothing on it to tap: no links, no addresses, no buttons that send.
 * `imageUri`: the picture the app kept (pageStore.imageUri), or null.
 */
export function InfoPageView({ page, imageUri, plate, compact }: { page: InfoPage; imageUri: string | null; plate: string; compact?: boolean }) {
  const t = useTheme();
  const hosts = [...new Set(page.sources.map(hostOfUrl).filter(Boolean))];
  return (
    <View style={{ gap: 14 }}>
      <View style={[styles.frame, { backgroundColor: t.colors.raise }]}>
        <Icon name="globe" size={16} color={t.colors.sub} />
        <Text style={[styles.frameText, { color: t.colors.sub }]}>
          AI がウェブから まとめた画面・{formatDateTime(page.writtenAt * 1000)}
        </Text>
      </View>
      <Text style={[styles.title, { color: t.colors.ink }]}>{page.title}</Text>
      <Text style={[styles.summary, { color: t.colors.ink }]}>{page.summary}</Text>

      {page.chart ? <PriceChart feed={page.chart.feed} range={page.chart.range} style={page.chart.style} plate={plate} /> : null}

      {page.image ? (
        <View style={[styles.imageBox, { backgroundColor: plate }]}>
          {imageUri && page.image.kept ? (
            <Image
              source={{ uri: imageUri }}
              accessibilityLabel={page.image.alt}
              // Never a ribbon or a hair, whatever the stored size says (audit A4-WD-8).
              style={{ width: '100%', aspectRatio: Math.min(4, Math.max(1 / 4, page.image.kept.width / page.image.kept.height || 1)), borderRadius: 14 }}
              resizeMode="contain"
            />
          ) : (
            <View style={styles.noImage}>
              <Icon name="noPhoto" size={28} color={t.colors.sub} />
              <Text style={[styles.note, { color: t.colors.sub, textAlign: 'center' }]}>画像はまだ取ってきていません（{hostOfUrl(page.image.url)}）</Text>
            </View>
          )}
          <Text style={[styles.note, { color: t.colors.sub }]}>
            {page.image.alt}・画像は {hostOfUrl(page.image.url)} から（{hostOfUrl(page.image.page)} のページにあったもの）。画像の中身は、アプリでは確かめていません
          </Text>
        </View>
      ) : null}

      {(compact ? page.texts.slice(0, 1) : page.texts).map((x, i) => (
        <View key={i} style={{ gap: 4 }}>
          <Text style={[styles.heading, { color: t.colors.ink }]}>{x.heading}</Text>
          <Text style={[styles.body, { color: t.colors.ink }]} numberOfLines={compact ? 3 : undefined}>
            {x.body}
          </Text>
        </View>
      ))}
      {compact && page.texts.length > 1 ? <Text style={[styles.note, { color: t.colors.sub }]}>ほか {page.texts.length - 1} 件</Text> : null}

      {hosts.length ? <Text style={[styles.note, { color: t.colors.sub }]}>出典（AI が読んだサイト）: {hosts.join('、')}</Text> : null}
      <Text style={[styles.note, { color: t.colors.sub }]}>文は AI が書いたもので、まちがいがあるかもしれません。投資の助言ではありません。</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 },
  frameText: { fontSize: 12, fontWeight: '700' },
  title: { fontSize: 22, fontWeight: '800' },
  summary: { fontSize: 16, fontWeight: '600', lineHeight: 24 },
  imageBox: { borderRadius: 20, padding: 14, gap: 8 },
  noImage: { height: 140, alignItems: 'center', justifyContent: 'center', gap: 8 },
  heading: { fontSize: 17, fontWeight: '800' },
  body: { fontSize: 15, fontWeight: '600', lineHeight: 23 },
  note: { fontSize: 12, fontWeight: '600', lineHeight: 18 },
});
