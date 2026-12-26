import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/ui/Icon';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { useMotion } from './useMotion';

type Props = {
  /** Change to play again. */
  playKey: unknown;
  label?: string;
};

/** 07 Send. The paper plane flies off to the top right, then the result appears. */
export function SendFly({ playKey, label = tl('送りました') }: Props) {
  const t = useTheme();
  const { reduced } = useMotion();
  const fly = useSharedValue(0);
  const appear = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      fly.set(1);
      appear.set(1);
      return;
    }
    fly.set(0);
    appear.set(0);
    fly.set(withDelay(200, withTiming(1, { duration: 1100, easing: Easing.in(Easing.quad) })));
    appear.set(withDelay(1100, withTiming(1, { duration: 450 })));
  }, [appear, fly, playKey, reduced]);

  const planeStyle = useAnimatedStyle(() => ({
    opacity: 1 - fly.value,
    transform: [{ translateX: 80 * fly.value }, { translateY: -60 * fly.value }, { scale: 1 - 0.5 * fly.value }],
  }));
  const textStyle = useAnimatedStyle(() => ({
    opacity: appear.value,
    transform: [{ translateY: 8 * (1 - appear.value) }],
  }));

  return (
    <View style={styles.stage}>
      <Animated.View style={[styles.plane, planeStyle]}>
        <Icon name="send" size={34} color={t.colors.accent} />
      </Animated.View>
      <Animated.View style={textStyle}>
        <Text style={[t.type.bodyBold, { color: t.colors.ink }]}>{label}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { alignItems: 'center', justifyContent: 'center', minHeight: 72 },
  plane: { position: 'absolute' },
});
