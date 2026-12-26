import { getAddress, type Address } from 'viem';

import { hasHiddenCharacters } from '@/core/extensions/recipe';

import type { AccountsState, BackupState, Wallet } from './accounts';

/**
 * A wallet of a saved list whose vault is gone, as the sheet before 「消してやり直す」 shows it (StartProblemScreen; audit
 * A4-I166, the owner's decision D20 of 2026-12-25): which secret words or backup to look for, and which wallet has none.
 *
 * The key that signed the list went with the vault, or stayed in the old iPhone, so nobody can say any more that the app
 * wrote it: whoever had the iPhone's backup on a computer could have. It is only looked at, never used, and what the app
 * would not have written is left out: a name that is no name, a backup that is none it knows (null).
 */
export type FormerWallet = {
  wallet: Pick<Wallet, 'kind' | 'paper' | 'origin'> & { backup: BackupState | null };
  addresses: { name: string | null; address: Address }[];
};

const BACKUPS: readonly unknown[] = ['none', 'paper', 'icloud', 'google', 'imported'] satisfies BackupState[];

/** A name as the app writes one (updateAccount, uniqueNames): up to 24 characters in one line, with nothing in it that is not seen. */
const isName = (name: string): boolean => name.trim() !== '' && Array.from(name).length <= 24 && !hasHiddenCharacters(name) && !name.includes('\n');

/** The wallets of a list as it was found, each with its addresses, in the list's order. One without an address has nothing to be told by. */
export function formerWallets(found: AccountsState): FormerWallet[] {
  return found.wallets.flatMap((w) => {
    const addresses = found.accounts.filter((a) => a.walletId === w.id).map((a) => ({ name: isName(a.name) ? a.name : null, address: getAddress(a.address) }));
    if (!addresses.length) return [];
    return [{ wallet: { kind: w.kind, paper: w.paper, origin: w.origin, backup: BACKUPS.includes(w.backup) ? w.backup : null }, addresses }];
  });
}
