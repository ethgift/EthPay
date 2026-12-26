import { useRouter } from 'expo-router';
import { Pressable } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePress } from '@/components/motion/usePress';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { Icon } from './Icon';

type Props = {
  onPress?: () => void;
  /** `close` (×) for screens that came up from the bottom; `back` (‹) for ones that slid in; `lock` for a screen that is only left after Face ID or the PIN. */
  icon?: 'back' | 'close' | 'lock';
};

/** Round back button (48px). Goes back in the stack by default. */
export function BackButton({ onPress, icon = 'back' }: Props) {
  const t = useTheme();
  const router = useRouter();
  const press = usePress('scale');
  return (
    <Animated.View style={press.animatedStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={icon === 'close' ? tl('閉じる') : icon === 'lock' ? tl('認証して閉じる') : tl('戻る')}
        onPress={onPress ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={{
          width: t.size.back,
          height: t.size.back,
          borderRadius: t.size.back / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: t.colors.surface,
          boxShadow: t.shadows.soft,
        }}
      >
        <Icon name={icon} color={t.colors.ink} strokeWidth={2.5} />
      </Pressable>
    </Animated.View>
  );
}
