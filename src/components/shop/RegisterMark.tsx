import type { ReactNode } from 'react';
import { Image, View } from 'react-native';

import { useTheme } from '@/theme';

/**
 * A レジ's mark where its owner sees it (docs/SHOP.md): the icon the owner
 * chose, in a rounded square with the corners of the app's tiles and a
 * faint pale ring, or, without one, `fallback` (the look from before
 * icons). The picture is a small JPEG the app wrote (core/shop/registerIcon).
 */
export function RegisterMark({ icon, size, fallback }: { icon: string | null; size: number; fallback: ReactNode }) {
  const t = useTheme();
  if (!icon) return <>{fallback}</>;
  const radius = Math.round(size / 3);
  return (
    <View aria-hidden style={{ width: size, height: size, borderRadius: radius, overflow: 'hidden', backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.raise }}>
      <Image testID="register-icon" source={{ uri: icon }} resizeMode="cover" style={{ width: '100%', height: '100%' }} />
    </View>
  );
}
