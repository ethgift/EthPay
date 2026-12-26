import { useEffect } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { useMotion } from './useMotion';

/** 13 Notification badge. Pops in with a small overshoot when the count rises. */
export function Badge({ count }: { count: number }) {
  const t = useTheme();
  const { reduced } = useMotion();
  const scale = useSharedValue(count > 0 ? 1 : 0);

  useEffect(() => {
    if (count <= 0) {
      scale.set(withTiming(0, { duration: reduced ? 0 : 200 }));
      return;
    }
    if (reduced) {
      scale.set(1);
      return;
    }
    scale.set(withSequence(withTiming(1.35, { duration: 300 }), withTiming(1, { duration: 200 })));
  }, [count, reduced, scale]);

  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Animated.View
      accessibilityLabel={tl('お知らせ {n}件', { n: count })}
      style={[styles.badge, { backgroundColor: t.colors.accent }, style]}
    >
      <Text style={[styles.text, { color: t.colors.onAccent }]}>{count > 99 ? '99+' : count}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    right: -6,
    top: -4,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 4,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { fontSize: 12, fontWeight: '800' },
});
