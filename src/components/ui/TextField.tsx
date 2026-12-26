import { useEffect, useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, TextInput, View, type StyleProp, type TextInputInstance, type TextInputProps, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { useOnSheet } from '@/components/motion/surface';
import { useMotion } from '@/components/motion/useMotion';
import { useTheme } from '@/theme';

type Props = Omit<TextInputProps, 'style' | 'placeholder'> & {
  ref?: Ref<TextInputInstance>;
  /** Floating label (16). Shown inside the field, moves up when focused or filled. */
  label: string;
  /** The screen has the same words right above the field: they are not drawn again, and only a screen reader says them. */
  labelAbove?: boolean;
  /** Show the field in the danger color (e.g. an invalid address). */
  invalid?: boolean;
  style?: StyleProp<ViewStyle>;
  /** A small control at the right end, inside the field (e.g. 「表示」 for a hidden key). One line only. */
  trailing?: ReactNode;
};

/** Borderless input with a floating label (16). One per screen (docs/SCREENS.md). */
export function TextField({ label, labelAbove, invalid, style, value, onFocus, onBlur, multiline, trailing, ...rest }: Props) {
  const t = useTheme();
  const onSheet = useOnSheet();
  const { ms } = useMotion();
  const [focused, setFocused] = useState(false);
  const raised = focused || !!value;
  const lift = useSharedValue(raised ? 1 : 0);

  useEffect(() => {
    lift.set(withTiming(raised ? 1 : 0, { duration: ms(200) }));
  }, [lift, ms, raised]);

  // `.d-label`: translateY(-20px) scale(.74) from the left edge.
  const labelStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -16 * lift.value },
      { scale: 1 - 0.26 * lift.value },
    ],
  }));

  const height = multiline ? 104 : t.size.field;

  return (
    <View
      style={[
        styles.box,
        {
          height,
          borderRadius: t.radius.lg,
          backgroundColor: onSheet ? t.colors.bg : t.colors.surface,
          boxShadow: focused ? t.shadows.focus : onSheet ? t.shadows.none : t.shadows.soft,
        },
        invalid && { backgroundColor: t.colors.dangerSoft },
        style,
      ]}
    >
      {labelAbove ? null : (
        <Animated.Text
          pointerEvents="none"
          style={[
            styles.label,
            t.type.bodyBold,
            { color: focused ? t.colors.accent : t.colors.sub, transformOrigin: 'left center' },
            multiline && { top: 18 },
            labelStyle,
          ]}
        >
          {label}
        </Animated.Text>
      )}
      <TextInput
        {...rest}
        value={value}
        multiline={multiline}
        accessibilityLabel={label}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        placeholderTextColor={t.colors.sub}
        selectionColor={t.colors.accent}
        style={[
          styles.input,
          { color: invalid ? t.colors.danger : t.colors.ink },
          multiline ? styles.multiline : t.type.title,
          multiline && t.type.label,
          labelAbove && styles.noRoomForLabel,
          !!trailing && styles.roomForTrailing,
        ]}
      />
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: '100%', paddingHorizontal: 22, justifyContent: 'center' },
  label: { position: 'absolute', left: 22 },
  input: { paddingTop: 18, paddingBottom: 0, outlineStyle: 'none' } as object,
  noRoomForLabel: { paddingTop: 0 },
  multiline: { flex: 1, paddingTop: 36, textAlignVertical: 'top', lineHeight: 28 },
  roomForTrailing: { paddingRight: 64 },
  trailing: { position: 'absolute', right: 10, top: 0, bottom: 0, justifyContent: 'center' },
});
