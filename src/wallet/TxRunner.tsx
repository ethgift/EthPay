import { useEffect, useRef, useState } from 'react';

import { startGasHistory, stopGasHistory } from './gasHistory';
import { setTxSigner, startWatching, stopWatching } from './txActivity';
import { useWallet } from './WalletProvider';

/**
 * The TxRunner that started the watcher, and the one whose open wallet signs. On Android the app's screen is made anew
 * when the font size, the display size or the language is changed: the new screen's TxRunner may start before the old
 * one's ends, and the old one's end stops neither what the new one started nor its signer (audit A2-L48).
 */
let liveRunner: object | null = null;
let signedBy: object | null = null;

/**
 * Keeps the transactions moving while the app is open (txActivity): looks
 * for the ones that are out, and, while the wallet is unlocked, sends the
 * waiting ones when their turn comes. Draws nothing.
 */
export function TxRunner() {
  const wallet = useWallet();
  const unlocked = wallet.status === 'unlocked';
  const latest = useRef(wallet);
  const [me] = useState(() => ({}));
  useEffect(() => {
    latest.current = wallet;
  });

  useEffect(() => {
    if (!unlocked) return;
    signedBy = me;
    setTxSigner({
      withSigningKey: (id, fn) => latest.current.withSigningKey(id, fn),
      accountIdOf: (address) => latest.current.accounts.accounts.find((a) => a.address.toLowerCase() === address.toLowerCase())?.id,
    });
    return () => {
      if (signedBy !== me) return;
      signedBy = null;
      setTxSigner(null);
    };
  }, [unlocked, me]);

  useEffect(() => {
    liveRunner = me;
    startWatching();
    // The fee sheet's 30 days of gas prices may be read while the app is open (only for what is on screen).
    startGasHistory();
    return () => {
      if (liveRunner !== me) return;
      liveRunner = null;
      stopWatching();
      stopGasHistory();
    };
  }, [me]);

  return null;
}
