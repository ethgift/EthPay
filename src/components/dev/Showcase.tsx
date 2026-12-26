// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useRouter } from 'expo-router';

import { Button, Screen } from '@/components/ui';

import { MotionGallery } from './MotionGallery';
import { PartsGallery } from './PartsGallery';

/**
 * Parts showcase (M0-5, M0-6). Only reachable in development builds from
 * Settings → 部品の見本.
 */
export function Showcase() {
  const router = useRouter();
  return (
    <Screen title="部品の見本" back scroll contentStyle={{ gap: 32 }}>
      <Button label="端末のロックの確かめ" variant="secondary" onPress={() => router.push('/dev/device-lock')} />
      <PartsGallery />
      <MotionGallery />
    </Screen>
  );
}
