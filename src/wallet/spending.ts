import type { NetworkId } from '@/core/chain/networks';
import type { Decoded } from '@/core/decode/decode';
import { clockNowOrWall, safeClockNow, type Stamp } from '@/core/guard/clock';
import { sendNeedsAuth } from '@/core/limits/limits';
import { allowanceExcess, allowancesPast, sizeRequest, type AllowanceExcess, type RequestSize } from '@/core/provider/authPolicy';
import { nativeToken } from '@/core/tokens/registry';

import { getHistoryStore } from './chainState';
import { getContactsStore, getLimitsStore } from './protectedStores';
import { reservedSpends } from './reserved';
import { allTokens } from './tokenState';
import { trustedNow } from './unlockClock';

/**
 * What counts toward the 24-hour amount at `now`: the history, and what a site's transactions the owner said yes to
 * will spend while they wait (audit M11). Those count as of now for as long as they wait: one that waits longer than
 * the window is not let out of it before it has even gone (its own row starts the window when it is signed).
 */
/** The send history was found changed outside the app less than 24 hours ago: every send asks (D134, audit A2-L43). */
const historyChanged = (now: Stamp) => getHistoryStore().changedWithin?.(now) === true;

const spends = (now: Stamp) => [...getHistoryStore().get(), ...reservedSpends().map((r) => ({ ...r, at: now.wall, stamp: now }))];

/**
 * The one way the app decides whether a send or a site's request is over 送金認証の設定 now, for
 * the send screen, a site, a shop payment and coupons alike (docs/security/fixes/clock-send.md §3, §6). The 24-hour
 * window is measured on the clock nobody can set; if the phone's clock was set since the unlock, every send asks
 * (audit M3).
 */
export function needsAuthNow(p: { tokenId: string; to: string; amount: bigint }): boolean {
  const now = trustedNow();
  if (!now || historyChanged(now)) return true;
  return sendNeedsAuth({ limits: getLimitsStore().get(), history: spends(now), contacts: getContactsStore().get(), ...p, now });
}

/**
 * Whether every send asks for now, whatever its amount and whatever the owner chose for sites (audit A4-C313): for 24
 * hours after the send history was found changed outside the app, and until the next unlock once the phone's clock was set.
 */
export function everySendAsks(): boolean {
  const now = trustedNow();
  return !now || historyChanged(now);
}

/** A site's request against 送金認証の設定 as it stands at this moment (see sizeRequest). */
export function sizeNow(decoded: Decoded, networkId: NetworkId): RequestSize {
  const now = trustedNow();
  const at = now ?? clockNowOrWall();
  const size = sizeRequest(decoded, {
    tokens: allTokens(networkId),
    nativeId: nativeToken(networkId).id,
    limits: getLimitsStore().get(),
    history: spends(at),
    contacts: getContactsStore().get(),
    now: at,
  });
  return now && !historyChanged(now) ? size : { ...size, large: true };
}

/**
 * An allowance in a request against 送金認証の設定 at this moment (see allowanceExcess), the site's
 * waiting transactions counted. With the window not trusted (the phone's clock was set since the unlock, or locked),
 * no amount is taken as set: any allowance of something is past it.
 */
export function allowanceExcessNow(decoded: Decoded, networkId: NetworkId): AllowanceExcess {
  return allowanceExcess(decoded, excessContext(networkId));
}

function excessContext(networkId: NetworkId) {
  const now = trustedNow();
  const at = now ?? clockNowOrWall();
  return { tokens: allTokens(networkId), limits: now && !historyChanged(now) ? getLimitsStore().get() : {}, history: spends(at), contacts: getContactsStore().get(), now: at };
}

/** The tokens a request allows more of than the owner's amount at this moment, and how much of each (audit A4-C330). */
export function allowancesPastNow(decoded: Decoded, networkId: NetworkId): { id: string; symbol: string; decimals: number; amount: bigint }[] {
  const tokens = allTokens(networkId);
  return allowancesPast(decoded, excessContext(networkId)).flatMap(({ id, amount }) => {
    const token = tokens.find((t) => t.id === id);
    return token ? [{ id, symbol: token.symbol, decimals: token.decimals, amount }] : [];
  });
}

/** The time a send is recorded with: by the phone's clock, and on the clock nobody can set when it can be read. */
export function sentAt(): { at: number; stamp?: Stamp } {
  const s = safeClockNow();
  return s ? { at: s.wall, stamp: s } : { at: Date.now() };
}
