import { useEffect, useEffectEvent, useRef } from 'react';
import { AppState } from 'react-native';

import { QUOTE_GOOD_MS, quoteOld, type QuotedAt } from '@/core/chain/feeGuard';
import { monotonicNow } from '@/core/guard/clock';

/** How often it is looked whether the fee on the screen is old. */
const LOOK_MS = 5_000;

/**
 * Has the fee that stands on a screen worked out anew about once a minute (audit A4-J195), so that a screen left open
 * never goes on showing, nor signing, the price of long ago. `on`: the screen is idle, with a fee on it. `at`: when that
 * fee was worked out. `again` asks for a new one; false: not now (a swipe is under way), and it is asked at the next
 * look. One that could not be had is asked for again a minute later. `good`: how long the one there is good for, when
 * not a minute. Not while the app is not in front.
 */
export function useFeeAgain(on: boolean, at: () => QuotedAt | null | undefined, again: () => boolean, good = QUOTE_GOOD_MS): void {
  const tried = useRef<QuotedAt | null>(null);
  const look = useEffectEvent(() => {
    if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
    const from = at();
    if (!from || !quoteOld(from, good) || (tried.current && !quoteOld(tried.current, good))) return;
    if (again()) tried.current = monotonicNow();
  });
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => look(), LOOK_MS);
    return () => clearInterval(timer);
  }, [on]);
}
