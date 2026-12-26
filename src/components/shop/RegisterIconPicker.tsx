import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { pickRegisterIcon } from '@/wallet/pickRegisterIcon';

import { RegisterMark } from './RegisterMark';

/**
 * Choosing a レジ's icon (docs/SHOP.md), on the screen that makes one and in
 * its settings: a photo from the phone's own picker, cut square, or none.
 * Nothing is saved here: `onChange` gets the icon (or null) and the screen
 * keeps it.
 */
export function RegisterIconPicker({ icon, onChange }: { icon: string | null; onChange: (icon: string | null) => void }) {
  const t = useTheme();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const choose = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const got = await pickRegisterIcon();
      if (got === 'failed') toast.show(tl('この写真は使えませんでした。ほかの写真を選んでください'));
      else if (got) onChange(got);
    } catch {
      toast.show(tl('写真を選べませんでした'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 12 }}>
      <View style={styles.row}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={icon ? tl('アイコンをほかの写真にする') : tl('アイコンにする写真を選ぶ')}
          disabled={busy}
          onPress={() => void choose()}
        >
          <RegisterMark
            icon={icon}
            size={72}
            fallback={
              <View style={[styles.empty, { borderColor: t.colors.accent, backgroundColor: t.colors.accentSoft }]}>
                <Icon name="photo" size={30} color={t.colors.accent} strokeWidth={2.2} />
              </View>
            }
          />
        </PressableScale>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[styles.label, { color: t.colors.ink }]}>{tl('アイコン（なくてもかまいません）')}</Text>
          <Text style={[styles.hint, { color: t.colors.sub }]}>{tl('写真を四角く切り、小さくして、この端末にだけ残します。お客さんに見せるQRコードには入りません。')}</Text>
        </View>
      </View>
      <View style={styles.buttons}>
        <Button style={{ flex: 1 }} label={icon ? tl('ほかの写真にする') : tl('写真から選ぶ')} variant="secondary" icon="photo" disabled={busy} onPress={() => void choose()} />
        {icon ? <Button style={{ flex: 1 }} label={tl('アイコンを外す')} variant="ghost" disabled={busy} onPress={() => onChange(null)} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  empty: { width: 72, height: 72, borderRadius: 24, borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 16, fontWeight: '800' },
  hint: { fontSize: 13, fontWeight: '700', lineHeight: 19 },
  buttons: { flexDirection: 'row', gap: 10 },
});
