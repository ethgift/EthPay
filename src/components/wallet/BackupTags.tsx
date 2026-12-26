import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { backupsOf, type Wallet } from '@/core/accounts/accounts';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';

export type BackupTag = { label: string; tone: 'danger' | 'ok' | 'warn' | 'plain' };

/** Brought in from outside (words or a key): in the caution colour, as it may be somebody else's (audit R2-L9). */
export const IMPORTED: BackupTag = { label: msg('外から読み込み'), tone: 'warn' };

const SAVED: Record<ReturnType<typeof backupsOf>[number], BackupTag> = {
  icloud: { label: msg('iCloudに保存済'), tone: 'ok' },
  google: { label: msg('Googleに保存済'), tone: 'ok' },
  paper: { label: msg('紙のメモで保管済'), tone: 'ok' },
};

/** One tag for each backup made, both when both were (owner, 2026-12-23); else that there is none, or where it came from. */
export function backupTags(w: Pick<Wallet, 'backup' | 'paper'>): BackupTag[] {
  if (w.backup === 'none') return [{ label: msg('バックアップ未完了'), tone: 'danger' }];
  const saved = backupsOf(w);
  return saved.length ? saved.map((b) => SAVED[b]) : [IMPORTED];
}

/** The tags side by side; one that has no room there goes onto a line of its own. With `onPress` each is a button. */
export function BackupTags({ tags, onPress, style }: { tags: BackupTag[]; onPress?: () => void; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const tones = {
    danger: { bg: t.colors.dangerSoft, fg: t.colors.danger },
    ok: { bg: t.colors.okSoft, fg: t.colors.ok },
    warn: { bg: t.colors.warnSoft, fg: t.colors.warn },
    plain: { bg: t.colors.raise, fg: t.colors.sub },
  };
  if (!tags.length) return null;
  return (
    <View testID="badges" style={[styles.tags, style]}>
      {tags.map((b) => {
        const look = [styles.tag, { backgroundColor: tones[b.tone].bg }];
        const words = <Text style={[styles.text, { color: tones[b.tone].fg }]}>{tl(b.label)}</Text>;
        return onPress ? (
          <Pressable key={b.label} accessibilityRole="button" hitSlop={8} onPress={onPress} style={look}>
            {words}
          </Pressable>
        ) : (
          <View key={b.label} style={look}>
            {words}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  // Grows with a large text size, and folds its words rather than running out of the card.
  tag: { minHeight: 24, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 12, justifyContent: 'center' },
  text: { fontSize: 12, fontWeight: '800' },
});
