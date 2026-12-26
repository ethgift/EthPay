import { StyleSheet, Text, View } from 'react-native';

import { ORIGIN_LABEL, originOf } from '@/core/accounts/accounts';
import type { FormerWallet } from '@/core/accounts/former';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { type BackupTag, BackupTags, backupTags } from './BackupTags';

/**
 * The tags of the wallets screen; for one that was brought in, by what: that is what brings it back. Not in the caution
 * colour it has there: it warns of nothing here.
 */
function tagsOf({ backup, ...w }: FormerWallet['wallet']): BackupTag[] {
  if (backup === null) return [];
  return backup === 'imported' ? [{ label: ORIGIN_LABEL[originOf({ ...w, backup })], tone: 'plain' }] : backupTags({ ...w, backup });
}

/**
 * The wallets there were, on the sheet that asks before what is left of them is erased (audit A4-I166; owner, 2026-12-25).
 * Each once, with its addresses and its tags. The tags stand beside the address; over several, as they are for all of them.
 *
 * Only to be looked at: nobody vouches for the list any more (core/accounts/former). Nothing in it can be pressed or marked,
 * and no address is whole, so that nothing is sent to one from here.
 */
export function FormerWallets({ wallets }: { wallets: readonly FormerWallet[] }) {
  const t = useTheme();
  if (!wallets.length) return null;
  return (
    <View testID="former-wallets" style={[styles.box, { backgroundColor: t.colors.bg }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: t.colors.ink }]}>
        {tl('前にあったウォレット')}
      </Text>
      <Text style={[styles.small, { color: t.colors.sub }]}>{tl('この一覧は、消すともう見られません。')}</Text>
      <View style={styles.list}>
        {wallets.map((w, i) => {
          const several = w.addresses.length > 1;
          const tags = <BackupTags tags={tagsOf(w.wallet)} style={styles.tags} />;
          return (
            <View key={i} testID="former-wallet" accessible style={[styles.wallet, several ? styles.several : styles.one, { borderTopColor: t.colors.mute }]}>
              {several ? tags : null}
              <View style={styles.addresses}>
                {w.addresses.map((a, j) => (
                  <View key={j}>
                    {a.name === null ? null : <Text style={[styles.name, { color: t.colors.ink }]}>{a.name}</Text>}
                    <Text style={[styles.small, { color: t.colors.sub }]}>{tl('{head} ・・ {tail}', { head: a.address.slice(0, 6), tail: a.address.slice(-4) })}</Text>
                  </View>
                ))}
              </View>
              {several ? null : tags}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 20, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  title: { fontSize: 15, fontWeight: '800' },
  small: { fontSize: 13, fontWeight: '700', lineHeight: 19 },
  list: { marginTop: 10 },
  wallet: { paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth },
  // The tags beside the address where there is room, else under it.
  one: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12, rowGap: 6 },
  several: { alignItems: 'flex-start', gap: 8 },
  addresses: { maxWidth: '100%', gap: 6 },
  name: { fontSize: 16, fontWeight: '800' },
  tags: { maxWidth: '100%' },
});
