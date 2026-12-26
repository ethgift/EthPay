import { getAccountsStore } from './WalletProvider';

/** The accounts store, for screens that edit names, icons and the active address. */
export function useAccountsStore() {
  return getAccountsStore();
}
