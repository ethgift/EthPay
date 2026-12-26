import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { longAddress, groupedAddress } from '@/core/accounts/addressText';
import type { Account } from '@/core/accounts/accounts';
import { groupedLines } from '@/core/contacts/lookalike';
import { t as tl } from '@/i18n';
import { fonts, useTheme } from '@/theme';

import { AccountAvatar } from './AccountAvatar';

/**
 * Whose address and which (audit R2-M3, auth-gates-rpc.md §8): the account's picture and name, and the address
 * long enough to tell from a look-alike: 0x and 8 characters … 8 characters, in groups of four. A tap shows all
 * of it. A key imported on its own is marked so (it has no secret words behind it).
 *
 * Head and tail of four characters alone can be matched in seconds on a PC; eight and eight cannot.
 *
 * `whole`: all of it from the start, by fours on two lines over the card's whole width (the owner's decision D14 of
 * 2026-12-24, for 受け取る: there it is compared with what stands on another phone); what is beside it goes up to the name.
 */
export function OwnAddressCard({
  account,
  imported,
  compact,
  whole,
  trailing,
}: {
  account: Pick<Account, 'name' | 'icon' | 'color' | 'address'>;
  /** The account is a private key imported on its own. */
  imported?: boolean;
  /** Smaller, for a line inside another screen (the register). */
  compact?: boolean;
  /** The address is never shortened. */
  whole?: boolean;
  /** Beside the address, or, over a whole one, beside the name (the share button on the receive screen). */
  trailing?: ReactNode;
}) {
  const t = useTheme();
  const [all, setAll] = useState(false);
  const size = compact ? 16 : 18;
  return (
    <View style={[styles.card, compact ? styles.compact : null, { backgroundColor: t.colors.surface, boxShadow: compact ? t.shadows.none : t.shadows.soft }]}>
      <View style={styles.head}>
        <AccountAvatar icon={account.icon} color={account.color} size={compact ? 28 : 36} />
        <Text style={[styles.name, { color: t.colors.ink, fontSize: compact ? 16 : 18 }]} numberOfLines={1}>
          {account.name}
        </Text>
        {imported ? (
          <View style={[styles.badge, { backgroundColor: t.colors.raise }]}>
            <Text style={[styles.badgeText, { color: t.colors.sub }]}>{tl('鍵から読み込み')}</Text>
          </View>
        ) : null}
        {whole && trailing ? <View style={imported ? null : styles.end}>{trailing}</View> : null}
      </View>
      {whole ? (
        <View accessible accessibilityLabel={tl('アドレス {address}', { address: account.address })}>
          {groupedLines(account.address).map((line) => (
            // One line each, made smaller where the screen is narrow: a line that wraps breaks the fours.
            <Text key={line} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.addr, { color: t.colors.ink, fontSize: size }]}>
              {line}
            </Text>
          ))}
        </View>
      ) : (
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tl('アドレス {address}', { address: account.address })}
            accessibilityHint={all ? tl('アドレスを短くします') : tl('アドレスを全部出します')}
            onPress={() => setAll((x) => !x)}
            style={styles.addrBox}
          >
            {/* As many lines as large text needs: its end tells one's own addresses apart (audit A4, C323). */}
            <Text style={[styles.addr, { color: t.colors.ink, fontSize: size }]}>
              {all ? groupedAddress(account.address) : longAddress(account.address)}
            </Text>
          </Pressable>
          {trailing}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, paddingVertical: 14, paddingHorizontal: 18, gap: 10 },
  compact: { borderRadius: 18, paddingVertical: 10, paddingHorizontal: 14, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flexShrink: 1, fontWeight: '800' },
  badge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, marginLeft: 'auto' },
  badgeText: { fontSize: 13, fontWeight: '700' },
  end: { marginLeft: 'auto' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  addrBox: { flex: 1, minHeight: 44, justifyContent: 'center' },
  addr: { fontFamily: fonts.numeric, letterSpacing: 0.2 },
});
