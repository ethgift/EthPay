/**
 * The app's language where the root layout is not drawn (the background task that checks transactions and tells
 * the phone): read from the setting and the phone, as src/app/_layout.tsx does.
 */
import { getLocales } from 'expo-localization';

import { getSettingsStore } from '@/store/settings';

import { languageForPhone, setLanguage } from './index';

export function setLanguageFromSettings(): void {
  try {
    const choice = getSettingsStore().get('language');
    setLanguage(choice === 'system' ? languageForPhone(getLocales()) : choice);
  } catch {
    // Kept as it is: the notices are still written, in the language the app last had in this run.
  }
}
