import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { haptic } from '@/components/motion/haptics';
import { useMotion } from '@/components/motion/useMotion';
import { spring, useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';

export type SegmentOption<T extends string> = { value: T; label: string; icon?: IconName };

type Props<T extends string> = {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
};

/** Tab switch. The white thumb springs to the chosen option. */
export function Segmented<T extends string>({ options, value, onChange, accessibilityLabel }: Props<T>) {
  const t = useTheme();
  const { reduced } = useMotion();
  const [width, setWidth] = useState(0);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const x = useSharedValue(0);
  const segment = width > 0 ? (width - 8 - 4 * (options.length - 1)) / options.length : 0;

  // Jump into place on the first layout; spring on later changes.
  const placed = useRef(false);
  useEffect(() => {
    if (segment <= 0) return;
    const target = index * (segment + 4);
    if (!placed.current || reduced) {
      placed.current = true;
      x.set(target);
      return;
    }
    x.set(withSpring(target, spring.snap));
  }, [index, reduced, segment, x]);

  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.track, { height: t.size.segment, backgroundColor: t.colors.raise }]}
    >
      {segment > 0 ? (
        <Animated.View
          style={[styles.thumb, { width: segment, backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }, thumb]}
        />
      ) : null}
      {options.map((o) => {
        const on = o.value === value;
        const color = on ? t.colors.ink : t.colors.sub;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            aria-checked={on}
            accessibilityLabel={o.label}
            onPress={() => {
              if (!on) haptic.select();
              onChange(o.value);
            }}
            style={styles.option}
          >
            {o.icon ? <Icon name={o.icon} size={22} color={color} /> : null}
            <Text style={[t.type.body, { color, fontWeight: on ? '800' : '700' }]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: 26, padding: 4, gap: 4 },
  thumb: { position: 'absolute', top: 4, bottom: 4, left: 4, borderRadius: 22 },
  option: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
});
