import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { useProtectedSurface } from '@/core/guard/protect';
import { msg, t } from '@/i18n';

import { a11yGuard, serviceNames, useStrictGuard } from './a11yGuard';
import { useAuthorize } from './AuthProvider';
import { useWallet } from './WalletProvider';

/** Said to a screen reader user when the words come up. */
export const ALOUD = msg('ひみつの言葉が読み上げられます。イヤホンを使うか、周りに人がいない所で聞いてください。');

export type SecretWordsState =
  | { status: 'loading' }
  | { status: 'ready'; words: string[] }
  /** Not confirmed: refused, or the app was left while it was asked (C289). `retry` asks again; none without a wallet. */
  | { status: 'denied'; retry?: () => void }
  /** Confirmed, but the phone did not give the words (audit A4-I47): nothing the owner did wrong. */
  | { status: 'unread'; retry: () => void }
  /** An accessibility service the app does not know is on (the strict guard): the words are not read. `names` may be ''. */
  | { status: 'blocked'; names: string };

/**
 * Loads one wallet's secret words for a backup screen. Blocks screenshots
 * and screen recording while mounted, and drops the words when the screen
 * closes. Unless the owner may see them already (right after setup, or a
 * confirmation a few minutes ago: hasWordsGrant), it first asks for the
 * confirmation that opens EthPay (useAuthorize). The phone's passcode counts
 * only while the phone's lock is what opens it (docs/DEVICE_LOCK.md 7.3); with
 * a passcode of the app's own it never does (audit M2).
 *
 * While an accessibility service the app does not know is on (a11yGuard's strict guard), the words are not read
 * at all, and words already shown are dropped when one is turned on (audit R2-M1: such a service can read them
 * off the screen).
 */
export function useSecretWords(walletId: string | null): SecretWordsState {
  useProtectedSurface('words');
  const wallet = useWallet();
  const authorize = useAuthorize();
  const strict = useStrictGuard();
  const [state, setState] = useState<SecretWordsState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    const blocked = () => (a11yGuard.strict() ? ({ status: 'blocked', names: serviceNames(a11yGuard.get().untrusted) } as const) : null);
    (async () => {
      if (!walletId) return setState({ status: 'denied' });
      const before = blocked();
      if (before) return setState(before);
      if (!wallet.hasWordsGrant(walletId)) {
        if (!(await authorize(t('ひみつの言葉を表示します'), undefined, { high: true }))) return alive && setState({ status: 'denied', retry });
        // The check of the words that follows the backup does not ask a second time.
        wallet.grantWords(walletId);
      }
      // Checked again: a service may have been turned on while the owner was being asked.
      const after = blocked();
      if (after) return alive && setState(after);
      const words = await wallet.readWords(walletId).catch(() => null);
      if (!alive) return;
      if (!words) return setState({ status: 'unread', retry });
      setState({ status: 'ready', words });
      // The screen reader will say them out loud: said to its user only, never written on the screen (D49).
      if ((await a11yGuard.current()).screenReader && alive) AccessibilityInfo.announceForAccessibility(t(ALOUD));
    })().catch(() => alive && setState({ status: 'denied', retry }));
    return () => {
      alive = false;
      setState({ status: 'loading' });
    };
    // Load once per wallet, and again when the strict guard comes or goes, or on 「もう一度ためす」; `wallet` changes on every accounts update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletId, strict, attempt]);

  return state;
}
