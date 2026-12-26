import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { Icon } from '@/components/ui';
import type { SiteLink } from '@/core/browser/bookmarks';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { BookmarkGrid } from './BookmarkGrid';

type Props = {
  /** The bookmarks, in their owner's order. */
  marks: SiteLink[];
  /** The room the shelf has: its width, and the height of its heading and the icons under it. */
  width: number;
  height: number;
  /** Open a bookmark's page. */
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
  /** Put a bookmark at another place in the order (0 is the first). */
  onMove: (url: string, to: number) => void;
};

const PAD = 10;

/**
 * 3-1 開いているタブ — ブックマークの棚: the bookmarks as a grid of the
 * sites' own icons at the foot of the panel of open tabs, scrolling on
 * its own (BookmarkGrid: a press opens the page; holding an icon makes
 * them loose, to take out or drag to another place). 「完了」 beside the
 * heading ends the arranging.
 */
export function BookmarkShelf({ marks, width, height, onOpen, onRemove, onMove }: Props) {
  const t = useTheme();
  const [editing, setEditing] = useState(false);
  return (
    <View style={{ height }}>
      <View style={styles.head}>
        <Text style={[styles.label, { color: t.colors.sub }]} accessibilityRole="header">
          {tl('Webアプリ')}
        </Text>
        {editing ? <DoneArranging onPress={() => setEditing(false)} /> : null}
      </View>
      {marks.length ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <BookmarkGrid
            marks={marks}
            width={width - PAD * 2}
            editing={editing}
            onEditing={setEditing}
            onOpen={onOpen}
            onRemove={onRemove}
            onMove={onMove}
            ground={t.colors.raise}
            style={styles.grid}
          />
        </ScrollView>
      ) : (
        <View style={styles.empty}>
          <Icon name="starLine" size={22} color={t.colors.sub} />
          <Text style={[styles.emptyText, { color: t.colors.sub }]}>{tl('タブの ☆ を押すと、ここに並びます')}</Text>
        </View>
      )}
    </View>
  );
}

/**
 * 「編集」: the way into arranging the bookmarks without holding one (the browser's home, at the right end of the
 * heading 「Webアプリ」; brought back by the owner, 2026-12-17). The cards come loose as they do under a held finger,
 * and 「完了」 takes its place until they are put back to rest.
 */
export function StartArranging({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tl('Webアプリを編集する')}
      hitSlop={8}
      onPress={onPress}
      style={[styles.done, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <Text style={[styles.doneText, { color: t.colors.accent }]}>{tl('編集')}</Text>
    </Pressable>
  );
}

/** 「完了」: the way out of arranging the bookmarks, shown only while they are loose. */
export function DoneArranging({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tl('並べ替えを終える')}
      hitSlop={8}
      onPress={onPress}
      style={[styles.done, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <Text style={[styles.doneText, { color: t.colors.accent }]}>{tl('完了')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: { height: 36, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 14, fontWeight: '800' },
  done: { height: 30, paddingHorizontal: 14, borderRadius: 15, justifyContent: 'center' },
  doneText: { fontSize: 14, fontWeight: '800' },
  scroll: { flex: 1 },
  // Room over the first row: a lifted icon is a little larger, and its red button must not be cut off.
  content: { flexGrow: 1, paddingHorizontal: PAD, paddingTop: 6, paddingBottom: 6 },
  // To the foot of the shelf, so a press anywhere under the icons ends the arranging.
  grid: { flexGrow: 1 },
  empty: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24, paddingBottom: 12 },
  emptyText: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
});
