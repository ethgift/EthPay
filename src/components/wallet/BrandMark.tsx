import { useEffect } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';

import { useMotion } from '@/components/motion/useMotion';
import { flowDiagonal, gemFlow, useTheme } from '@/theme';

// The tile of the app icon with the gem's place left clear, and the soft light under the gem
// (scripts/design/make_icons.py writes it).
const TILE = require('../../../assets/brand-tile.png');

// Where the gem's colours start and end along the diagonal, as shares of the tile, measured as
// (x + y) / √2 with x and y from 0 to 1: make_icons.py prints them (GEM_SPAN).
const GEM_START = 0.414;
const GEM_LENGTH = 0.6016;
// Half waves on the sheet of colours that slides under the tile: enough that the gem stays covered
// all through a loop. One half wave is the gem's own width along the diagonal.
const HALVES = 7;
// The tile's own ground (colors.light.bg): the icon is pale on either theme.
const GROUND = '#EEF4FB';

type Props = {
  size?: number;
  /** The colours come into the gem when the mark first shows. */
  animate?: boolean;
};

/**
 * EthPay's mark as it is on the home screen: the gem in one gradient,
 * sky blue to blue to violet (gemFlow), on the app's pale ground. Here the
 * colours really flow (16): a sheet of them slides along the diagonal
 * under the tile, whose gem is cut out, so the gem's edges stay as smooth
 * as the picture's. At rest, and when motion is reduced, it is exactly the
 * icon. With `animate` the colours fill the gem once when it first shows.
 */
export function BrandMark({ size = 96, animate }: Props) {
  const t = useTheme();
  const { reduced } = useMotion();
  const play = animate && !reduced;
  const lit = useSharedValue(play ? 0 : 1);
  const x = useSharedValue(0);

  useEffect(() => {
    if (play) lit.set(withDelay(180, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) })));
  }, [play, lit]);

  useEffect(() => {
    if (reduced) return;
    x.set(0);
    x.set(withRepeat(withTiming(1, { duration: 10000, easing: Easing.linear }), -1));
    return () => cancelAnimation(x);
  }, [reduced, x]);

  // One half wave runs from the gem's upper left edge to its lower right one. The sheet is a square
  // whose diagonal holds HALVES of them; at rest a sky blue crest (the fourth) lies on the upper
  // left edge, and the sheet moves on by two half waves in a loop (the pattern repeats after two).
  const wave = GEM_LENGTH * size;
  const side = (HALVES * wave) / Math.SQRT2;
  const origin = (GEM_START * size - 4 * wave) / Math.SQRT2;
  const sheet = useAnimatedStyle(() => {
    const d = (2 * wave * x.get()) / Math.SQRT2;
    return { opacity: lit.get(), transform: [{ translateX: d }, { translateY: d }] };
  });
  const radius = size * 0.225;
  const shadow = t.scheme === 'dark' ? 'rgba(0,0,0,0.45)' : 'rgba(31,91,255,0.22)';

  return (
    <View aria-hidden style={{ width: size, height: size, borderRadius: radius, boxShadow: `0 ${size * 0.05}px ${size * 0.14}px ${shadow}` }}>
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden', backgroundColor: GROUND }]}>
        <Animated.View
          style={[{ position: 'absolute', left: origin, top: origin, width: side, height: side, backgroundImage: flowDiagonal(gemFlow, HALVES) }, sheet]}
        />
        <Image source={TILE} style={{ width: size, height: size }} />
      </View>
    </View>
  );
}
