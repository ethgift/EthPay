import { isNetworkId, type NetworkId } from '@/core/chain/networks';
import { isDisplayCurrency, type DisplayCurrency } from '@/core/chain/priceFeeds';
import { isLanguageChoice, type LanguageChoice } from '@/i18n';
import type { ThemePreference } from '@/theme';

/** Every setting, its type and default. */
export type Settings = {
  theme: ThemePreference;
  /** Unlock and confirm with Face ID / fingerprint. */
  biometrics: boolean;
  /** Lock the app after this many seconds in the background. */
  autoLockSeconds: number;
  /** The network the home screen and sends use. */
  network: NetworkId;
  /** お店のレジ: the option that makes the 「お店」 tab appear (docs/SHOP.md). */
  shop: boolean;
  /** The owner of a PIN that is easy to guess (set before such PINs were refused) was asked once to change it (D54). */
  weakPinAsked: boolean;
  /** The phone's fingerprints or faces changed and biometric unlock was stopped: said once on the home screen. */
  bioInvalidated: boolean;
  /** The accessibility services not known to the app that the owner was already told of, once each (a11yGuard). */
  a11ySeen: string[];
  /** The address in use changed since the owner was last told; said once after the next unlock (activeNotice). */
  activeChanged: boolean;
  /** Per network, the ratio to the current gas price last chosen on the fee sheet (held to 0.5–2× when read: wallet/feeRatio). */
  feeRatios: Partial<Record<NetworkId, number>>;
  /** 「表示する通貨」: what fees are also shown in (wallet/prices); ETH is no conversion. */
  displayCurrency: DisplayCurrency;
  /** 「言語」: the phone's language, or one the owner chose (src/i18n, docs/I18N.md). */
  language: LanguageChoice;
};

export type SettingKey = keyof Settings;

export const defaultSettings: Settings = {
  theme: 'system',
  biometrics: true,
  autoLockSeconds: 60,
  network: 'ethereum',
  shop: false,
  weakPinAsked: false,
  bioInvalidated: false,
  a11ySeen: [],
  activeChanged: false,
  feeRatios: {},
  displayCurrency: 'jpy',
  language: 'system',
};

const AUTO_LOCK_CHOICES = [0, 30, 60, 300, 900] as const;

/** Validators: return the value if it is acceptable, otherwise `undefined`. */
const validators: { [K in SettingKey]: (raw: unknown) => Settings[K] | undefined } = {
  theme: (raw) => (raw === 'system' || raw === 'light' || raw === 'dark' ? raw : undefined),
  biometrics: (raw) => (typeof raw === 'boolean' ? raw : undefined),
  autoLockSeconds: (raw) =>
    typeof raw === 'number' && (AUTO_LOCK_CHOICES as readonly number[]).includes(raw) ? raw : undefined,
  network: (raw) => (isNetworkId(raw) ? raw : undefined),
  shop: (raw) => (typeof raw === 'boolean' ? raw : undefined),
  weakPinAsked: (raw) => (typeof raw === 'boolean' ? raw : undefined),
  bioInvalidated: (raw) => (typeof raw === 'boolean' ? raw : undefined),
  a11ySeen: (raw) =>
    Array.isArray(raw) && raw.length <= 64 && raw.every((x) => typeof x === 'string' && x.length <= 300) ? (raw as string[]) : undefined,
  activeChanged: (raw) => (typeof raw === 'boolean' ? raw : undefined),
  feeRatios: (raw) =>
    raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length <= 64 && Object.entries(raw).every(([k, v]) => isNetworkId(k) && typeof v === 'number' && Number.isFinite(v))
      ? (raw as Partial<Record<NetworkId, number>>)
      : undefined,
  displayCurrency: (raw) => (isDisplayCurrency(raw) ? raw : undefined),
  language: (raw) => (isLanguageChoice(raw) ? raw : undefined),
};

export const settingKeys = Object.keys(defaultSettings) as SettingKey[];

/** Parses a stored JSON string. Unknown or broken values fall back to the default. */
export function decodeSetting<K extends SettingKey>(key: K, stored: string | null): Settings[K] {
  if (stored == null) return defaultSettings[key];
  try {
    return validators[key](JSON.parse(stored)) ?? defaultSettings[key];
  } catch {
    return defaultSettings[key];
  }
}

export function encodeSetting<K extends SettingKey>(key: K, value: Settings[K]): string {
  if (validators[key](value) === undefined) {
    throw new Error(`Invalid value for setting "${key}"`);
  }
  return JSON.stringify(value);
}
