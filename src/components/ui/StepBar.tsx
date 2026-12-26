import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useMotion } from '@/components/motion/useMotion';
import { t as tl } from '@/i18n';
import { alpha, flowStrip, gemFlow, useTheme } from '@/theme';

/**
 * "Step 2 of 3", as `[2, 3]`. A third part lists the steps that have been on screen in this run of
 * the flow, when they can be gone back and forward to: `[1, 3, [1, 2]]`.
 */
export type Step = readonly [at: number, of: number, visited?: readonly number[]];

/** Every bar is the same length, so the row reads as one progress bar cut into steps. */
const WIDTH = 20;
const GAP = 5;
const HEIGHT = 6;
/** The bar of the step you are on is a fifth thicker. */
const NOW_HEIGHT = HEIGHT * 1.2;

/** The run of colours down the gem of the app icon (sky, blue, violet), as on the dots of the PIN. */
const GEM = gemFlow;

/**
 * Where you are in a flow that asks for one thing per screen (送る: who,
 * how much, confirm): a row of short bars, one per step, small and centred
 * under the screen's heading (docs/SCREENS.md 共通ルール). Bars, so it is
 * not taken for the dots of the PIN or of the currency cards.
 *
 * The steps done and the one you are on are made of light, like the
 * buttons: the gem's colours flow through them as one stream, from bar to
 * bar. The one you are on is a little thicker, fills as the screen comes
 * up, and its glow breathes slowly. The steps ahead are plain grey, dark enough that
 * the number of steps can be counted at a glance.
 *
 * A step that has been visited and is not the current one blinks softly in
 * the gem's colours, behind or ahead: it can be gone to again (back, or a
 * swipe to the left). Still when motion is reduced.
 */
export function StepBar({ step }: { step: Step }) {
  const t = useTheme();
  const { reduced } = useMotion();
  const [at, of, visited] = step;
  const total = of * WIDTH + (of - 1) * GAP;

  const fill = useSharedValue(reduced ? 1 : 0);
  const drift = useSharedValue(0);
  const breath = useSharedValue(reduced ? 1 : 0);

  // Fills when the screen comes up, and again when the step changes on a screen that stays (a PIN, then the same PIN again).
  useEffect(() => {
    if (reduced) return;
    fill.set(0);
    fill.set(withDelay(120, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) })));
  }, [fill, reduced, at]);

  useEffect(() => {
    if (reduced) return;
    drift.set(0);
    drift.set(withRepeat(withTiming(1, { duration: 2400, easing: Easing.linear }), -1));
    breath.set(0);
    breath.set(withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => {
      cancelAnimation(drift);
      cancelAnimation(breath);
    };
  }, [breath, drift, reduced]);

  const now = useAnimatedStyle(() => ({ width: WIDTH * fill.value }));
  // One strip for the whole row, three rows wide; its pattern repeats after two, so sliding by two loops without a seam.
  const stream = useAnimatedStyle(() => ({ transform: [{ translateX: -2 * total * drift.value }] }));
  const glow = useAnimatedStyle(() => ({ opacity: fill.value * (0.3 + 0.7 * breath.value) }));
  // In time with the glow of the current bar.
  const blink = useAnimatedStyle(() => ({ opacity: 0.3 + 0.7 * breath.value }));

  const strip = flowStrip(GEM);
  // The steps ahead: a grey dark enough to count at a glance, on the sky and on a currency's halo alike.
  const ahead = alpha(t.colors.ink, t.scheme === 'dark' ? 0.34 : 0.3);
  const light = t.scheme === 'dark' ? alpha('#7FA8FF', 0.95) : alpha(GEM.glow, 0.85);

  return (
    <View style={[styles.row, { width: total }]} accessible accessibilityRole="progressbar" accessibilityLabel={tl('{total}ステップのうち{at}番目', { total: of, at })}>
      {Array.from({ length: of }, (_, i) => {
        const n = i + 1;
        const seen = n !== at && !!visited?.includes(n);
        const lit = n <= at || seen;
        const height = n === at ? NOW_HEIGHT : HEIGHT;
        return (
          <View key={i} style={{ width: WIDTH, height }}>
            {n === at ? <Animated.View style={[styles.glow, { boxShadow: `0 0 9px 1px ${light}` }, glow]} /> : null}
            <View style={[styles.bar, { backgroundColor: ahead }]}>
              {lit ? (
                <Animated.View style={[styles.fill, { height }, n === at ? now : { width: WIDTH }, seen && blink]}>
                  {/* A window onto the one stream: each bar shows the part of it that lies where the bar is. */}
                  <Animated.View style={[styles.stream, { left: -i * (WIDTH + GAP), width: total * 3, backgroundImage: strip }, stream]} />
                </Animated.View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: GAP, alignSelf: 'center', alignItems: 'center', height: 14 },
  // The radius is more than half of either height, so both kinds of bar have fully round ends.
  bar: { flex: 1, borderRadius: HEIGHT, overflow: 'hidden' },
  fill: { borderRadius: HEIGHT, overflow: 'hidden' },
  stream: { position: 'absolute', top: 0, bottom: 0 },
  glow: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: HEIGHT },
});
