import { AccountsError } from '@/core/accounts/accounts';
import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { t } from '@/i18n';

/**
 * Why a wallet or an address was not added, in the owner's language. 「もう入っています」 only when it is: said of every
 * failure, it told an owner whose phone was full that the key was in the app, and the old copy could be thrown away
 * (audit A4-L8).
 */
export function addWalletErrorText(e: unknown): string {
  if (e instanceof AccountsError && e.code === 'duplicate-address') return t('このアドレスはもう入っています');
  if (isStorageFull(e)) return t(STORAGE_FULL_SAVE_TEXT);
  return t('追加できませんでした');
}
