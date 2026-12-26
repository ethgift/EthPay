import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { BackButton, Button, Icon, type IconName, Screen, StepBar } from '@/components/ui';
import { Sensitive } from '@/components/ui/Sensitive';
import { A11yBlocked } from '@/components/wallet/A11yBlocked';
import { WordsDenied } from '@/components/wallet/WordsDenied';
import { WordsUnread } from '@/components/wallet/WordsUnread';
import { t as tl } from '@/i18n';
import { fonts, useTheme } from '@/theme';
import { useBackupTarget } from '@/wallet/WalletProvider';
import { useSecretWords } from '@/wallet/useSecretWords';

/**
 * 1-2 ひみつの言葉の控え: the 12 (or 24) words to copy onto paper, dealt out
 * one after another in reading order. Screenshots are blocked and there is
 * no copy button on purpose.
 */
export default function BackupScreen() {
  const t = useTheme();
  const router = useRouter();
  const walletId = useBackupTarget();
  const secret = useSecretWords(walletId);
  // Come back to from 「バックアップ完了」: there is no phrase to show any more, so on to the screen before this one.
  useFocusEffect(
    useCallback(() => {
      if (!walletId) router.back();
    }, [walletId, router]),
  );
  // 24 words do not fit one screen: smaller cells, and the page scrolls.
  const long = secret.status === 'ready' && secret.words.length > 12;

  if (secret.status === 'blocked') return <A11yBlocked title={tl('いまは言葉を出せません')} names={secret.names} />;

  return (
    <Screen
      scroll={long}
      stagger={false}
      footer={
        <Button
          label={tl('書きました')}
          disabled={secret.status !== 'ready'}
          onPress={() => router.push('/word-check')}
        />
      }
    >
      <View style={styles.header}>
        <BackButton />
        <StepBar step={[1, 4]} />
        <View style={{ width: 48 }} />
      </View>
      <Text style={[t.type.h1, { color: t.colors.ink }]} accessibilityRole="header">
        {secret.status === 'ready' ? tl('{n}の言葉を\n紙に書いてください', { n: secret.words.length }) : tl('ひみつの言葉')}
      </Text>

      {secret.status === 'ready' ? (
        // Only accessibility tools may read the words (Android 14+; audit R2-M1).
        <Sensitive style={styles.grid}>
          {rowsOf3(secret.words).map((row, r) => (
            <View key={r} style={styles.row}>
              {row.map((w, c) => (
                <Animated.View
                  key={c}
                  entering={ZoomIn.delay(40 * (r * 3 + c)).springify().damping(14).stiffness(220)}
                  style={[styles.word, long && styles.wordSmall, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
                >
                  <Text style={[styles.n, { color: t.colors.accent }]}>{r * 3 + c + 1}</Text>
                  <Text style={[styles.w, long && styles.wSmall, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
                    {w}
                  </Text>
                </Animated.View>
              ))}
            </View>
          ))}
        </Sensitive>
      ) : secret.status === 'denied' ? (
        <WordsDenied retry={secret.retry} />
      ) : secret.status === 'unread' ? (
        <WordsUnread retry={secret.retry} />
      ) : null}

      <View style={styles.rules}>
        <Rule icon="pen" label={tl('紙に書く')} ok />
        <Rule icon="noPhoto" label={tl('写真はだめ')} />
        <Rule icon="noShare" label={tl('人に教えない')} />
      </View>
    </Screen>
  );
}

function rowsOf3<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 3) rows.push(items.slice(i, i + 3));
  return rows;
}

function Rule({ icon, label, ok }: { icon: IconName; label: string; ok?: boolean }) {
  const t = useTheme();
  const color = ok ? t.colors.ok : t.colors.danger;
  return (
    <View style={styles.rule}>
      <View style={[styles.ruleIcon, { backgroundColor: ok ? t.colors.okSoft : t.colors.dangerSoft }]}>
        <Icon name={icon} size={30} color={color} />
      </View>
      <Text style={[styles.ruleText, { color }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  grid: { gap: 10 },
  row: { flexDirection: 'row', gap: 10 },
  word: {
    flex: 1,
    height: 68,
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 13,
    justifyContent: 'center',
    gap: 1,
  },
  wordSmall: { height: 56, borderRadius: 18 },
  n: { fontSize: 13, fontFamily: fonts.numeric },
  w: { fontSize: 20, fontFamily: fonts.latinBold, letterSpacing: 0.2 },
  wSmall: { fontSize: 17 },
  rules: { flexDirection: 'row', justifyContent: 'space-between' },
  rule: { flex: 1, alignItems: 'center', gap: 8 },
  ruleIcon: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  ruleText: { fontSize: 15, fontWeight: '800' },
});
