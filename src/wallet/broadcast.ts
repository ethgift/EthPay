import type { Hex } from 'viem';

import { txNetwork, type NetworkId } from '@/core/chain/networks';
import { alreadyKnown, numberGone, turnedAway } from '@/core/chain/sendErrors';

import { getClient } from './chainState';
import { landed } from './landed';
import { opinions } from './opinions';

/**
 * What came of putting signed bytes out (docs/security/fixes/clock-send.md §4, audit M10):
 * - accepted: an RPC took them (or has them already, or they are in a block).
 * - refused: every RPC asked turned them away for what they are (too little to pay for them, a fee under the
 *   base fee…): they are in no pool.
 * - unknown: anything else (no answer, a time-out, "number used" with no receipt to be found yet): they may be out.
 *   Never to be told as "not sent".
 */
export type Broadcast = 'accepted' | 'unknown' | 'refused';

/**
 * Sends the same bytes to every RPC of the network at once (the owner's own first, when there is one): one that
 * takes them is enough. The answers of all are kept, for a caller that wants to know more than the outcome. Never
 * throws: whatever goes wrong on the way is 'unknown' (the bytes are written down before this is called, and may be
 * out).
 */
export async function broadcast(networkId: NetworkId, raw: Hex, hash: Hex): Promise<{ outcome: Broadcast; errors: unknown[] }> {
  try {
    return await sendToAll(networkId, raw, hash);
  } catch (e) {
    return { outcome: 'unknown', errors: [e] };
  }
}

async function sendToAll(networkId: NetworkId, raw: Hex, hash: Hex): Promise<{ outcome: Broadcast; errors: unknown[] }> {
  // A network that is gone throws ('unknown'): its bytes never go to another chain's RPCs (audit A2-M6).
  const each = opinions(txNetwork(networkId));
  const clients = each.length ? each : [getClient(networkId)];
  const said = await Promise.allSettled(clients.map((c) => Promise.resolve().then(() => c.sendRawTransaction({ serializedTransaction: raw }))));
  const errors = said.flatMap((x) => (x.status === 'rejected' ? [x.reason as unknown] : []));
  if (said.some((x) => x.status === 'fulfilled') || errors.some(alreadyKnown)) return { outcome: 'accepted', errors };
  if (errors.some(numberGone)) {
    // Used up: by these bytes (through another RPC a moment ago, or on an earlier try), or by another transaction.
    // In a block already is "accepted"; anything else is for the watcher to tell.
    const got = await landed(clients, [hash]);
    return { outcome: got && got !== 'unknown' ? 'accepted' : 'unknown', errors };
  }
  return { outcome: errors.length === clients.length && errors.every(turnedAway) ? 'refused' : 'unknown', errors };
}
