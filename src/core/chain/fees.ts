import { chainFee } from '@/core/tokens/balances';

import type { SignedAuthorization } from 'viem';

import type { ChainClient } from './client';

export type FeeQuote = {
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** What the sender must hold for the fee in the worst case (gas × maxFeePerGas). */
  maxFee: bigint;
  /** What it will likely cost (gas × (base fee + tip)), for display. */
  likelyFee: bigint;
  /** The guarded market the fee was priced from (src/wallet/feeQuote.ts): the fee at another ratio is priced from it (feeGuard.priced). */
  market?: Market;
};

/** The market at 1× after the guard (feeGuard.guardMarket): the base fee, the tip, and the cap the tip stays under at any ratio. */
export type Market = { baseFee: bigint; tip: bigint; tipCap: bigint };

export type TxRequest = {
  from: `0x${string}`;
  to: `0x${string}`;
  value: bigint;
  data?: `0x${string}`;
  /**
   * EIP-7702 only: a customer's delegation to Calibur v1.0.0 that a register sends with the customer's payment
   * (docs/EIP7702.md §2; src/core/sponsored). With it the transaction is signed as type 4.
   */
  authorizationList?: SignedAuthorization[];
  /**
   * EIP-7702 only: the account takes its own delegation off (a send of nothing to itself, with an authorization to the
   * zero address signed for the number after this transaction's own: src/core/sponsored/sign.ts, signRemoval). Made
   * only by 「委任を取り消す」 in the address's settings, never from a site's request. Signed in signWithNonce, which knows
   * the number.
   */
  removeDelegation?: true;
  /**
   * EIP-7702 only: 「残った鍵を消す」 (audit A3B-M2, D153; set by src/wallet/leftoverRemoval.ts): the account sends itself
   * Calibur's execute(BatchedCall) of removals only (src/core/sponsored/cleanup.ts), with a delegation to Calibur v1.0.0
   * signed for the number after this transaction's own. Signed in signWithNonce, which knows the number. Never cancelled
   * or signed again without the delegation (D160).
   */
  cleanLeftovers?: true;
  /**
   * The block the gas is estimated against, when not the latest: 'pending' for a register's 「手数料はお店」, whose
   * checks read the customer's pending state (audit A3B-L7).
   */
  estimateAt?: 'pending';
};

/**
 * Whether the transaction carries an EIP-7702 authorization: one handed in (`authorizationList`, a register's
 * 「手数料はお店」) or one signWithNonce adds for the sender's own next number (`removeDelegation`, `cleanLeftovers`).
 * Such a transaction is never signed again faster: without its authorization it would do something else, or nothing.
 */
export const carriesAuthorization = (tx: Pick<TxRequest, 'authorizationList' | 'removeDelegation' | 'cleanLeftovers'>): boolean =>
  !!(tx.authorizationList?.length || tx.removeDelegation || tx.cleanLeftovers);

/**
 * Whether the transaction carries the sender's OWN authorization, signed for the number after its own
 * (`removeDelegation`, `cleanLeftovers`): such a one is never cancelled either (D160, audit A3B-L11). A cancel would
 * use up its number and leave the authorization, public once sent, good for the next number, for anyone to use: a
 * removal anyone could make later, or a delegation that would bring leftover keys to life (D153). A register's payment
 * carries the customer's authorization, not its own: it can still be cancelled (build choice 8 of 2026-12-14); that
 * authorization was public in the customer's QR anyway, and is harmless alone (an account with leftovers is never
 * paid from that way). A new kind of transaction that carries its sender's own authorization is added here.
 */
export const carriesOwnAuthorization = (tx: Pick<TxRequest, 'removeDelegation' | 'cleanLeftovers'>): boolean => !!(tx.removeDelegation || tx.cleanLeftovers);

/** The gas an authorization in a transaction costs at most (EIP-7702's PER_EMPTY_ACCOUNT_COST). */
export const AUTHORIZATION_GAS = 25_000n;

/**
 * The gas a removal of the account's own delegation is signed with, fixed, never estimated (audit A3B-L10): an
 * estimate runs the current delegate's code on the empty call to oneself, and a delegate made to block removals can
 * make that millions of gas, more than the account can pay for. The removal itself runs no code (the authorization to
 * the zero address takes the code off before the call): 21,000 + 25,000 for the authorization = 46,000, used 36,800
 * after the refund on a mainnet fork (2026-12-13). 4,000 more as a margin. Its shape (to oneself, 0, no data) is forced
 * where it is signed (signWithNonce). Enough after Glamsterdam too: 19,816 used on Sepolia, where it is on (audit A4,
 * C300). Not to be raised with what an authorization costs then: an account with little ETH could not pay for it.
 */
export const REMOVAL_GAS = 21_000n + AUTHORIZATION_GAS + 4_000n;

/** Gas for contract calls gets 20% headroom: state can change before the send lands. */
export const GAS_HEADROOM_PERCENT = 120n;

/**
 * EIP-1559 fee estimate for one transaction from one client, as that client's RPC says it, with no cap. Plain ETH
 * sends use exactly 21000 gas; token transfers are estimated and padded. The app signs with src/wallet/feeQuote.ts
 * (guardedQuote) instead (audit M12); this stays for tests on the local chain. A fee or gas no chain can charge is a
 * read that failed, as there (chainFee, audit A2-L18).
 */
export async function quoteFee(client: ChainClient, tx: TxRequest): Promise<FeeQuote> {
  const [fees, block, estimated] = await Promise.all([
    client.estimateFeesPerGas(),
    client.getBlock({ blockTag: 'latest' }),
    tx.data ? client.estimateGas({ account: tx.from, to: tx.to, value: tx.value, data: tx.data, ...(tx.authorizationList ? { authorizationList: tx.authorizationList } : null) }) : Promise.resolve(21_000n),
  ]);
  const tip = chainFee(fees.maxPriorityFeePerGas);
  const maxFeePerGas = chainFee(fees.maxFeePerGas, tip);
  const gas = tx.removeDelegation ? REMOVAL_GAS : tx.data ? (chainFee(estimated) * GAS_HEADROOM_PERCENT) / 100n : estimated;
  const baseFee = chainFee(block.baseFeePerGas ?? maxFeePerGas);
  return {
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas: tip,
    maxFee: gas * maxFeePerGas,
    likelyFee: gas * (baseFee + tip),
  };
}
