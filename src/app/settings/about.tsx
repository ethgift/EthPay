import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Screen } from '@/components/ui';
import { SettingsRow } from '@/components/ui/SettingsRow';
import { BrandMark } from '@/components/wallet/BrandMark';
import { CONTACT_MAIL, contactMail, ownPage } from '@/core/contact';
import { t as tl } from '@/i18n';
import { fonts, useTheme } from '@/theme';
import { thisApp } from '@/wallet/appInfo';
import { openOutside } from '@/wallet/openOutside';

/**
 * 設定 › アプリについて: the app's name and version, the ways to its developer, to the terms and to the privacy policy, and the notes
 * that the owners of the brands shown in the app ask for.
 *
 * お問い合わせ, 利用規約 and プライバシーポリシー: both stores want the policy within reach in the app, and Apple a way to
 * the developer; the terms are the ones agreed to on the first screen (core/legal/consent.ts). All lead out of the app,
 * to the phone's mail app and its browser (the owner's decision D17, 2026-12-24; core/contact.ts), and it says so: under
 * the mail's name, and once for the two pages, at the foot of their card (the owner's rule: nothing twice on a screen).
 * EthPay's site itself is not here: its card stands on the browser's home.
 *
 * JPYC: JPYC Inc. lets its name, ticker and logo be shown without asking in a wallet that really handles JPYC, as
 * long as the service says it is not official, in these three points (its guideline page,
 * https://corporate.jpyc.co.jp/company/presskit/, read 2026-12-17). The website says the same in its footer
 * (site/src/pages.js). The logo itself: wallet/tokenPicture.
 *
 * Uniswap and Aave: their pages are among the browser's first bookmarks, with their names and their sites' own icons. Neither
 * has been asked; what their owners ask of anyone is not to look like a partner (read 2026-12-27; the owner's yes the same
 * day, docs/store/APP_STORE_IOS.md 6).
 */
export default function AboutScreen() {
  const t = useTheme();
  const toast = useToast();
  const notes = [
    tl('EthPay は、JPYC株式会社による公式のサービス・コンテンツではありません。'),
    tl('「JPYC」は、JPYC株式会社の提供するステーブルコインです。'),
    tl('JPYC および JPYC ロゴは、JPYC株式会社の登録商標です。'),
  ];
  // A phone with no mail app: the address is copied, to write to from wherever its owner reads their mail.
  const noMailApp = () =>
    Clipboard.setStringAsync(CONTACT_MAIL).then(
      () => tl('メールのアプリを開けないので、宛先をコピーしました'),
      () => tl('開けませんでした'),
    );
  return (
    <Screen title={tl('アプリについて')} back scroll>
      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <BrandMark size={56} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, { color: t.colors.ink }]}>EthPay</Text>
          <Text style={[styles.version, { color: t.colors.sub }]}>{`v${Constants.expoConfig?.version ?? ''}`}</Text>
        </View>
      </View>
      <View style={[styles.rows, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <SettingsRow icon="mail" label={tl('お問い合わせ')} note={tl('メールのアプリが開きます')} onPress={() => void openOutside(toast, contactMail(thisApp()), noMailApp)} />
      </View>
      <View style={[styles.rows, styles.pages, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <SettingsRow icon="document" label={tl('利用規約')} onPress={() => void openOutside(toast, ownPage('/terms/'))} />
        <SettingsRow icon="document" label={tl('プライバシーポリシー')} onPress={() => void openOutside(toast, ownPage('/privacy/'))} />
        <Text style={[styles.lead, { color: t.colors.sub }]}>{tl('外部ブラウザで開きます')}</Text>
      </View>
      <View style={[styles.card, styles.notes, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: t.colors.ink }]}>
          {tl('JPYC について')}
        </Text>
        {notes.map((note) => (
          <Text key={note} style={[styles.note, { color: t.colors.sub }]}>
            {note}
          </Text>
        ))}
      </View>
      <View style={[styles.card, styles.notes, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text style={[styles.note, { color: t.colors.sub }]}>{tl('Uniswap と Aave の名称とロゴは、それぞれの権利者のものです。EthPay は、どちらとも提携していません。')}</Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 20, borderRadius: 28, marginBottom: 16 },
  rows: { borderRadius: 28, overflow: 'hidden', marginBottom: 16 },
  pages: { paddingBottom: 16 },
  // Under the names, past the icons (SettingsRow).
  lead: { fontSize: 13, lineHeight: 18, fontWeight: '700', paddingLeft: 78, paddingRight: 20 },
  notes: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
  name: { fontSize: 24, fontFamily: fonts.display },
  version: { fontSize: 16, fontFamily: fonts.numeric, marginTop: 2 },
  heading: { fontSize: 18, fontWeight: '800' },
  note: { fontSize: 15, lineHeight: 23, fontWeight: '600' },
});
