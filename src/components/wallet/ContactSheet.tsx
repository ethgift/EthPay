import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button, Icon, Switch, TextField } from '@/components/ui';
import { ACCOUNT_COLORS, ACCOUNT_ICONS, type AccountColor, type AccountIcon } from '@/core/accounts/accounts';
import type { Contact } from '@/core/contacts/contacts';
import { groupedLines } from '@/core/contacts/lookalike';
import { t as tl, msg } from '@/i18n';
import { useTheme } from '@/theme';

import { AccountAvatar, accountGradient } from './AccountAvatar';

export type ContactPatch = Pick<Contact, 'name' | 'icon' | 'color' | 'trusted'>;

const ICON_LABEL: Record<AccountIcon, string> = { user: msg('人'), home: msg('家'), shop: msg('お店'), star: msg('星'), heart: msg('ハート'), key: msg('鍵') };

type Props = {
  contact: Contact | null;
  /** It looks like another address the owner knows (audit A2-M5, D98): 認証なしOK cannot be turned on. */
  alike?: boolean;
  authLabel: string;
  onClose: () => void;
  onSave: (patch: ContactPatch) => void;
  onDelete: () => void;
};

/**
 * Edit one address-book entry (Contacts mockup sheet): name, icon, colour
 * and 「認証なしOK」. Nothing is saved until the owner confirms with Face ID
 * or the PIN on 「○○で保存」.
 */
export function ContactSheet({ contact, alike, authLabel, onClose, onSave, onDelete }: Props) {
  const t = useTheme();
  const [draft, setDraft] = useState<ContactPatch | null>(null);
  const [forId, setForId] = useState<string | null>(null);
  if (contact && contact.id !== forId) {
    setForId(contact.id);
    setDraft({ name: contact.name, icon: contact.icon, color: contact.color, trusted: contact.trusted });
  }
  // Closed: the next time starts from what is saved, not from a change that was not (audit A4-I120).
  if (!contact && forId !== null) setForId(null);
  const d = draft;
  const set = (p: Partial<ContactPatch>) => setDraft((x) => (x ? { ...x, ...p } : x));

  return (
    <BottomSheet visible={!!contact} onClose={onClose} accessibilityLabel={tl('相手の編集')}>
      {contact && d ? (
        <View style={{ gap: 16 }}>
          <View style={styles.head}>
            <AccountAvatar icon={d.icon} color={d.color} size={64} />
            {/* Whole, by fours, on two lines (audit A2-M5, D98). */}
            <View style={{ flex: 1 }} accessible accessibilityLabel={contact.address}>
              {groupedLines(contact.address).map((line) => (
                <Text key={line} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[t.type.num, styles.full, { color: t.colors.sub }]} selectable>
                  {line}
                </Text>
              ))}
            </View>
          </View>
          <TextField label={tl('相手の名前')} value={d.name} maxLength={24} onChangeText={(name) => set({ name })} />
          <View style={styles.iconRow} role="group" aria-label={tl('アイコン')}>
            {ACCOUNT_ICONS.map((ic) => {
              const on = ic === d.icon;
              return (
                <Pressable
                  key={ic}
                  accessibilityRole="button"
                  accessibilityLabel={tl(ICON_LABEL[ic])}
                  aria-selected={on}
                  onPress={() => set({ icon: ic })}
                  style={[styles.iconBtn, { backgroundColor: on ? t.colors.accentSoft : t.colors.bg }]}
                >
                  <Icon name={ic} color={on ? t.colors.accent : t.colors.sub} />
                </Pressable>
              );
            })}
          </View>
          <View style={styles.colorRow} role="group" aria-label={tl('色')}>
            {ACCOUNT_COLORS.map((c: AccountColor) => (
              <Pressable
                key={c}
                accessibilityRole="button"
                accessibilityLabel={c}
                aria-selected={c === d.color}
                onPress={() => set({ color: c })}
                style={[
                  styles.colorBtn,
                  { backgroundImage: accountGradient(c), boxShadow: c === d.color ? `0 0 0 3px ${t.colors.bg}, 0 0 0 5px ${t.colors.accent}` : 'none' },
                ]}
              />
            ))}
          </View>
          <View style={[styles.trust, { backgroundColor: t.colors.bg }]}>
            <Text style={[styles.trustText, { color: t.colors.ink }]} nativeID="trust">
              {tl('認証なしOK')}
            </Text>
            <Switch value={d.trusted && !alike} onValueChange={(trusted) => set({ trusted })} accessibilityLabel={tl('認証なしOK')} disabled={alike} />
          </View>
          {alike ? <Text style={[styles.alike, { color: t.colors.danger }]}>{tl('よく似たアドレスがあるので、オンにできません。')}</Text> : null}
          <Button label={tl('{auth}で保存', { auth: tl(authLabel) })} disabled={!d.name.trim()} onPress={() => onSave(alike ? { ...d, trusted: false } : d)} />
          <Pressable accessibilityRole="button" onPress={onDelete} style={styles.delete}>
            <Text style={[styles.deleteText, { color: t.colors.danger }]}>{tl('アドレス帳から消す')}</Text>
          </Pressable>
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  full: { fontSize: 15, lineHeight: 21, letterSpacing: 0.5 },
  alike: { fontSize: 14, fontWeight: '800', marginTop: -8 },
  iconRow: { flexDirection: 'row', gap: 8 },
  iconBtn: { flex: 1, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  colorRow: { flexDirection: 'row', justifyContent: 'space-between' },
  colorBtn: { width: 44, height: 44, borderRadius: 22 },
  trust: { height: 64, paddingHorizontal: 16, borderRadius: 22, flexDirection: 'row', alignItems: 'center', gap: 12 },
  trustText: { flex: 1, fontSize: 17, fontWeight: '800' },
  delete: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  deleteText: { fontSize: 16, fontWeight: '800' },
});
