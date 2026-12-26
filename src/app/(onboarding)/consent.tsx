import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, Card, Icon, Screen, TickRow } from '@/components/ui';
import { CONSENT_PARTS, CONSENT_TICK, CONSENT_TITLE, legalUrl, type LegalPage } from '@/core/legal/consent';
import { t as tl, useLanguage } from '@/i18n';
import { useTheme } from '@/theme';
import { giveConsent } from '@/wallet/consent';
import { trySave } from '@/wallet/trySave';

/**
 * 1-0 ご利用についての注意: the very first screen, before there is a wallet, until the terms of use and the privacy policy
 * have been agreed to once (the owner's request of 2026-12-25, core/legal/consent). It says the owner's words and
 * nothing more. Once agreed, (onboarding)/_layout closes it and goes on to the welcome screen.
 *
 * The tick and the button stand at the end of what scrolls, not in a footer: on a small phone or with large text a
 * footer of both would leave no room to read, and a button alone there would be dead with its tick out of sight.
 */
export default function ConsentScreen() {
  const t = useTheme();
  const toast = useToast();
  const [ticked, setTicked] = useState(false);
  return (
    <Screen scroll titleCenter title={tl(CONSENT_TITLE)}>
      <Card style={styles.words}>
        {CONSENT_PARTS.map((p) => (
          <View key={p.heading} style={styles.part}>
            <Text accessibilityRole="header" style={[styles.heading, { color: t.colors.ink }]}>
              {tl(p.heading)}
            </Text>
            <Text style={[styles.text, { color: t.colors.ink }]}>{tl(p.text)}</Text>
          </View>
        ))}
      </Card>
      <Card style={styles.agree}>
        <PageRow page="terms" label={tl('利用規約')} />
        <PageRow page="privacy" label={tl('プライバシーポリシー')} />
        <TickRow label={tl(CONSENT_TICK)} ticked={ticked} onChange={setTicked} sentence />
      </Card>
      <Button
        label={tl('つぎへ')}
        trailingIcon="arrowRight"
        disabled={!ticked}
        onPress={async () => {
          if (await trySave(toast, () => giveConsent())) haptic.success();
        }}
      />
    </Screen>
  );
}

/** One of the two pages, read in the phone's own browser: the app's opens only with a wallet. */
function PageRow({ page, label }: { page: LegalPage; label: string }) {
  const t = useTheme();
  const toast = useToast();
  const language = useLanguage();
  return (
    <PressableScale
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void Linking.openURL(legalUrl(page, language)).catch(() => toast.show(tl('開けませんでした')))}
      style={styles.row}
    >
      <Text style={[styles.rowText, { color: t.colors.ink }]}>{label}</Text>
      <Icon name="external" size={22} color={t.colors.accent} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  words: { padding: 20, gap: 22 },
  part: { gap: 6 },
  heading: { fontSize: 18, lineHeight: 26, fontWeight: '800' },
  text: { fontSize: 15, lineHeight: 25, fontWeight: '600' },
  agree: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 12, gap: 2 },
  row: { minHeight: 52, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowText: { flex: 1, fontSize: 17, fontWeight: '800' },
});
