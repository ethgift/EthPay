/**
 * The words for confirming, and for the per-token amount above which a
 * send is confirmed. Kept apart from the hook that finds out which way the
 * phone confirms (wallet/useAuthLabel), so they can be used and tested
 * without the app's storage.
 */
import { t, msg } from '@/i18n';

/** Confirming with the app's own six digits. */
export const PIN_AUTH: string = msg('パスワード認証');

/** Confirming with the phone's own lock, on a phone with neither Face ID nor a fingerprint (docs/DEVICE_LOCK.md 4.1). */
export const PHONE_AUTH: string = msg('スマホの認証');

/**
 * The same as a thing one does, for a sentence: 「顔認証」「指紋認証」
 * 「パスワード認証」. Never a brand name (「Face ID をする」 does not read).
 */
export function authAct(label: string): string {
  return label === 'Face ID' ? t('顔認証') : label === 'Touch ID' ? t('指紋認証') : t(label);
}

/**
 * The name of the per-token amount above which a send is confirmed
 * (docs/SCREENS.md 7-11): 「送金認証の設定」, the same whichever way the phone
 * confirms (the owner's wording of 2026-12-17; short enough for one line).
 * The way itself is told in the sentence under it (authAmountSays).
 */
export function authAmountName(): string {
  return t('送金認証の設定');
}

/** What that amount does, in one sentence, for the screens where it is set. */
export function authAmountSays(label: string): string {
  return t('ここで設定した金額を超える送金をやるときには{auth}を求めます。', { auth: authAct(label) });
}
