import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptic } from '@/components/motion/haptics';
import { usePress } from '@/components/motion/usePress';
import { useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';

type Props = {
  label: string;
  onPress?: () => void;
  /** Green dot showing a live connection (network pill). */
  live?: boolean;
  icon?: IconName;
  /** Small gradient square at the start (wallet pill on Home). */
  leading?: ReactNode;
  /** How readily it gives way when the row is too narrow (flexShrink). */
  shrink?: number;
  trailingIcon?: IconName;
  size?: 'md' | 'sm';
};

/** Rounded label such as the network switch on Home. `sm` is the chip (40px). */
export function Pill({ label, onPress, live, icon, leading, trailingIcon, size = 'md', shrink = 1 }: Props) {
  const t = useTheme();
  const press = usePress('scale');
  const height = size === 'md' ? 48 : 40;
  return (
    <Animated.View style={[styles.wrap, { flexShrink: shrink }, press.animatedStyle]}>
      <Pressable
        accessibilityRole={onPress ? 'button' : 'text'}
        accessibilityLabel={label}
        onPress={
          onPress
            ? () => {
                haptic.select();
                onPress();
              }
            : undefined
        }
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        disabled={!onPress}
        style={[
          styles.pill,
          {
            height,
            borderRadius: height / 2,
            paddingLeft: leading ? 6 : 16,
            backgroundColor: t.colors.surface,
            boxShadow: t.shadows.soft,
          },
        ]}
      >
        {leading}
        {live ? <View style={[styles.live, { backgroundColor: t.colors.ok }]} /> : null}
        {icon ? <Icon name={icon} size={20} color={t.colors.accent} /> : null}
        <Text style={[size === 'md' ? t.type.bodyBold : t.type.body, styles.label, { color: t.colors.ink, fontWeight: '800' }]} numberOfLines={1}>
          {label}
        </Text>
        {trailingIcon ? <Icon name={trailingIcon} size={18} color={t.colors.ink} /> : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Shrinks (the label cuts off with …) rather than pushing off screen with large text.
  wrap: { flexShrink: 1, minWidth: 0 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 16, alignSelf: 'flex-start', maxWidth: '100%' },
  label: { flexShrink: 1 },
  live: { width: 8, height: 8, borderRadius: 4 },
});
