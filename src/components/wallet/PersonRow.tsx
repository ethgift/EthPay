import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isAddress, type Address } from 'viem';

import { PressableScale } from '@/components/motion/PressableScale';
import { Icon } from '@/components/ui';
import type { Contact } from '@/core/contacts/contacts';
import { groupedLines } from '@/core/contacts/lookalike';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { AccountAvatar } from './AccountAvatar';

/**
 * A recipient row: the contact's avatar and name, or a plain icon and the short address. `whole`: an address without a
 * name is shown whole, by fours, on two lines (さいきん送った相手, audit A2-L2, D126); `alike` marks one that looks like
 * another address the owner knows.
 */
export function PersonRow({
  contact,
  address,
  onPress,
  right,
  whole,
  alike,
}: {
  contact?: Contact;
  address?: string;
  onPress?: () => void;
  right?: ReactNode;
  whole?: boolean;
  alike?: boolean;
}) {
  const t = useTheme();
  const addr = contact?.address ?? address ?? '';
  const full = whole && !contact && isAddress(addr, { strict: false });
  return (
    <PressableScale
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={full ? (alike ? tl('{address}。よく似たアドレスがあります', { address: addr }) : addr) : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={[full ? styles.tall : styles.person, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      {contact ? (
        <AccountAvatar icon={contact.icon} color={contact.color} size={44} />
      ) : (
        <View style={[styles.blank, { backgroundColor: alike ? t.colors.dangerSoft : t.colors.raise }]}>
          <Icon name={alike ? 'warning' : 'user'} size={22} color={alike ? t.colors.danger : t.colors.sub} />
        </View>
      )}
      <View style={{ flex: 1, gap: 1 }}>
        {contact ? (
          <Text style={[styles.personName, { color: t.colors.ink }]} numberOfLines={1}>
            {contact.name}
          </Text>
        ) : null}
        {full ? (
          groupedLines(addr as Address).map((line) => (
            // One line each, made smaller where it is narrow: a line that wraps breaks the fours.
            <Text key={line} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[t.type.num, styles.wholeLine, { color: t.colors.ink }]}>
              {line}
            </Text>
          ))
        ) : (
          <Text style={[contact ? styles.personAddr : styles.personName, { color: contact ? t.colors.sub : t.colors.ink }]}>
            {tl('{start} ・・ {end}', { start: addr.slice(0, 6), end: addr.slice(-4) })}
          </Text>
        )}
        {alike ? <Text style={[styles.alike, { color: t.colors.danger }]}>{tl('よく似たアドレスがあります')}</Text> : null}
      </View>
      {right}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tall: { minHeight: 72, paddingVertical: 12, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  wholeLine: { fontSize: 16, lineHeight: 22, letterSpacing: 0.5 },
  alike: { fontSize: 13, fontWeight: '800' },
  person: { height: 72, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  blank: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  personName: { fontSize: 18, fontWeight: '800' },
  personAddr: { fontSize: 13, fontWeight: '700' },
});
