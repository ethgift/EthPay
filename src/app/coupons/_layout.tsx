// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { Stack } from 'expo-router';

/** お店のクーポン (docs/SHOP_CONTRACT.md): the coupons contract shops gave this wallet. */
export default function CouponsLayout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }} />;
}
