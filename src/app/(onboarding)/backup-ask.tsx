import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Icon, Points, Screen } from '@/components/ui';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * What takes the money with it when there is no backup. A new phone too: the key is not moved to it with the other apps,
 * so the money is gone once the old one is erased (the owner's words of 2026-12-24, D11; audit A4-L95).
 */
const LOST_WHEN = [msg('このアプリが削除された時。'), msg('この端末を紛失した時。'), msg('端末を買い替えて、前の端末を消した時。')];

/** A screen shorter than this has a smaller picture, so that the question, the note and the buttons are in view at once. */
const SHORT = 720;

/**
 * 6-1 バックアップを取りますか？ Right after a new phrase is made, and from
 * the home banner. Never forced: 「後で」 goes home and the banner stays.
 */
export default function BackupAskScreen() {
  const t = useTheme();
  const router = useRouter();
  const { backupWalletId } = useWallet();
  // The home banner opens this screen for a wallet made earlier (`later`): 「ウォレットができました」 is said only
  // right after one is made (found 2026-12-17: the banner sets the wallet to back up too, and the pill came with it).
  const { later } = useLocalSearchParams<{ later?: string }>();
  const justCreated = backupWalletId !== null && later !== '1';
  const short = useWindowDimensions().height < SHORT;
  const insets = useSafeAreaInsets();

  return (
    <Screen
      // Nothing is pinned: where it does not fit (a small phone, a large text size), all of it scrolls, and the note is
      // passed on the way to the buttons. Pinned with them, it was higher than the screen in the iPhone's larger text
      // sizes: neither button could be brought up, and this screen has no way back.
      scroll
      stagger={false}
      contentStyle={[styles.fill, { paddingBottom: insets.bottom + 24 }]}
    >
      <View style={[styles.center, short && styles.centerShort]}>
        {justCreated ? (
          <View style={[styles.pill, { backgroundColor: t.colors.okSoft }]}>
            <Icon name="check" size={20} color={t.colors.ok} />
            <Text style={[styles.pillText, { color: t.colors.ok }]}>{tl('ウォレットができました')}</Text>
          </View>
        ) : null}
        <View style={styles.art} aria-hidden>
          <View style={[styles.phone, short && styles.phoneShort, { backgroundColor: t.colors.surface }]}>
            <Icon name="phone" size={short ? 32 : 42} color={t.colors.ink} />
          </View>
          <Icon name="doubleChevron" color={t.colors.mute} />
          <View style={[styles.shield, short && styles.shieldShort, { backgroundColor: t.colors.accent, boxShadow: t.shadows.float }]}>
            <Icon name="shieldCheck" size={short ? 38 : 52} color={t.colors.onAccent} />
          </View>
        </View>
        <Text style={[t.type.h1, styles.title, { color: t.colors.ink }]} accessibilityRole="header">
          {tl('バックアップを\n取りますか？')}
        </Text>
      </View>
      {/* At the bottom of the screen where all fits: the part above it takes the room there is. */}
      <View style={styles.end}>
        <View style={styles.note}>
          <Text style={[styles.noteText, { color: t.colors.sub }]}>{tl('バックアップがないと、以下の場合にこのアカウント内の資金は全て失われます。')}</Text>
          <Points items={LOST_WHEN.map((when) => tl(when))} color={t.colors.sub} style={styles.noteText} />
        </View>
        <Button label={tl('今すぐやる')} trailingIcon="arrowRight" onPress={() => router.push('/backup-method')} />
        <Button label={tl('後で')} variant="secondary" onPress={() => router.replace('/')} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 32 },
  centerShort: { gap: 20 },
  // Grows with its words: they take two lines in the larger text sizes.
  pill: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 22 },
  pillText: { flexShrink: 1, fontSize: 16, fontWeight: '800' },
  art: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  phone: { width: 88, height: 88, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  phoneShort: { width: 64, height: 64, borderRadius: 22 },
  shield: { width: 112, height: 112, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  shieldShort: { width: 80, height: 80, borderRadius: 28 },
  title: { fontSize: 32, lineHeight: 44, textAlign: 'center' },
  end: { gap: 12 },
  // Left-aligned: a long line centred is hard to read (owner, 2026-12-17).
  note: { marginHorizontal: 4, marginBottom: 4 },
  noteText: { fontSize: 13, lineHeight: 22, fontWeight: '600', textAlign: 'left' },
});
