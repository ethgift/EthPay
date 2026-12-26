import { useSyncExternalStore } from 'react';
import { getAddress, type Address } from 'viem';

/**
 * Pairs of look-alike addresses the app warned about (audit A2-L2, D126), kept while the app is open (memory only):
 * whichever of the two is picked after the warning, it is warned about again. Without this, an address paid once
 * (counted as known) went through quietly as soon as the owner left the real one the warning was shown for.
 */
type Pair = readonly [Address, Address];

let pairs: readonly Pair[] = [];
const listeners = new Set<() => void>();

const same = (p: Pair, a: string, b: string) => {
  const [x, y] = [p[0].toLowerCase(), p[1].toLowerCase()];
  return (x === a && y === b) || (x === b && y === a);
};

/** Remembers that `a` and `b` were shown as look-alikes of each other. Nothing changes for a pair already kept. */
export function rememberPair(a: Address, b: Address): void {
  const [la, lb] = [a.toLowerCase(), b.toLowerCase()];
  if (la === lb || pairs.some((p) => same(p, la, lb))) return;
  pairs = [...pairs, [getAddress(a), getAddress(b)]];
  listeners.forEach((l) => l());
}

export function warnedPairs(): readonly Pair[] {
  return pairs;
}

/** For tests: forgets every pair. */
export function forgetPairs(): void {
  pairs = [];
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useWarnedPairs(): readonly Pair[] {
  return useSyncExternalStore(subscribe, warnedPairs, warnedPairs);
}
