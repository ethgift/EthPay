import { useEffect, useState } from 'react';
import { Platform, useWindowDimensions, View, type TextStyle } from 'react-native';
import Animated, { LinearTransition, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { space, spring } from '@/theme';

import { useMotion } from './useMotion';

type Props = {
  /** What to show, already grouped: "1,200" or "0". */
  text: string;
  color: string;
  style: TextStyle & { fontSize: number; lineHeight: number };
  /** The margin on each side of it: the page's own, unless it stands in a sheet. */
  margin?: number;
};

/** How wide each sign of Outfit Bold is, in parts of the text size (the font's own table, hmtx). */
const WIDTHS: Record<string, number> = { '0': 0.666, '1': 0.378, '2': 0.564, '3': 0.559, '4': 0.609, '5': 0.56, '6': 0.573, '7': 0.527, '8': 0.562, '9': 0.573, '.': 0.3, ',': 0.283, '’': 0.261 };
const WIDEST = 0.666;

/** The style at which the whole of the text fits into `room`: as it is, or everything in it made smaller by as much as is needed. */
export function fitAmount(text: string, style: Props['style'], room: number, grow = 1): Props['style'] {
  const spacing = style.letterSpacing ?? 0;
  let width = 0;
  for (const ch of text) width += (WIDTHS[ch] ?? WIDEST) * style.fontSize + spacing;
  const k = Math.min(grow, room / Math.max(1, width));
  return k === 1 ? style : { ...style, fontSize: style.fontSize * k, lineHeight: style.lineHeight * k, letterSpacing: spacing * k };
}

/**
 * The amount being typed: each new character pops in and the rest slide to
 * stay centred. A character that only changes (dragging the slider runs
 * through many amounts) just changes, so fast changes stay readable.
 *
 * Every digit is always on the screen (audit A4, C273): a long amount (everything held, a payment request with 18
 * decimals) is drawn smaller, never cut at its ends. The size is worked out here, as each character is a box of its own
 * and nothing shrinks the row. The digits, large already, grow with an iPhone's text size up to a third, and not with
 * Android's, whose own curve (14 and later) leaves text of this size as it is.
 */
export function AmountText({ text, color, style, margin = space.screen }: Props) {
  const { width, fontScale } = useWindowDimensions();
  const fitted = fitAmount(text, style, width - 2 * margin, Platform.OS === 'ios' ? Math.min(Math.max(1, fontScale), 1.35) : 1);
  // Characters that are there when the screen opens do not pop.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpened(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center' }} accessible accessibilityLabel={text}>
      {[...text].map((ch, i) => (
        <Char key={i} ch={ch} color={color} style={fitted} pop={opened} />
      ))}
    </View>
  );
}

/**
 * One character. The pop is an ordinary animated style, not an `entering`
 * animation: a layout transition that starts while an entering animation
 * is still running can leave the character invisible.
 */
function Char({ ch, color, style, pop }: { ch: string; color: string; style: TextStyle; pop: boolean }) {
  const { reduced } = useMotion();
  const shown = useSharedValue(pop && !reduced ? 0 : 1);
  useEffect(() => {
    shown.set(withSpring(1, spring.pop));
  }, [shown]);
  const popStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, shown.value * 2.5),
    transform: [{ scale: 0.55 + 0.45 * shown.value }],
  }));
  return (
    <Animated.Text
      allowFontScaling={false}
      layout={reduced ? undefined : LinearTransition.springify().damping(20).stiffness(280)}
      style={[style, { color }, popStyle]}
    >
      {ch}
    </Animated.Text>
  );
}
