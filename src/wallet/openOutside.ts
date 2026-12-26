import { Linking } from 'react-native';

import { t } from '@/i18n';

/**
 * Opens an address outside the app: a page in the phone's browser, a mail in its mail app. True once the phone took
 * it; where it has nothing that does, that is said (`otherwise`, or simply that it could not be opened).
 */
export async function openOutside(toast: { show(text: string): void }, url: string, otherwise?: () => string | Promise<string>): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    toast.show(otherwise ? await otherwise() : t('開けませんでした'));
    return false;
  }
}
