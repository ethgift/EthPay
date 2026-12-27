import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';

import { Button, Screen } from '@/components/ui';
import { FlowGem } from '@/components/ui/FlowGem';
import { t as tl } from '@/i18n';
import { alpha, fonts, useTheme } from '@/theme';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * 1-1 ようこそ: what the app is in one line, then new or restore. The gem
 * pops in alone, with no tile round it (the owner's trial of 2026-12-17:
 * BrandMark is the tile, should it come back), and the words follow one by
 * one, both lines a little see-through (85%).
 *
 * Nothing under the buttons: whom the phone's own lock lets in is said where it is chosen, in settings/passcode-way
 * (the owner, 2026-12-26).
 */
export default function WelcomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();

  const soft = alpha(t.colors.ink, 0.85);

  const start = () => {
    // 12 new words are made on the phone here; nothing is sent anywhere.
    wallet.startNewWallet();
    router.push('/pin-setup');
  };

  return (
    <Screen
      footer={
        <Animated.View entering={FadeInDown.delay(700).duration(420)} style={{ gap: 12 }}>
          <Button label={tl('新しいウォレット')} trailingIcon="arrowRight" onPress={start} />
          <Button label={tl('前のウォレットを使う')} variant="secondary" onPress={() => router.push('/import')} />
        </Animated.View>
      }
    >
      <View style={styles.center}>
        <Animated.View entering={ZoomIn.springify().damping(13).stiffness(160)}>
          <FlowGem testID="welcome-gem" height={GEM} />
        </Animated.View>
        <View style={styles.words}>
          <Animated.Text
            entering={FadeInDown.delay(380).duration(420)}
            style={[styles.name, { color: t.colors.ink }]}
            accessibilityRole="header"
          >
            EthPay
          </Animated.Text>
          <View accessible accessibilityLabel={tl('Web3のための、最もシンプルなウォレット')} style={styles.lines}>
            <Animated.Text entering={FadeInDown.delay(480).duration(420)} style={[styles.tagline, { color: soft }]}>
              {tl('Web3のための')}
            </Animated.Text>
            <Animated.Text entering={FadeInDown.delay(580).duration(420)} style={[styles.tagline, { color: soft }]}>
              {tl('最もシンプルなウォレット')}
            </Animated.Text>
          </View>
        </View>
      </View>
    </Screen>
  );
}

/** The gem's height: about what the tile of the icon took (168), so the words stay where they were. */
const GEM = 176;

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 34 },
  words: { alignItems: 'center', gap: 12 },
  name: { fontSize: 50, fontFamily: fonts.display, letterSpacing: -1 },
  lines: { alignItems: 'center' },
  tagline: { fontSize: 23, fontWeight: '800', lineHeight: 36, textAlign: 'center' },
});
