import { useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { Ripple, type RippleHandle } from '@/components/motion/Ripple';
import { useOnSheet } from '@/components/motion/surface';
import { usePress } from '@/components/motion/usePress';
import { CoinWatermark, type CoinToken } from './CoinWatermark';
import { GemMark } from './GemMark';
import { edgeOn, flowGlow, flowSign, useTheme, type Flow } from '@/theme';

import { Icon, type IconName } from './Icon';
import { onOneLine } from './onOneLine';

type Props = {
  label: string;
  onPress?: () => void;
  /** The finger goes down on it: before `onPress`, which comes when it is lifted. */
  onPressIn?: () => void;
  /**
   * `primary` is the pill of flowing colour; one per screen, at the bottom.
   * `ghost` is text only, for a quiet second choice.
   */
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  /** The flowing colours of a primary button, e.g. the currency being sent. Sky by default. */
  flow?: Flow;
  /**
   * The currency this button acts on: its sign is set in the button as a faint coin. Without it, a
   * button in the app's own colour carries the gem of the app icon, and a button in a currency's
   * colour carries nothing.
   */
  coin?: CoinToken;
  /** A flat fill instead, e.g. a button sitting on a currency's colour. */
  fill?: string;
  /** Overrides the label and icon colour. */
  ink?: string;
  icon?: IconName;
  /** Icon after the label, e.g. the arrow on 「つぎへ」: shown in a round chip at the right end. */
  trailingIcon?: IconName;
  /**
   * The label is a whole sentence: a little smaller, and made smaller still rather than broken anywhere but where it is
   * written broken (`\n`; three lines where it is not). Text much larger than usual takes the lines it needs.
   */
  sentence?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityHint?: string;
  children?: ReactNode;
};

const CHIP = 46;

/**
 * Pill button. Primary is made of flowing colour (16) with a soft light of
 * the same colour under it, and the gem of the app icon set in it like a
 * pane of glass; while it cannot be pressed it is a pale, still pill, and
 * the colour pours in when it can. Secondary is a plain surface;
 * danger flows red. A trailing icon sits in a round chip at the right end,
 * like the knob of the swipe to confirm: tap pills and swipe pills are one
 * family. Shrinks under the finger and springs back (01), with a ripple
 * (10) and a light tap. A label that takes more lines than fit makes the pill taller: no line of it is cut off, with
 * which two buttons could read the same (audit A4, C320).
 */
export function Button({
  label,
  onPress,
  onPressIn,
  variant = 'primary',
  flow: flowProp,
  coin,
  fill,
  ink,
  icon,
  trailingIcon,
  sentence,
  disabled,
  style,
  accessibilityHint,
}: Props) {
  const t = useTheme();
  const onSheet = useOnSheet();
  const solid = variant === 'primary' || variant === 'danger';
  const ghost = variant === 'ghost';
  const press = usePress('sink');
  const { fontScale } = useWindowDimensions();
  const ripple = useRef<RippleHandle>(null);
  const large = fontScale > 1.3;
  const fit = sentence && !large ? ({ numberOfLines: label.includes('\n') ? 2 : 3, adjustsFontSizeToFit: true, minimumFontScale: 0.7 } as const) : null;

  // Solid buttons flow unless a flat fill was asked for.
  const flow = solid && !fill ? (variant === 'danger' ? t.flow.danger : (flowProp ?? t.flow.brand)) : null;
  const asleep = !!flow && !!disabled;
  const bg = fill ?? (flow ? t.colors.raise : ghost ? 'transparent' : onSheet ? t.colors.bg : t.colors.surface);
  const fg = ink ?? (flow ? (asleep ? t.colors.sub : flow.on) : ghost ? t.colors.accent : solid ? t.colors.onGrad : t.colors.ink);
  const height = solid ? t.size.button : t.size.buttonSecondary;
  const shadow = disabled || ghost || fill || (onSheet && !solid) ? t.shadows.none : flow ? flowGlow(flow, t.scheme) : t.shadows.soft;
  // The chip is the reverse of the pill: the pill's text colour, with the pill's colour inside.
  const chipBg = asleep ? t.colors.surface : flow ? flow.on : solid ? fg : t.colors.action;
  const chipInk = asleep ? t.colors.mute : flow ? flow.stops[1] : solid ? bg : t.colors.onAction;

  return (
    <Animated.View style={[press.animatedStyle, disabled && !flow && styles.disabled, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={onOneLine(label)}
        accessibilityHint={accessibilityHint}
        aria-disabled={!!disabled}
        disabled={disabled}
        onPress={() => {
          haptic.tap();
          onPress?.();
        }}
        onPressIn={() => {
          press.onPressIn();
          ripple.current?.pressIn();
          onPressIn?.();
        }}
        onPressOut={() => {
          press.onPressOut();
          ripple.current?.pressOut();
        }}
        style={[
          styles.base,
          {
            minHeight: height,
            // Two lines at the ordinary text size fit the pill as it is; larger text gets some room above and below.
            paddingVertical: fontScale > 1 ? 10 : 3,
            borderRadius: height / 2,
            backgroundColor: bg,
            boxShadow: shadow,
          },
        ]}
      >
        {flow && !asleep ? (
          <Animated.View entering={FadeIn.duration(320)} style={[StyleSheet.absoluteFill, styles.clip, { borderRadius: height / 2 }]}>
            <FlowFill flow={flow} style={{ borderRadius: height / 2 }} />
            {/* Glass in the button, large and cut by the pill's edge: the currency's sign where the
                button acts on one currency, the gem of the app icon where it is the app's own. */}
            {coin ? (
              <View testID="button-coin" style={[styles.gem, { top: -height * 0.3 }]}>
                <CoinWatermark token={coin} size={height * 1.6} {...flowSign(flow, { white: 0.18, pale: 0.36, own: 0.3 })} />
              </View>
            ) : flowProp ? null : (
              <View testID="button-gem" style={[styles.gem, { top: -height * 0.42 }]}>
                <GemMark size={height * 1.9} color={flow.on} opacity={0.16} />
              </View>
            )}
            {edgeOn(t.scheme, flow.edge) ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, { borderRadius: height / 2, borderColor: flow.edge }]} /> : null}
          </Animated.View>
        ) : null}
        <View style={[StyleSheet.absoluteFill, styles.clip, { borderRadius: height / 2 }]}>
          <Ripple ref={ripple} color={fg} />
        </View>
        {icon ? <Icon name={icon} color={fg} /> : null}
        <Text {...fit} style={[t.type.button, styles.label, sentence ? styles.sentence : null, { color: fg }]}>
          {sentence && large ? onOneLine(label) : label}
        </Text>
        {trailingIcon ? (
          <View style={[styles.chip, { backgroundColor: chipBg }]}>
            <Icon name={trailingIcon} size={24} color={chipInk} strokeWidth={2.6} />
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 28,
  },
  label: { flexShrink: 1, textAlign: 'center' },
  sentence: { fontSize: 16, lineHeight: 21 },
  clip: { overflow: 'hidden' },
  edge: { borderWidth: 1 },
  gem: { position: 'absolute', left: 14 },
  chip: {
    position: 'absolute',
    right: 8,
    top: '50%',
    marginTop: -CHIP / 2,
    width: CHIP,
    height: CHIP,
    borderRadius: CHIP / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.32 },
});
