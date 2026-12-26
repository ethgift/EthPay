import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptic } from '@/components/motion/haptics';
import { Ripple, type RippleHandle } from '@/components/motion/Ripple';
import { useOnSheet } from '@/components/motion/surface';
import { usePress } from '@/components/motion/usePress';
import { t as tl } from '@/i18n';
import { size, useTheme } from '@/theme';

import { Icon } from './Icon';

/** The room between the rows of keys, and where there is little of it. */
const KEY_GAP = 12;
const KEY_GAP_MIN = 6;
/** The whole pad's height: as drawn everywhere, and the least it may be. */
export const PAD = 4 * size.key + 3 * KEY_GAP;
export const PAD_MIN = 4 * size.touch + 3 * KEY_GAP_MIN;

type KeyProps = {
  label: string;
  onPress: () => void;
  ghost?: boolean;
  /** Key fill. */
  fill: string;
  /** Ripple colour. */
  tint: string;
  /** Keys on a sheet are flat; keys on the screen float a little. */
  flat?: boolean;
  height: number;
  children?: ReactNode;
};

function Key({ label, onPress, ghost, fill, tint, flat, height, children }: KeyProps) {
  const t = useTheme();
  const press = usePress('scale');
  const ripple = useRef<RippleHandle>(null);
  return (
    <Animated.View style={[styles.cell, press.animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        onPressIn={() => {
          haptic.select();
          press.onPressIn();
          ripple.current?.pressIn();
        }}
        onPressOut={() => {
          press.onPressOut();
          ripple.current?.pressOut();
        }}
        style={[styles.key, { height }, !ghost && { backgroundColor: fill, boxShadow: flat ? t.shadows.none : t.shadows.soft }]}
      >
        <View style={[StyleSheet.absoluteFill, styles.clip]}>{!ghost ? <Ripple ref={ripple} color={tint} /> : null}</View>
        {children ?? <Text maxFontSizeMultiplier={height / t.type.key.fontSize} style={[t.type.key, { color: t.colors.ink }]}>{label}</Text>}
      </Pressable>
    </Animated.View>
  );
}

type Props = {
  onDigit: (digit: string) => void;
  onDelete: () => void;
  /**
   * Bottom-left key. `decimal` adds a dot for amounts; pass a node for
   * something else (e.g. the Face ID key on the lock screen); omit for none.
   */
  extraKey?: 'decimal' | { label: string; node: ReactNode; onPress: () => void };
  /** `sheet`: keys sit on a white sheet, so they take the background colour instead. Defaults to where the pad is. */
  tone?: 'screen' | 'sheet';
  /** Ripple colour, e.g. the currency's colour on the amount screen. */
  tint?: string;
  /** The whole pad's height, where there is less room than it likes to have (usePadRoom). */
  height?: number;
};

/** Number keys: 3 columns of round keys with a ripple (10) and a tick under the finger. */
export function NumberPad({ onDigit, onDelete, extraKey, tone, tint, height }: Props) {
  const t = useTheme();
  // Less room: the keys go from 64 down to 44, the room between them from 12 to 6.
  const at = height === undefined ? 1 : Math.min(1, Math.max(0, (height - PAD_MIN) / (PAD - PAD_MIN)));
  const gap = KEY_GAP_MIN + Math.round((KEY_GAP - KEY_GAP_MIN) * at);
  const keyHeight = at === 1 ? size.key : Math.max(size.touch, ((height ?? PAD) - 3 * gap) / 4);
  const onSheet = useOnSheet();
  const sheet = tone ? tone === 'sheet' : onSheet;
  const fill = sheet ? t.colors.bg : t.colors.surface;
  const rippleColor = tint ?? t.colors.accent;
  const extra =
    extraKey === 'decimal' ? (
      <Key key="extra" label="." onPress={() => onDigit('.')} ghost fill={fill} tint={rippleColor} flat={sheet} height={keyHeight} />
    ) : extraKey ? (
      <Key key="extra" label={extraKey.label} onPress={extraKey.onPress} ghost fill={fill} tint={rippleColor} flat={sheet} height={keyHeight}>
        {extraKey.node}
      </Key>
    ) : (
      <View key="extra" style={styles.cell} />
    );
  const digit = (d: string) => <Key key={d} label={d} onPress={() => onDigit(d)} fill={fill} tint={rippleColor} flat={sheet} height={keyHeight} />;
  // Explicit rows of three: a wrapping grid breaks on narrow screens once
  // the gaps are added to the key widths.
  const rows = [
    ['1', '2', '3'].map(digit),
    ['4', '5', '6'].map(digit),
    ['7', '8', '9'].map(digit),
    [
      extra,
      digit('0'),
      <Key key="del" label={tl('1文字消す')} onPress={onDelete} ghost fill={fill} tint={rippleColor} flat={sheet} height={keyHeight}>
        <Icon name="backspace" size={30} color={t.colors.ink} />
      </Key>,
    ],
  ];
  return (
    <View style={{ gap }}>
      {rows.map((row, i) => (
        <View key={i} style={styles.row}>
          {row}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 14 },
  cell: { flex: 1 },
  key: { borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  clip: { overflow: 'hidden', borderRadius: 32 },
});
