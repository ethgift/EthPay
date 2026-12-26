import { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Decoded } from '@/core/decode/decode';
import { signedContent } from '@/core/decode/signedText';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** Below this much out of sight nothing is said to be left: a phone rounds what it measures (a line is 23 high). */
const SLACK = 8;

/**
 * What a site asks to have signed, exactly as it came, in a box that scrolls. A text that does not fit says so at the
 * box's lower edge until its end is reached (audit A4-I18): with empty lines put after its first words it had looked
 * finished there. Nothing in the text is folded or changed for it. The mark lies over the box, so nothing on the sheet
 * moves when it comes or goes, and it is not read out: a screen reader reads the text whole. `small`: as the rows of
 * くわしく見る are written.
 */
export function SignedText({ text, plate, small }: { text: string; plate: string; small?: boolean }) {
  const t = useTheme();
  const seen = useRef({ box: 0, content: 0, at: 0 });
  const [more, setMore] = useState(false);
  const measured = (part: Partial<typeof seen.current>) => {
    Object.assign(seen.current, part);
    const { box, content, at } = seen.current;
    setMore(box > 0 && content - box - at > SLACK);
  };
  return (
    <View>
      <ScrollView
        testID="signed-text"
        style={[styles.box, { backgroundColor: plate }]}
        // The padding is the text's, not the box's: on the box, the end of a long text stays under the edge.
        contentContainerStyle={styles.inside}
        nestedScrollEnabled
        scrollEventThrottle={16}
        onLayout={(e) => measured({ box: e.nativeEvent.layout.height })}
        onContentSizeChange={(_, height) => measured({ content: height })}
        onScroll={(e) => measured({ at: e.nativeEvent.contentOffset.y })}
      >
        <Text style={[small ? styles.small : styles.text, { color: t.colors.ink }]} selectable>
          {text}
        </Text>
      </ScrollView>
      {more ? (
        <View style={[styles.more, { backgroundColor: plate }]} pointerEvents="none" aria-hidden>
          <Text style={[styles.moreText, { color: t.colors.accent }]}>{tl('続きがあります')}</Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * In くわしく見る: what a site's typed data has signed, where the rows do not say it (audit A4-I29). Nothing where they
 * do. Worked out here, so only when the details are opened.
 */
export function SignedContent({ decoded, typedData, plate }: { decoded: Decoded; typedData: string; plate: string }) {
  const t = useTheme();
  const content = useMemo(() => signedContent(decoded, typedData), [decoded, typedData]);
  if (!content) return null;
  return (
    <View style={styles.content}>
      <Text style={[styles.note, { color: t.colors.sub }]}>{content.with ? tl('いっしょに署名する中身') : tl('署名する中身')}</Text>
      <SignedText text={content.text} plate={plate} small />
      {content.cut ? <Text style={[styles.note, { color: t.colors.sub }]}>{tl('長いので、途中まで出しています。')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { maxHeight: 160, borderRadius: 18 },
  inside: { padding: 14 },
  text: { fontSize: 15, fontWeight: '600', lineHeight: 23 },
  small: { fontSize: 13, fontWeight: '600', lineHeight: 20 },
  content: { gap: 4 },
  note: { fontSize: 13, fontWeight: '800' },
  more: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 4, paddingBottom: 8, borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  moreText: { fontSize: 13, fontWeight: '800', textAlign: 'center' },
});
