import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { describeDevice, type AppInfo } from '@/core/contact';

/** This app and this phone, for a mail to the developer (core/contact.ts). The version is the one Settings shows. */
export function thisApp(): AppInfo {
  const isPad = Platform.OS === 'ios' && Platform.isPad;
  return {
    app: Constants.expoConfig?.version ?? '',
    ...describeDevice(Platform.OS, Platform.Version, (Platform.constants ?? {}) as unknown as Record<string, unknown>, isPad),
  };
}
