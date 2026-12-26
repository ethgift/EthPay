import type { ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptic } from './haptics';
import { usePress } from './usePress';

type Props = Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  /** Style of the pressable surface itself. */
  style?: StyleProp<ViewStyle>;
  /** Style of the animated wrapper (layout: flex, alignSelf…). */
  wrapStyle?: StyleProp<ViewStyle>;
  /** `row` for wide parts (97%), `tile` for small ones (94%). */
  kind?: 'row' | 'tile';
  /** A light tick when pressed. On by default. */
  feedback?: boolean;
};

/**
 * A row, tile or card that can be pressed: shrinks a little under the
 * finger and springs back (01), with a light tick. Use it instead of a bare
 * Pressable so everything tappable answers the same way.
 */
export function PressableScale({ children, style, wrapStyle, kind = 'row', feedback = true, onPress, disabled, ...rest }: Props) {
  const press = usePress(kind === 'row' ? 'sink' : 'scale');
  return (
    <Animated.View style={[wrapStyle, press.animatedStyle]}>
      <Pressable
        {...rest}
        disabled={disabled}
        onPress={
          onPress
            ? (e) => {
                if (feedback) haptic.select();
                onPress(e);
              }
            : undefined
        }
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={style}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
