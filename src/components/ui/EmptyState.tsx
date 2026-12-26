import { Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { WATERMARK } from './GemBackdrop';
import { GemMark } from './GemMark';
import { useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';

/** Shown where a list has nothing yet: a quiet icon on the faint gem of the app icon, and one line. */
export function EmptyState({ icon, text }: { icon: IconName; text: string }) {
  const t = useTheme();
  return (
    <Animated.View entering={FadeIn.duration(300)} style={{ alignItems: 'center', gap: 14, paddingVertical: 36 }}>
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        {/* The gem of the app icon, faint, behind the icon. */}
        <View style={{ position: 'absolute' }}>
          <GemMark size={150} color={t.colors.watermark} opacity={WATERMARK} />
        </View>
        <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={38} color={t.colors.accent} />
        </View>
      </View>
      <Text style={{ color: t.colors.sub, fontSize: 16, fontWeight: '700', textAlign: 'center', lineHeight: 24 }}>{text}</Text>
    </Animated.View>
  );
}
