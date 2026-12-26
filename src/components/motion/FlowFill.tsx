import { useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { flowGradient, flowStrip, type Flow } from '@/theme';

import { useMotion } from './useMotion';

type FlowProps = {
  flow: Flow;
  /** One full loop, in ms. */
  period?: number;
  /** Which way the colours drift. */
  direction?: 'left' | 'right';
  /** Keeps the colours but stops the drift. */
  still?: boolean;
  style?: StyleProp<ViewStyle>;
};

/**
 * 16 Flowing fill: fills its parent with three colours that drift slowly
 * through each other. The parent clips it (give the parent `overflow:
 * 'hidden'` and its radius). Stays still when motion is reduced.
 */
export function FlowFill({ flow, period = 8000, direction = 'left', still, style }: FlowProps) {
  const { reduced } = useMotion();
  const [width, setWidth] = useState(0);
  const x = useSharedValue(0);
  const moving = !reduced && !still && width > 0;

  useEffect(() => {
    if (!moving) return;
    x.set(0);
    x.set(withRepeat(withTiming(1, { duration: period, easing: Easing.linear }), -1));
    return () => cancelAnimation(x);
  }, [moving, period, x]);

  // The strip repeats after two widths: sliding by two widths loops without a seam.
  const strip = useAnimatedStyle(() => ({
    transform: [{ translateX: -2 * width * (direction === 'left' ? x.value : 1 - x.value) }],
  }));

  return (
    <View
      pointerEvents="none"
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[StyleSheet.absoluteFill, styles.clip, { backgroundImage: flowGradient(flow) }, style]}
    >
      {moving ? <Animated.View style={[styles.strip, { width: width * 3, backgroundImage: flowStrip(flow) }, strip]} /> : null}
    </View>
  );
}

type StreamProps = {
  /** Width of the area the light runs along. */
  width: number;
  /** Time for one band to travel its own spacing, in ms. */
  period?: number;
  /** How bright the bands are, 0 to 1. */
  strength?: number;
  /** Band colour as 'r,g,b'. White by default; dark for pale fills. */
  rgb?: string;
};

const TILE = 168;

/**
 * Bands of soft light running to the right along a fill, like light on
 * moving water. Drawn at a fixed place in the track, so a fill that grows
 * shows more of the same stream.
 */
export function LightStream({ width, period = 2600, strength = 0.26, rgb = '255,255,255' }: StreamProps) {
  const { reduced } = useMotion();
  const x = useSharedValue(0);
  const tiles = Math.ceil(width / TILE) + 1;

  useEffect(() => {
    if (reduced || width <= 0) return;
    x.set(0);
    x.set(withRepeat(withTiming(1, { duration: period, easing: Easing.linear }), -1));
    return () => cancelAnimation(x);
  }, [period, reduced, width, x]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: -TILE + TILE * x.value }] }));
  if (width <= 0) return null;

  // A wide, soft swell: the edges ease in so the band has no visible border.
  const band = `linear-gradient(104deg, rgba(${rgb},0) 0%, rgba(${rgb},0) 14%, rgba(${rgb},${(strength * 0.3).toFixed(3)}) 30%, rgba(${rgb},${(strength * 0.8).toFixed(3)}) 43%, rgba(${rgb},${strength}) 50%, rgba(${rgb},${(strength * 0.8).toFixed(3)}) 57%, rgba(${rgb},${(strength * 0.3).toFixed(3)}) 70%, rgba(${rgb},0) 86%, rgba(${rgb},0) 100%)`;
  return (
    <Animated.View pointerEvents="none" style={[styles.stream, { width: tiles * TILE }, style]}>
      {Array.from({ length: tiles }, (_, i) => (
        <View key={i} style={{ width: TILE, backgroundImage: band }} />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  strip: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  stream: { position: 'absolute', left: 0, top: 0, bottom: 0, flexDirection: 'row' },
});
