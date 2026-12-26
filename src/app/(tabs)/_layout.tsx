import { Tabs } from 'expo-router';

import { TabBar } from '@/components/ui/TabBar';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useExtensionsTab } from '@/wallet/aiState';
import { useShopOption } from '@/wallet/shopState';

export default function TabsLayout() {
  const t = useTheme();
  // AI拡張 exists as a tab only once the owner has set their own AI key (and the feature is switched on).
  const extensions = useExtensionsTab();
  // お店 exists as a tab only once the owner has turned the option on in Settings.
  const shop = useShopOption();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      // Tabs slide a little toward the side they are on while crossfading.
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.colors.bg }, animation: 'shift' }}
    >
      <Tabs.Screen name="index" options={{ title: tl('ウォレット') }} />
      <Tabs.Screen name="browser" options={{ title: tl('ブラウザ') }} />
      <Tabs.Protected guard={shop}>
        <Tabs.Screen name="shop" options={{ title: tl('お店') }} />
      </Tabs.Protected>
      <Tabs.Protected guard={extensions}>
        <Tabs.Screen name="extensions" options={{ title: tl('AI拡張') }} />
      </Tabs.Protected>
      <Tabs.Screen name="settings" options={{ title: tl('設定') }} />
    </Tabs>
  );
}
