import { useSyncExternalStore } from 'react';

import type { NetworkId } from '@/core/chain/networks';

/**
 * The owner's own endpoint said a send was turned back and the public ones said it went through (audit H3,
 * auth-gates-rpc.md §3–§4): kept in memory for the network, so the send screens say so in red and offer the
 * standard endpoints. Gone when the endpoint is changed or removed, or the app starts again.
 */
let disagreed = new Set<NetworkId>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

export function noteRpcDisagreement(id: NetworkId): void {
  if (disagreed.has(id)) return;
  disagreed = new Set(disagreed).add(id);
  tell();
}

export function clearRpcDisagreement(id: NetworkId): void {
  if (!disagreed.has(id)) return;
  disagreed = new Set(disagreed);
  disagreed.delete(id);
  tell();
}

export function rpcDisagreed(id: NetworkId): boolean {
  return disagreed.has(id);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** An endpoint saved before the host rules, of a form never taken, was dropped at start: said once in Settings. */
let dropped = false;
export function noteDroppedRpc(): void {
  dropped = true;
}
export function takeDroppedRpc(): boolean {
  const d = dropped;
  dropped = false;
  return d;
}

export function useRpcDisagreed(id: NetworkId): boolean {
  return useSyncExternalStore(subscribe, () => disagreed.has(id), () => disagreed.has(id));
}
