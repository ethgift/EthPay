import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { haptic } from '@/components/motion/haptics';
import { useMotion } from '@/components/motion/useMotion';
import { spring, useTheme } from '@/theme';

type Props = {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
  disabled?: boolean;
};

/**
 * 02 Toggle switch. The track turns the accent blue as the white knob
 * springs across. The touch area is 44px tall.
 */
export function Switch({ value, onValueChange, accessibilityLabel, disabled }: Props) {
  const t = useTheme();
  const { reduced } = useMotion();
  const on = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    on.set(reduced ? (value ? 1 : 0) : withSpring(value ? 1 : 0, spring.snap));
  }, [on, reduced, value]);

  const off = t.colors.mute;
  const active = t.colors.accent;
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(on.value, [0, 1], [off, active]) }));
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: 24 * on.value }] }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      aria-checked={value}
      aria-disabled={!!disabled}
      disabled={disabled}
      onPress={() => {
        haptic.select();
        onValueChange(!value);
      }}
      hitSlop={4}
      style={[styles.hit, disabled && { opacity: 0.45 }]}
    >
      <Animated.View style={[styles.track, track]}>
        <Animated.View style={[styles.knob, { backgroundColor: t.colors.knob, boxShadow: t.shadows.knob }, knob]} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { height: 44, justifyContent: 'center' },
  track: { width: 60, height: 36, borderRadius: 18, padding: 4 },
  knob: { width: 28, height: 28, borderRadius: 14 },
});
