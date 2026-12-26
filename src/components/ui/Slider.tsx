import { useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { LightStream } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { useMotion } from '@/components/motion/useMotion';
import { spring, useTheme } from '@/theme';

type Props = {
  /** 0 to 1. */
  value: number;
  onChange: (fraction: number) => void;
  accessibilityLabel: string;
  /**
   * The colours along the track: where the fill starts, what it passes
   * through, and what it ends in at 100%. Sky by default.
   */
  ramp?: readonly [string, string, string];
};

const H = 52;
const KNOB = 44;
const PAD = 4;
const DOT = 14;
const TICKS = [0.25, 0.5, 0.75];

/**
 * Slider. At zero it is a plain white knob on a pale track: no colour at
 * all. Dragging pulls a ribbon of colour out from the left; the further it
 * goes, the further along its ramp the colour gets, and light runs along
 * it toward the knob. The dot in the knob takes the colour of where it is.
 * Touch or drag anywhere on the track (the pan starts on touch). Each
 * quarter gives a tick; the end gives a thud and the knob pops.
 */
export function Slider({ value, onChange, accessibilityLabel, ramp }: Props) {
  const t = useTheme();
  const { reduced } = useMotion();
  const [width, setWidth] = useState(0);
  const travel = Math.max(1, width - PAD * 2 - KNOB);
  const pos = useSharedValue(value);
  const dragging = useSharedValue(false);
  const held = useSharedValue(0);
  const pop = useSharedValue(0);
  const quarter = useSharedValue(Math.round(value * 4));
  const colors = ramp ?? t.flow.brand.stops;
  const rest = t.colors.mute;

  // Typing an amount moves the knob too: it glides there.
  useEffect(() => {
    if (dragging.value) return;
    pos.set(reduced ? value : withSpring(value, spring.snap));
  }, [dragging, pos, reduced, value]);

  const tick = (full: boolean) => (full ? haptic.thud() : haptic.select());

  const toFraction = (x: number) => {
    'worklet';
    return Math.min(1, Math.max(0, (x - PAD - KNOB / 2) / travel));
  };

  const move = (x: number) => {
    'worklet';
    const f = toFraction(x);
    pos.set(f);
    const q = Math.round(f * 4);
    if (q !== quarter.value && Math.abs(f * 4 - q) < 0.06) {
      quarter.set(q);
      if (q === 4) pop.set(withSequence(withTiming(1, { duration: 90 }), withSpring(0, spring.pop)));
      scheduleOnRN(tick, q === 4);
    }
    scheduleOnRN(onChange, f);
  };

  const pan = usePanGesture({
    minDistance: 0,
    onActivate: (e) => {
      dragging.set(true);
      held.set(withSpring(1, spring.press));
      move(e.x);
    },
    onUpdate: (e) => {
      move(e.x);
    },
    onFinalize: () => {
      dragging.set(false);
      held.set(withSpring(0, spring.press));
    },
  });

  // The ribbon ends in a round cap that wraps the knob. It fades in over the first few percent.
  const ribbon = useAnimatedStyle(() => ({
    width: PAD * 2 + KNOB + pos.value * travel,
    opacity: interpolate(pos.value, [0, 0.03], [0, 1], 'clamp'),
  }));
  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: pos.value * travel }, { scale: 1 + 0.1 * held.value + 0.14 * pop.value }],
  }));
  const dot = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(pos.value, [0, 0.03, 0.5, 1], [rest, colors[0], colors[1], colors[2]]),
    transform: [{ scale: 1 + 0.35 * held.value + 0.5 * pop.value }],
  }));

  const step = (d: number) => onChange(Math.min(1, Math.max(0, value + d)));

  return (
    <GestureDetector gesture={pan}>
      <View
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        role="slider"
        aria-label={accessibilityLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 0.1 : -0.1)}
        style={[styles.track, { backgroundColor: t.colors.raise }]}
      >
        {width > 0
          ? TICKS.map((f) => (
              <View key={f} style={[styles.tick, { left: PAD + KNOB / 2 + f * travel - 2, backgroundColor: t.colors.mute }]} />
            ))
          : null}
        <Animated.View style={[styles.ribbon, ribbon]}>
          {/* As wide as the whole track, so the ribbon uncovers the ramp instead of squeezing it. */}
          <View
            style={[
              styles.ramp,
              { width, backgroundImage: `linear-gradient(90deg, ${colors[0]} 0%, ${colors[1]} 55%, ${colors[2]} 100%)` },
            ]}
          />
          <LightStream width={width} />
        </Animated.View>
        <Animated.View style={[styles.knob, { backgroundColor: t.colors.knob, boxShadow: t.shadows.knob }, knob]}>
          <Animated.View style={[styles.dot, dot]} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  track: { height: H, borderRadius: H / 2, justifyContent: 'center', overflow: 'hidden' },
  tick: { position: 'absolute', top: H / 2 - 2, width: 4, height: 4, borderRadius: 2 },
  ribbon: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: H / 2, overflow: 'hidden' },
  ramp: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  knob: {
    position: 'absolute',
    left: PAD,
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2 },
});
