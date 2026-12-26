/**
 * Which amounts of an allowance stand for all of a token, now and later: one rule for what reads a request, what the sheet
 * says, the question after its swipe, and what is always confirmed (「無制限の金額の引き出し許可」, authPolicy.ts).
 */

/** From here up it is everything, whatever the token: the largest number of a uint256, of Permit2's uint160 and of a uint128. */
export const UNLIMITED_FROM = 2n ** 128n - 1n;
/** The largest of a uint96 as well: UNI and COMP keep an allowance in one, and this one is never used up there. As an amount it means nothing. */
const LARGEST_96 = 2n ** 96n - 1n;

export const noLimit = (amount: bigint): boolean => amount >= UNLIMITED_FROM || amount === LARGEST_96;
