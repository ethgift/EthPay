import { StyleSheet, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { stackedFade } from '@/components/motion/stackedFade';
import { tokenHalo, tokenSkyImage, useTheme, type TokenColor } from '@/theme';

type Props = {
  colors: TokenColor[];
  /** Which colour shows, as a position in `colors` (may be between two). Omit for the first one. */
  progress?: SharedValue<number>;
};

/**
 * The ground of a screen that belongs to a currency (色＝お金): in the
 * light theme a glow in its colour at the top, in the dark theme the
 * whole night sky in its colour. On Home it goes from one colour to the
 * next as the cards are swiped.
 */
export function TokenHalo({ colors, progress }: Props) {
  const t = useTheme();
  const dark = t.scheme === 'dark';
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* Covers the default sky so only the currency's colour shows. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.bg }]} />
      {colors.map((c, i) => {
        const image = dark ? tokenSkyImage(c) : tokenHalo(c);
        if (progress) return <Layer key={i} index={i} progress={progress} image={image} stacked={dark} />;
        return i === 0 ? <View key={i} style={[StyleSheet.absoluteFill, { backgroundImage: image }]} /> : null;
      })}
    </View>
  );
}

/** `stacked`: the image is opaque, and the next one comes in over it. Glows that are seen through cross-fade. */
function Layer({ index, progress, image, stacked }: { index: number; progress: SharedValue<number>; image: string; stacked: boolean }) {
  const style = useAnimatedStyle(() => ({
    opacity: stacked ? stackedFade(index, progress.value) : interpolate(Math.min(1, Math.abs(index - progress.value)), [0, 1], [1, 0]),
  }));
  return <Animated.View style={[StyleSheet.absoluteFill, { backgroundImage: image }, style]} />;
}
