import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePress } from '@/components/motion/usePress';
import { Icon, Screen } from '@/components/ui';
import { knownWordCount } from '@/core/accounts/accounts';
import { t as tl } from '@/i18n';
import { flowGlow, flowGradient, useTheme } from '@/theme';
import { useBackupTarget, useWallet } from '@/wallet/WalletProvider';

/**
 * 6-2 バックアップの方法: cloud (encrypted with a password) or paper. Either one counts.
 *
 * Opened for any phrase, from its 「バックアップ」 row on the wallets screen, backed up or not. 「12の単語」 is said only of
 * a phrase made in the app, which has 12; one brought in may have 24, so no number is said of it (knownWordCount: the
 * phrase is not read for this).
 */
export default function BackupMethodScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  // The phrase this screen was opened for. Kept, as the target is let go once one way is done: coming back here for
  // the other way (「両方やると、もっと安心です」) is still for the same phrase.
  const target = useBackupTarget();
  const [walletId] = useState(target);
  const twelve = knownWordCount(wallet.accounts.wallets.find((w) => w.id === walletId)) === 12;
  const go = (to: '/cloud-backup' | '/backup') => {
    if (walletId) wallet.startBackup(walletId);
    router.push(to);
  };
  const cloudName = Platform.OS === 'ios' ? 'iCloud' : tl('Google ドライブ');
  // Each kind of phone has its own cloud, which the other cannot read: said before one is chosen, while paper is still
  // the other choice (the owner's decision D18, 2026-12-24; audit A4-I11).
  const os = Platform.OS === 'ios' ? 'iOS' : 'Android';

  return (
    <Screen title={tl('バックアップを\nどこに保管しますか？')} titleLines={2} back scroll stagger={false} contentStyle={styles.page}>
      <Choice
        onPress={() => go('/cloud-backup')}
        label={tl('クラウドに保存。かんたん。暗号化して{cloud}に保存。パスワードの設定が必要。{os}端末からのみ復旧できます', { cloud: cloudName, os })}
        style={{ minHeight: 216, paddingTop: PAD + 56 + 12, backgroundImage: flowGradient(t.flow.brand, 135), boxShadow: flowGlow(t.flow.brand, t.scheme) }}
      >
        <View style={styles.iconTopLeft}>
          <Icon name="cloudCheck" size={56} color={t.colors.onAction} />
        </View>
        <View style={[styles.chip, { backgroundColor: t.flow.brand.on }]}>
          <Text style={[styles.chipText, { color: t.flow.brand.stops[1] }]}>{tl('かんたん')}</Text>
        </View>
        <Text style={[styles.big, { color: t.colors.onAction }]}>{tl('クラウドに保存')}</Text>
        <Text style={[styles.small, { color: t.colors.onAction, opacity: 0.8 }]}>
          {tl('暗号化して{cloud}に保存', { cloud: cloudName })}
          {'\n'}{tl('パスワードの設定が必要')}
          {'\n'}{tl('{os}端末からのみ復旧できます', { os })}
        </Text>
      </Choice>

      <Choice
        onPress={() => go('/backup')}
        label={twelve ? tl('紙に書く。12の単語を紙に書いて保管します。') : tl('紙に書く。ひみつの言葉を紙に書いて保管します。')}
        style={{ minHeight: 196, paddingTop: PAD + 52 + 12, backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }}
      >
        <View style={styles.iconTopLeft}>
          <Icon name="pen" size={52} color={t.colors.ink} />
        </View>
        <Text style={[styles.big, { color: t.colors.ink }]}>{tl('紙に書く')}</Text>
        <Text style={[styles.small, { color: t.colors.sub }]}>{twelve ? tl('12の単語を紙に書いて保管します。') : tl('ひみつの言葉を紙に書いて保管します。')}</Text>
      </Choice>

      <Text style={[styles.footnote, { color: t.colors.sub }]}>{tl('両方やると、もっと安心です')}</Text>
    </Screen>
  );
}

function Choice({
  children,
  onPress,
  label,
  style,
}: {
  children: React.ReactNode;
  onPress: () => void;
  label: string;
  style: object;
}) {
  const press = usePress('scale');
  return (
    <Animated.View style={press.animatedStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[styles.choice, style]}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** A card's inner margin. Above the text it also keeps the icon's room, so longer lines make the card taller. */
const PAD = 24;

const styles = StyleSheet.create({
  // The footnote stays at the bottom while everything fits; with a large text size the screen scrolls.
  page: { flexGrow: 1 },
  choice: { borderRadius: 36, padding: PAD, justifyContent: 'flex-end', gap: 8 },
  iconTopLeft: { position: 'absolute', left: PAD, top: PAD },
  chip: {
    position: 'absolute',
    right: 20,
    top: 24,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    justifyContent: 'center',
  },
  chipText: { fontSize: 13, fontWeight: '800' },
  big: { fontSize: 26, fontWeight: '800' },
  small: { fontSize: 16, fontWeight: '700', lineHeight: 24 },
  footnote: { marginTop: 'auto', textAlign: 'center', fontSize: 15, fontWeight: '700' },
});
