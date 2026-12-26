import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/ui/Icon';
import { useTheme } from '@/theme';

import { useMotion } from './useMotion';

type Props = {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
};

/** 03 Favorite. The star squashes, bounces and sends out a ring. */
export function Favorite({ value, onValueChange, accessibilityLabel }: Props) {
  const t = useTheme();
  const { reduced } = useMotion();
  const scale = useSharedValue(1);
  const burst = useSharedValue(0);

  const onPress = () => {
    const next = !value;
    onValueChange(next);
    if (!next || reduced) return;
    scale.set(withSequence(
      withTiming(0.7, { duration: 240 }),
      withTiming(1.35, { duration: 360 }),
      withTiming(1, { duration: 360 }),
    ));
    burst.set(0);
    burst.set(withSequence(withTiming(0, { duration: 240 }), withTiming(1, { duration: 720 })));
  };

  const starStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const burstStyle = useAnimatedStyle(() => ({
    opacity: burst.value === 0 ? 0 : burst.value < 0.2 ? burst.value * 4.5 : 0.9 * (1 - burst.value),
    transform: [{ scale: 0.4 + 1.5 * burst.value }],
  }));

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      aria-checked={value}
      onPress={onPress}
      style={styles.hit}
    >
      <Animated.View style={[styles.burst, { borderColor: t.colors.accent }, burstStyle]} />
      <Animated.View style={starStyle}>
        <View style={{ opacity: value ? 1 : 0.35 }}>
          <Icon name="star" size={36} color={t.colors.accent} />
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  burst: { position: 'absolute', top: 4, left: 4, right: 4, bottom: 4, borderRadius: 24, borderWidth: 3 },
});
