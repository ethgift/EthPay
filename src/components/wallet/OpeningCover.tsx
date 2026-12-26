import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { cancelAnimation, Easing, FadeOut, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DoneRing } from '@/components/motion/DoneRing';
import { useMotion } from '@/components/motion/useMotion';
import { FlowGem } from '@/components/ui/FlowGem';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { openingCover } from '@/wallet/openingCover';

/** Sky, blue and violet, the gem's colours, as the lock screen's PIN dots run through them. */
const DOTS = ['#4CC3FF', '#1F5BFF', '#8D63FF'] as const;

/** With the done ring: how long it stands before the gem and its dots take its place, if the home screen is still not drawn (ms). */
export const RING_STANDS_MS = 1300;

/**
 * Between the lock screen and the home screen's first frame (wallet/openingCover): the lock screen's ground, and in
 * the place of the lock screen's done ring, either that ring (opened with the PIN: it plays here, the wallet already
 * open under it) or the app's gem with its colours flowing and three small dots that brighten one after another (Face
 * ID or the fingerprint; and after the ring, if the home screen is slow). Everything moves on the UI thread, so it
 * keeps moving while the home screen is being drawn. It fades as it goes, showing the home screen under it.
 */
export function OpeningCover() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // Read once: the cover is raised before it is shown, and not raised again while it stands.
  const [ring] = useState(() => openingCover.ring());
  return (
    <Animated.View
      testID="opening-cover"
      exiting={FadeOut.duration(220)}
      style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen, paddingTop: insets.top, paddingBottom: insets.bottom + 40 }]}
      accessible
      accessibilityLabel={tl('開いています')}
      accessibilityLiveRegion="polite"
    >
      {/* Where the lock screen's done ring stood (PinPad: the part above the keys). */}
      <View style={styles.top}>{ring ? <RingThenGem /> : <Gem />}</View>
      {/* The room the lock screen's keys took (NumberPad: four rows of keys, 12 apart), so the ring stands where it stood. */}
      <View style={{ height: 4 * t.size.key + 36 }} />
    </Animated.View>
  );
}

/** The app's gem, its colours flowing, over three dots that brighten in turn. */
function Gem() {
  return (
    <View testID="opening-cover-gem" style={styles.gem}>
      <FlowGem height={92} period={2400} />
      <View style={styles.dots}>
        {DOTS.map((c, i) => (
          <Dot key={c} color={c} index={i} />
        ))}
      </View>
    </View>
  );
}

/** The done ring as the lock screen played it (same size, same place); the gem takes its place after RING_STANDS_MS. */
function RingThenGem() {
  const { reduced } = useMotion();
  const later = useSharedValue(0);
  useEffect(() => {
    later.set(withDelay(RING_STANDS_MS, withTiming(1, { duration: reduced ? 0 : 300 })));
    return () => cancelAnimation(later);
  }, [later, reduced]);
  const ringStyle = useAnimatedStyle(() => ({ opacity: 1 - later.value }));
  const gemStyle = useAnimatedStyle(() => ({ opacity: later.value }));
  return (
    <>
      <Animated.View testID="opening-cover-ring" style={ringStyle}>
        <DoneRing state="done" appear size={112} accessibilityLabel={tl('確認しました')} />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, styles.center, gemStyle]} pointerEvents="none">
        <Gem />
      </Animated.View>
    </>
  );
}

/** One of the three dots: brightens and grows a little in its turn, again and again. Still when motion is reduced. */
function Dot({ color, index }: { color: string; index: number }) {
  const { reduced } = useMotion();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) {
      p.set(1);
      return;
    }
    const ease = Easing.inOut(Easing.quad);
    p.set(withDelay(index * 180, withRepeat(withSequence(withTiming(1, { duration: 420, easing: ease }), withTiming(0, { duration: 420, easing: ease }), withTiming(0, { duration: 300 })), -1)));
    return () => cancelAnimation(p);
  }, [p, index, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: 0.35 + 0.65 * p.value, transform: [{ scale: 0.8 + 0.2 * p.value }] }));
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  root: { zIndex: 10, elevation: 10 },
  top: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  gem: { alignItems: 'center', gap: 28 },
  dots: { flexDirection: 'row', gap: 14 },
  dot: { width: 12, height: 12, borderRadius: 6 },
});
