import type { Network } from '@/core/chain/networks';
import type { Prices } from '@/core/chain/priceFeeds';
import { capState, type FeeCap } from '@/core/sponsored/feeCap';

/**
 * The most a coupon's network fee may be before the person at the register is asked, where the shop set no cap of its
 * own (audit A4-L75). In the coin the fee is paid in, so that no price has to be read: 0.0002 ETH and 1 POL, about the
 * 50 and 10 yen that docs/REGISTER_GAS.md gives as examples of a cap for Ethereum and Polygon (1 ETH was 236,000 yen, 1
 * POL 10 yen). An ordinary day's coupon costs a few yen at most. Any other coin is held to the first: its worth is not
 * known here, and asking too soon is the safe side.
 */
export const COUPON_FEE_ASK = 2n * 10n ** 14n;
export const COUPON_FEE_ASK_POL = 10n ** 18n;

/**
 * Whether handing out a coupon asks for Face ID or the PIN for its fee alone: one of at most `maxFee` is over the
 * shop's own cap for 「手数料はお店」 (`cap`, on Ethereum when the shop turned that on), or cannot be held against it
 * (capState `unknown`, as there); without a cap, over the app's own number for the network's coin.
 */
export function couponFeeHigh(maxFee: bigint, network: Network, cap: FeeCap | undefined, prices: Prices): boolean {
  if (cap) return capState(maxFee, cap, prices) !== 'within';
  return maxFee > (network.chain.id === 137 ? COUPON_FEE_ASK_POL : COUPON_FEE_ASK);
}
