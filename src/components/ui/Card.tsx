import type { ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePress } from '@/components/motion/usePress';
import { useTheme } from '@/theme';

type Props = {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

/** A surface without borders, separated from the background by a soft shadow; on the dark theme by a thin edge (theme/shadows). */
export function Card({ children, onPress, style, accessibilityLabel }: Props) {
  const t = useTheme();
  const press = usePress('sink');
  const look: ViewStyle = { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, borderRadius: t.radius.card };

  if (!onPress) {
    return (
      <View style={[look, style]} accessibilityLabel={accessibilityLabel}>
        {children}
      </View>
    );
  }
  return (
    <Animated.View style={press.animatedStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[look, style]}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
