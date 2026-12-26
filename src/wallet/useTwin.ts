import { useEffect, useState } from 'react';
import type { Address, Hex } from 'viem';

import { cancelledIn } from '@/core/activity/activity';
import { isBuiltin, type NetworkId } from '@/core/chain/networks';
import { clockNowOrWall } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { countsDown, recentTwin, type Twin } from '@/core/history/twin';
import { useJsonStore } from '@/store/jsonStore';

import { getActivityStore } from './activityStore';
import { useReservedSpends } from './reserved';

/** How often a notice that says for how many minutes more a shop can send a signature is drawn again. */
const COUNT_DOWN_MS = 30_000;

/**
 * recentTwin by the same rows on every screen that says it (the send screen, 「お店に支払う」, a site's request; J06): the
 * history, and what the owner said yes to that is not signed yet, a site's and an own send alike. Those, and what is
 * out and in no block yet, count however long ago they were (audit A4 C326). Drawn again as they change, and every half
 * minute while a 「手数料はお店」 signature is counted down (audit A4-I182: it stood at 「あと 1 分」 for good). A request
 * still on its sheet is in neither, so it never finds itself.
 *
 * Left out: a send that never ran, as its cancel is in a block (audit A4-I184), except where that is one endpoint's word:
 * on a network the owner added, and where no public RPC showed the cancel (oneSaid, audit A4 C368); and `over`, the signature the screen itself has just said ran out before the shop
 * used it (A4-I182). Neither changes what counts toward 送金認証の設定.
 */
export function useTwin(history: readonly SendRecord[]): (to: Address | readonly Address[], network: NetworkId, over?: Hex | null) => Twin | null {
  const reserved = useReservedSpends();
  const activity = useJsonStore(getActivityStore());
  const counting = history.some((s) => countsDown(s, clockNowOrWall()));
  const [, drawAgain] = useState(0);
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => drawAgain((n) => n + 1), COUNT_DOWN_MS);
    return () => clearInterval(timer);
  }, [counting]);
  return (to, network, over) => {
    const waiting = new Set(reserved);
    const out = new Set(activity.flatMap((x) => (x.state === 'sent' ? x.hashes : [])));
    const cancelled = activity.filter((x) => !x.oneSaid);
    const rows = [...reserved, ...history].filter((s) => !(isBuiltin(s.network) && cancelledIn(cancelled, s.hash)) && !(over && s.kind === 'signed' && s.hash === over));
    return recentTwin(rows, { to, network, now: clockNowOrWall(), out: (s) => waiting.has(s) || out.has(s.hash) });
  };
}
