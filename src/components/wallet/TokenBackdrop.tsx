import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, Extrapolation, interpolate, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMotion } from '@/components/motion/useMotion';
import { CoinWatermark } from '@/components/ui/CoinWatermark';
import { useScreenScroll } from '@/components/ui/Screen';
import type { Token } from '@/core/tokens/registry';
import { backdropSign, tokenColor, useTheme } from '@/theme';

import { TokenHalo } from './TokenHalo';

/** Height of the coin in points; about a third of it runs off the top and right edges (as the gem does on neutral screens). */
const SIZE = 280;
const TILT = -14;

type Props = {
  /** The currencies the screen can be about, in the order `progress` counts them. One is enough for a screen that cannot change currency. */
  tokens: Token[];
  /** Which of them it is about now. */
  index?: number;
  /** The same position as it moves between two (a swipe from one currency to the next), for the colour to follow. */
  progress?: SharedValue<number>;
};

/**
 * What stands behind a screen that is about one currency (送る, 受け取る):
 * that currency's colour as a soft light from the top, and its own sign
 * (its letter, its picture, or the gem for ether) large and faint in the
 * top right corner. So it is plain at a glance which currency is being
 * sent or asked for. Pass it as the `backdrop` of a <Screen>.
 *
 * It takes the place the gem has on neutral screens: a screen has one or
 * the other, never both (docs/SCREENS.md, the watermark rule).
 */
export function TokenBackdrop({ tokens, index = 0, progress }: Props) {
  const token = tokens[Math.max(0, Math.min(index, tokens.length - 1))];
  if (!token) return null;
  return (
    <>
      <TokenHalo colors={progress ? tokens.map(tokenColor) : [tokenColor(token)]} progress={progress} />
      {/* Keyed by the currency: another one settles in afresh. */}
      <Coin key={token.id} token={token} />
    </>
  );
}

function Coin({ token }: { token: Token }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { reduced } = useMotion();
  const scroll = useScreenScroll();
  const shown = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) return;
    shown.set(withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) }));
  }, [reduced, shown]);

  const style = useAnimatedStyle(() => {
    const y = scroll ? scroll.value : 0;
    return {
      opacity: shown.value * interpolate(y, [0, 140], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: -y * 0.35 + (1 - shown.value) * 18 },
        { rotate: `${TILT + (1 - shown.value) * 6}deg` },
        { scale: 0.94 + 0.06 * shown.value },
      ],
    };
  });

  const c = tokenColor(token);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" aria-hidden>
      <Animated.View style={[{ position: 'absolute', top: insets.top - SIZE * 0.16, right: -SIZE * 0.14 }, style]}>
        {/* Black shows its sign in the sign's own colour, as on its cards. */}
        <CoinWatermark token={token} size={SIZE} {...backdropSign(c, t.scheme)} />
      </Animated.View>
    </View>
  );
}
