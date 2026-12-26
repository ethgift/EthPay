/**
 * What an RPC's answer to a sending (eth_sendRawTransaction) or to a fee quote says, by its words. Shared by every
 * way the wallet sends (docs/security/fixes/clock-send.md §4): what one RPC says is never the whole story, so these
 * only sort the answers; what is made of them is the caller's affair.
 *
 * A dropped connection, a time-out, a server error or a rate limit match none of them: they say nothing either way.
 */
const message = (e: unknown) => (e instanceof Error ? `${e.name} ${e.message}` : '');

/** The node has these very bytes already: they arrived before (perhaps on a try whose answer was lost). */
export const alreadyKnown = (e: unknown) => /already known|already imported|known transaction|alreadyexists/i.test(message(e));

/** The account's transaction number is used up: some transaction with it is in a block (these bytes, sent through another RPC a moment before, among them). */
export const numberGone = (e: unknown) => /nonce too low|nonce is too low|nonce has already been used|already been used|invalid nonce|old nonce|oldnonce/i.test(message(e));

/** Bytes signed earlier for this number are waiting in the node's pool, and these do not pay enough more to take their place. */
export const outbid = (e: unknown) => /replacement transaction underpriced|replacement fee too low/i.test(message(e));

/** The fee these bytes offer is no longer enough: the same number has to be signed for again, with the fee of now. */
export const feeTooLow = (e: unknown) => /underpriced|fee cap|max fee per gas less than|fee too low/i.test(message(e));

/**
 * geth's pool holds one transaction at a time for an account with code (an EIP-7702 delegation, core/txpool/errors.go:
 * ErrInflightTxLimitReached, and the gapped-nonce rule of legacypool's checkDelegationLimit): these bytes were not
 * taken now, but nothing is wrong with them; they go in once the account's earlier transaction is in a block (audit
 * A3B-L12). Never a refusal: they stay written down and are sent again.
 */
export const waitsTurn = (e: unknown) => /in-flight transaction limit reached for delegated accounts|gapped-nonce tx from delegated accounts/i.test(message(e));

/** The chain's own no to a call or a fee quote: it would be turned back, or the account cannot pay for it. Not a failing connection. */
export const refused = (e: unknown) => !waitsTurn(e) && /revert|insufficient funds|exceeds balance|exceeds the balance|out of gas|gas required exceeds/i.test(message(e));

/**
 * The node turning the bytes away for what they are: they are not in its pool (too little to pay for them, a fee
 * under the block's base fee, a bad signature). Not "replacement underpriced" (another transaction holds the number
 * there, maybe one of ours) and not "number used" (maybe these very bytes), and not geth's one-at-a-time for a
 * delegated account (waitsTurn: they go in after the earlier one).
 */
export const turnedAway = (e: unknown) =>
  !outbid(e) &&
  !waitsTurn(e) &&
  /insufficient funds|intrinsic gas too low|exceeds block gas limit|max fee per gas less than block base fee|fee cap less than block base fee|tip higher than fee cap|transaction underpriced|exceeds the configured cap|oversized data|invalid sender|invalid signature|invalid chain id/i.test(message(e));

/** Why every RPC turned a sending away, in the words the send screens use: the balance, the fee, or anything else. */
export function refusalOf(errors: unknown[]): 'funds' | 'fee' | 'other' {
  if (errors.some((e) => /insufficient funds|exceeds balance|exceeds the balance/i.test(message(e)))) return 'funds';
  if (errors.some((e) => /underpriced|base fee|fee cap|tip higher than fee cap/i.test(message(e)))) return 'fee';
  return 'other';
}

/** viem's name for "the chain has no receipt for this hash" (as against "the chain could not be asked"). */
export const noReceipt = (e: unknown) => e instanceof Error && e.name === 'TransactionReceiptNotFoundError';
