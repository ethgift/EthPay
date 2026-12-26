import { EMPTY } from '@/core/accounts/accounts';
import type { AccountsStore } from '@/core/accounts/store';
import { getAccountsStore } from '@/wallet/WalletProvider';

/**
 * For tests that empty the vault between two wallets of one file: the address list goes with it. The app takes a list
 * without a vault for a wallet the phone lost, and says so instead of starting afresh (audit A4-M9).
 */
export function forgetAddresses(): void {
  const list = getAccountsStore() as AccountsStore;
  if (list.get().wallets.length) list.update(() => EMPTY);
}
