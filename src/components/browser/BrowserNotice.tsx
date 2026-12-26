import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, TickRow } from '@/components/ui';
import { NOTICE_TEXT, NOTICE_TITLE } from '@/core/browser/homeNotice';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { agreeToBrowserNotice } from '@/wallet/browserNotice';
import { trySave } from '@/wallet/trySave';

/**
 * 7-4 ブラウザを使う前に: the notice shown in place of the browser until
 * its owner has agreed to it once (the owner's decision of 2026-12-17,
 * core/browser/homeNotice). A card of the app, not a system alert: what
 * the Web apps are (other parties' sites, at one's own risk), a tick
 * 「了解」, and the button that only the tick makes live. While it shows,
 * nothing of the browser is drawn at all: no search field, no bookmark,
 * no recent site, no page.
 *
 * It stands on the browser's home, and on the page screen for every way
 * in that does not pass the home (a link read from a QR code, a link in
 * the history, a token's site): the bookmarks are on that screen's panel
 * too.
 */
export function BrowserNotice({ onAgreed }: { onAgreed?: () => void }) {
  const t = useTheme();
  const toast = useToast();
  const [ticked, setTicked] = useState(false);
  return (
    <View testID="browser-notice" style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      <View style={styles.head}>
        <View style={[styles.sign, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="external" size={24} color={t.colors.accent} />
        </View>
        <Text accessibilityRole="header" style={[styles.title, { color: t.colors.ink }]}>
          {tl(NOTICE_TITLE)}
        </Text>
      </View>
      <Text style={[styles.text, { color: t.colors.ink }]}>{tl(NOTICE_TEXT)}</Text>
      <TickRow label={tl('了解')} ticked={ticked} onChange={setTicked} />
      <Button
        label={tl('ブラウザを使う')}
        disabled={!ticked}
        onPress={async () => {
          if (!(await trySave(toast, () => agreeToBrowserNotice()))) return;
          haptic.success();
          onAgreed?.();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 30, padding: 22, gap: 18 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sign: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 20, lineHeight: 27, fontWeight: '800' },
  text: { fontSize: 16, lineHeight: 27, fontWeight: '600' },
});
