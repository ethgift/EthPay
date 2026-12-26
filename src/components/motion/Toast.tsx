import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { duration, easing, useTheme } from '@/theme';

import { Icon } from '../ui/Icon';
import { useMotion } from './useMotion';

type ToastApi = { show: (message: string) => void };

const ToastContext = createContext<ToastApi | null>(null);

/**
 * 09 Toast. A dark pill drops in from the top, stays briefly and slides back
 * (`ep-toast`, 2s). Use for "コピーしました" and "保存しました".
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { reduced } = useMotion();
  const [message, setMessage] = useState<string | null>(null);
  const y = useSharedValue(-90);
  const opacity = useSharedValue(0);
  const seq = useRef(0);

  const show = useCallback(
    (next: string) => {
      seq.current += 1;
      const id = seq.current;
      setMessage(next);
      AccessibilityInfo.announceForAccessibility(next);
      const hold = duration.toast * 0.68;
      const move = duration.toast * 0.12;
      const clear = () => {
        if (seq.current === id) setMessage(null);
      };
      if (reduced) {
        y.set(0);
        opacity.set(withSequence(
          withTiming(1, { duration: 0 }),
          withDelay(duration.toast, withTiming(0, { duration: 0 }, (f) => f && scheduleOnRN(clear))),
        ));
        return;
      }
      y.set(-90);
      y.set(withSequence(
        withTiming(0, { duration: move, easing: easing.sheet }),
        withDelay(hold, withTiming(-90, { duration: duration.toast * 0.2, easing: easing.out })),
      ));
      opacity.set(withSequence(
        withTiming(1, { duration: move }),
        withDelay(hold, withTiming(0, { duration: duration.toast * 0.2 }, (f) => f && scheduleOnRN(clear))),
      ));
    },
    [opacity, reduced, y],
  );

  const api = useMemo(() => ({ show }), [show]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ translateY: y.value }] }));

  return (
    <ToastContext.Provider value={api}>
      {children}
      {message ? (
        <Animated.View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={[
            styles.toast,
            { top: insets.top + 16, backgroundColor: t.scheme === 'dark' ? t.colors.raise : t.colors.surface, boxShadow: t.shadows.float },
            style,
          ]}
        >
          <View style={[styles.mark, { backgroundColor: t.colors.action }]}>
            <Icon name="check" size={16} color={t.colors.onAction} strokeWidth={3} />
          </View>
          <Text style={[t.type.body, styles.text, { color: t.colors.ink, fontWeight: '700' }]}>{message}</Text>
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 10,
    // A longer word wraps onto a second line instead of running off the screen.
    minHeight: 52,
    maxWidth: '92%',
    paddingVertical: 10,
    paddingLeft: 14,
    paddingRight: 20,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  mark: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  text: { flexShrink: 1 },
});
