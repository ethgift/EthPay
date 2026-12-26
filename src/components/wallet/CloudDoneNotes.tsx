import { StyleSheet, Text, View } from 'react-native';

import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/**
 * What is said once a secret phrase is in the cloud (6-3), on its last screen and, when the lock took that screen away,
 * on the home screen. The first two are the owner's words (2026-12-22). Left-aligned: a long line centred is hard to
 * read (owner, 2026-12-17). `cloud`: its name; `where`: the account, or null when Google does not say it; `oldLeft`: an
 * earlier file could not be removed.
 */
export function CloudDoneNotes({ cloud, where, oldLeft }: { cloud: string; where: string | null; oldLeft: boolean }) {
  const t = useTheme();
  return (
    <View style={styles.notes}>
      <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('ひみつの言葉を暗号化して{cloud}に保存しました。', { cloud })}</Text>
      <Text testID="cloud-done-keep" style={[t.type.body, { color: t.colors.danger }]}>
        {tl('暗号化を解くパスワードは厳重に保管してください。紛失するとバックアップが使えなくなります。')}
      </Text>
      {oldLeft ? (
        <Text testID="cloud-done-left" style={[t.type.body, { color: t.colors.ink }]}>
          {tl('前のバックアップを消せませんでした。前のパスワードでまだ開けます。もう一度保存すると消えます。')}
        </Text>
      ) : null}
      {where ? (
        <Text testID="cloud-done-where" style={[t.type.body, { color: t.colors.sub }]}>
          {tl('保存先：{where}', { where })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  notes: { alignSelf: 'stretch', gap: 12 },
});
