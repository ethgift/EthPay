import type { Address } from 'viem';

import type { Stamp } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { ageOf, countsTowardLimit, WINDOW_MS } from '@/core/limits/limits';

/** How long the same payer is not handed a second coupon on the swipe alone at a register facing customers. */
export const SAME_PAYER_MS = 60 * 60 * 1000;

/**
 * Whether handing out a coupon asks for Face ID or the PIN (audit R2-L16, R2-L17). The coupon has its own
 * count (`perDay`, set by the owner with the PIN): the token's 送金認証の設定 is not looked at, so
 * raising it for coupons never opens the token's other sends. Asked for
 *   - when the owner let none go on the swipe alone (`perDay` 0), or the clock nobody can set cannot be read;
 *   - past `perDay` coupons in 24 hours;
 *   - at a register facing customers (`held`), for a payer who had one in the last hour: by the address it went to, and
 *     by the account that paid (`payer`), since a customer asked to show an address may show another each time (audit
 *     A4-I83).
 * Coupons are counted from the send history: every send of this token of exactly the coupon's amount, from any address
 * of the wallet, as the 24-hour total of ordinary sends is (audit A4-I82: moving to another of them asks nothing, and
 * the count began at 0 again). A send that is not a coupon may be counted too; that only makes it ask sooner.
 */
export function couponNeedsAuth(p: { perDay: number; held: boolean; history: SendRecord[]; tokenId: string; to: Address; payer: Address | null; amount: bigint; now: Stamp | null }): boolean {
  if (!p.now || p.perDay <= 0) return true;
  const now = p.now;
  const sent = p.history.filter((s) => s.tokenId === p.tokenId && s.kind === undefined && s.amount === p.amount.toString() && countsTowardLimit(s));
  if (sent.filter((s) => ageOf(s, now) < WINDOW_MS).length >= p.perDay) return true;
  const them = [p.to, p.payer].map((a) => a?.toLowerCase());
  return p.held && sent.some((s) => (them.includes(s.to.toLowerCase()) || (!!s.payer && them.includes(s.payer.toLowerCase()))) && ageOf(s, now) < SAME_PAYER_MS);
}
