import { broughtInBy, type Account, type AccountsState } from '@/core/accounts/accounts';
import { t } from '@/i18n';

/**
 * Said before a private key or secret words are taken in, and beside 「これを使う」 of an address taken in from outside
 * (audit R2-L9): a key or words that somebody gave are theirs too, and what is put there can be taken. In the caution
 * colour, on the screen where they are put in, in its confirmation (the owner's words, 2026-12-11) and in the sheet of
 * the address (switching asks for nothing since 2026-12-23).
 */
export const IMPORT_WARNING = {
  get key(): string {
    return t('他人からもらった秘密鍵は読み込まないでください。資産を入れると盗まれる恐れがあります。');
  },
  get words(): string {
    return t('他人からもらったひみつの言葉は読み込まないでください。資産を入れると盗まれる恐れがあります。');
  },
};

/** The warning for putting this address in use: by how its wallet came here. Null for one made on this phone. */
export function importWarningFor(state: Pick<AccountsState, 'wallets'>, account: Pick<Account, 'walletId'>): string | null {
  const by = broughtInBy(state, account);
  return by && IMPORT_WARNING[by];
}
