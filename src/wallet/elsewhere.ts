import { useEffect, useState } from 'react';
import type { Address } from 'viem';

import type { TxRecord } from '@/core/activity/activity';
import { txNetwork, type NetworkId } from '@/core/chain/networks';
import { msg } from '@/i18n';

import { getActivityStore } from './activityStore';
import { getClient } from './chainState';
import { COUNT_WAIT_MS, within } from './nonces';
import { publicOpinions } from './opinions';

/** Said before a send's swipe and on the card of one that is out, while waitsElsewhere() (audit C295). */
export const ELSEWHERE = msg('このアドレスから、ほかのスマホやウォレットで送った取引が、まだ終わっていません。それが終わるまで届きません。');

/** Whether this app's list explains the number `n`: one of its own is out with it, or has ended in a block with it. */
const ours = (list: readonly TxRecord[], from: Address, network: NetworkId, n: number) =>
  list.some((x) => x.nonce === n && x.network === network && x.from.toLowerCase() === from.toLowerCase() && x.state !== 'lost' && x.state !== 'waiting');

/** The lower middle: of two the lower, of three the middle (as the number itself is chosen, nonces.ts). */
const lowMid = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];

/**
 * Whether a transaction of this account that this app did not send waits for a block (audit C295): sent from another
 * phone or wallet with the same words, it goes first, and nothing sent here gets in before it. The usual client's counts
 * show it (more waiting than this app has out), and the public endpoints that answer do not say otherwise. `before`:
 * only one that stands before this number. False whenever it cannot be told: this is a notice, and holds up nothing.
 */
export async function waitsElsewhere(networkId: NetworkId, from: Address, before = Infinity): Promise<boolean> {
  try {
    const counts = (c: Pick<ReturnType<typeof getClient>, 'getTransactionCount'>) =>
      Promise.all([c.getTransactionCount({ address: from, blockTag: 'pending' }), c.getTransactionCount({ address: from, blockTag: 'latest' })]);
    const unknown = ([pending, latest]: number[]) => {
      const list = getActivityStore().get();
      for (let n = latest; n < Math.min(pending, before); n++) if (!ours(list, from, networkId, n)) return true;
      return false;
    };
    const usual = await counts(getClient(networkId));
    if (!unknown(usual)) return false;
    const others = await Promise.all(publicOpinions(txNetwork(networkId)).map((c) => within(COUNT_WAIT_MS, counts(c))));
    const all = [usual, ...others.filter((x) => x !== null)];
    return unknown([lowMid(all.map((x) => x[0])), lowMid(all.map((x) => x[1]))]);
  } catch {
    return false;
  }
}

/** waitsElsewhere(), asked once when what is asked about is first shown; false until it is known. `off`: not asked. */
export function useWaitsElsewhere(p: { network: NetworkId; from: Address | undefined; before?: number; off?: boolean }): boolean {
  const { network, from, before, off } = p;
  const key = off || !from ? null : `${network}:${from.toLowerCase()}:${before ?? ''}`;
  const [found, setFound] = useState<string | null>(null);
  useEffect(() => {
    if (!key || !from) return;
    let on = true;
    void waitsElsewhere(network, from, before).then((yes) => on && setFound(yes ? key : null));
    return () => {
      on = false;
    };
  }, [key, network, from, before]);
  return !!key && found === key;
}
