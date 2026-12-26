import { useState } from 'react';

import { clampRatio } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import { coverage, inWindow, levelOf, priceKind, type Level } from '@/core/chain/gasStats';
import type { Network, NetworkId } from '@/core/chain/networks';
import { getSettingsStore, useSetting } from '@/store/settings';

import { useGasHistory } from './gasHistory';

/**
 * The ratio to the current gas price the owner last chose on the fee sheet for a network: the default there next
 * time. Held to 0.5–2× whatever was saved (clampRatio), 1× when nothing was.
 */
export function feeRatioFor(id: NetworkId): number {
  return clampRatio(getSettingsStore().get('feeRatios')[id] ?? 1);
}

/** For the next time only: what is on screen has it already. So on a full phone it is not kept, and nothing is said. */
export function setFeeRatio(id: NetworkId, ratio: number): void {
  const s = getSettingsStore();
  try {
    s.set('feeRatios', { ...s.get('feeRatios'), [id]: clampRatio(ratio) });
  } catch {
    // Uncaught, it closed the app over a payment that was ready (audit A4-J183).
  }
}

/** feeRatioFor, kept up to date. */
export function useFeeRatio(id: NetworkId): number {
  const [all] = useSetting('feeRatios');
  return clampRatio(all[id] ?? 1);
}

export type FeeLevel = {
  /** Where the price of now sits among the 30 days; null until they are read (no colour, no meter yet). */
  level: Level | null;
  /** The price of now in the same terms as the history (wei per gas), for the meter's centre. */
  price: number | null;
  /** How much of the 30 days is read, 0 to 1. */
  fraction: number;
  /** The network is younger than 30 days: there is nothing to compare with. */
  short: boolean;
};

/** The network's 30 days of gas prices (read while this is on screen) and where the price of `quote` sits among them. */
export function useFeeLevel(network: Network | null, quote: FeeQuote | null): FeeLevel & { samples: ReturnType<typeof useGasHistory>['samples']; now: number } {
  const history = useGasHistory(network);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const kind = priceKind(inWindow(history.samples, now));
  const m = quote?.market;
  const price = m ? Number(kind === 'full' ? m.baseFee + m.tip : m.baseFee) : null;
  return {
    level: price !== null ? levelOf(history.samples, price, now) : null,
    price,
    fraction: coverage(history.samples, now).fraction,
    short: history.short,
    samples: history.samples,
    now,
  };
}
