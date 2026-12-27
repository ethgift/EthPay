import { Linking, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, Card, Icon, Screen } from '@/components/ui';
import { CONSENT_BUTTON, CONSENT_PARTS, CONSENT_TITLE, legalUrl, type LegalPage } from '@/core/legal/consent';
import { t as tl, useLanguage } from '@/i18n';
import { useTheme } from '@/theme';
import { giveConsent } from '@/wallet/consent';
import { trySave } from '@/wallet/trySave';

/**
 * 1-0 ご利用についての注意: the very first screen, before there is a wallet, until the terms of use and the privacy policy
 * have been agreed to once (the owner's request of 2026-12-25, core/legal/consent). It says the owner's words and
 * nothing more. Once agreed, (onboarding)/_layout closes it and goes on to the welcome screen.
 *
 * One button agrees and goes on, always in sight at the bottom, with the two pages right over it (the owner,
 * 2026-12-27: the button after a tick was off the screen, and nothing said so). With large text the three stand at the
 * end of what scrolls instead: pinned, they would leave no room to read.
 */
export default function ConsentScreen() {
  const toast = useToast();
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const agree = (
    <View style={styles.agree}>
      <View style={styles.pages}>
        <PageLink page="terms" label={tl('利用規約')} />
        <PageLink page="privacy" label={tl('プライバシーポリシー')} />
      </View>
      <Button
        sentence
        label={tl(CONSENT_BUTTON)}
        onPress={async () => {
          if (await trySave(toast, () => giveConsent())) haptic.success();
        }}
      />
    </View>
  );
  const pinned = fontScale <= 1.3;
  return (
    <Screen scroll titleCenter title={tl(CONSENT_TITLE)} footer={pinned ? agree : undefined}>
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
      {pinned ? null : agree}
    </Screen>
  );
}

/** One of the two pages, read in the phone's own browser: the app's opens only with a wallet. */
function PageLink({ page, label }: { page: LegalPage; label: string }) {
  const t = useTheme();
  const toast = useToast();
  const language = useLanguage();
  return (
    <PressableScale
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void Linking.openURL(legalUrl(page, language)).catch(() => toast.show(tl('開けませんでした')))}
      style={styles.page}
    >
      <Text style={[styles.pageText, { color: t.colors.ink }]}>{label}</Text>
      <Icon name="external" size={18} color={t.colors.accent} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  words: { padding: 20, gap: 22 },
  part: { gap: 6 },
  heading: { fontSize: 18, lineHeight: 26, fontWeight: '800' },
  text: { fontSize: 15, lineHeight: 25, fontWeight: '600' },
  agree: { gap: 8 },
  // Side by side, or one under the other where their names are too long for that.
  pages: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 12 },
  page: { minHeight: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 6 },
  pageText: { flexShrink: 1, fontSize: 15, fontWeight: '800' },
});
