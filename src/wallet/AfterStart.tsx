import type { ReactNode } from 'react';

import { useWallet } from './WalletProvider';

/**
 * What stands beside the screens and reads the saved lists (TxRunner, TxNoticeHost): only once the start is through. In
 * the first render it found rows that could not be read, and the throw took down the screen that says so (audit A4-L28,
 * J08). A phone's notice that opened the app is kept by the phone until it is asked for.
 */
export function AfterStart({ children }: { children: ReactNode }) {
  const { status } = useWallet();
  return status === 'loading' || status === 'unreadable' ? null : children;
}
