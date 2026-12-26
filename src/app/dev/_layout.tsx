// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { Redirect, Stack } from 'expo-router';

export default function DevLayout() {
  // Belt and braces: the root layout already protects this route.
  if (!__DEV__) return <Redirect href="/" />;
  return <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }} />;
}
