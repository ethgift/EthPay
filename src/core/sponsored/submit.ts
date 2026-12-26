import { encodeFunctionData, erc20Abi, isAddressEqual, parseEventLogs, recoverTypedDataAddress, type Address, type Hex, type Log, type SignedAuthorization } from 'viem';
import { recoverAuthorizationAddress } from 'viem/utils';

import type { ChainClient } from '@/core/chain/client';
import type { TxRequest } from '@/core/chain/fees';
import { refused } from '@/core/chain/sendErrors';
import { monotonicNow } from '@/core/guard/clock';

import { CALIBUR, CALIBUR_DESIGNATION, caliburAbi, delegationOf, isPinnedCode, isSponsoredChain } from './calibur';
import { batchDigest, batchTypedData, BatchRefused, checkDomain, DEADLINE_S, executeData, paymentBatch, type CaliburDomain, type Order, type SignedBatch } from './payment';
import { validAuthorizationSignature, type SponsoredAnswer } from './qr';

/**
 * The register's side of a payment whose fee the shop pays (docs/EIP7702.md §2): what it makes sure of, reading the
 * chain only, before it signs and sends the customer's payment as its own transaction. Nothing the customer's QR says
 * is taken as it stands: the payment is rebuilt from the register's own order, and the customer's signatures must be
 * the customer's over exactly that.
 *
 * What it cannot make sure of beforehand is whether the money arrives: Calibur does not look at a token's answer to
 * `transfer`, so a token that answers false instead of failing would leave a transaction that went through and paid
 * nothing. The register goes by the payment arriving (its watch for the order), never by the transaction.
 */
export type SubmitRefusal =
  /** Not this order's signature, or not the customer's (another register's QR, an older order, a changed amount). */
  | 'mismatch'
  /** The signature's ten minutes are up, or nearly. */
  | 'expired'
  /** Its number is used: it was paid, or another payment of this account went first. */
  | 'used'
  /** The account is a contract, or its delegation changed since it signed. */
  | 'account'
  /** The code at Calibur's address is not the pinned code. */
  | 'delegate-code'
  /** The chain would turn it back (the balance, the token, …). */
  | 'refused'
  | 'offline';

export type Prepared = {
  tx: TxRequest & { authorizationList?: SignedAuthorization[] };
  batch: SignedBatch;
  digest: Hex;
  /**
   * Until when it may be signed and sent, by the phone's monotonic clock: SEND_MARGIN_S before the customer's signature
   * runs out, counted from the block it was checked against. The person at the register may be asked in between (audit
   * A4 C363).
   */
  sendBy: { boot: string; ms: number };
};

/** A signature with less than this left on the chain's clock is not sent: it could expire on its way. */
export const SEND_MARGIN_S = 30;

/**
 * How much earlier than "this order's QR first shown + ten minutes" an answer's deadline may be (audit A3B-M1). The
 * customer's wallet writes its endpoint's newest block time + ten minutes, after it read this order's QR; that block
 * can be older than the one the register read when it showed the QR by a block or two (12 s each) and by how far the
 * customer's endpoint lags the register's. 60 s (five blocks) covers that and takes no honest answer: scanning,
 * reading and swiping take longer than that anyway. An answer signed more than a minute before the QR was shown was
 * made for something else (an earlier order of the same amount, photographed or kept).
 */
export const SHOWN_SLACK_S = 60;

/**
 * `opts.shownAt`: the chain's time (its newest block) when this order's 「手数料はお店」 QR was first shown. The
 * register always gives it (src/wallet/sponsoredSend.ts); without it, the answer is held to the chain's clock only.
 */
export async function prepareSponsored(
  client: ChainClient,
  shop: Address,
  order: Order,
  answer: SponsoredAnswer,
  opts: { shownAt?: bigint } = {},
): Promise<{ ok: true; prepared: Prepared } | { ok: false; reason: SubmitRefusal }> {
  // One chain throughout, and one of sponsoredChains(): the register's own (mainnet; Sepolia too in a development build).
  if (!isSponsoredChain(order.chainId) || client.chain?.id !== order.chainId || answer.chainId !== order.chainId) return { ok: false, reason: 'mismatch' };
  if (!isAddressEqual(order.shop, shop)) return { ok: false, reason: 'mismatch' };
  const from = answer.from;

  let batch: SignedBatch;
  try {
    // Rebuilt from the register's own order, with what the customer removed first, in the one order the wallet signs it.
    batch = paymentBatch({ account: from, order, seq: answer.nonce, deadline: answer.deadline, cleanup: answer.cleanup });
  } catch (e) {
    if (e instanceof BatchRefused) return { ok: false, reason: 'mismatch' };
    throw e;
  }

  try {
    const [block, code, delegateCode, txCount, txCountLatest] = await Promise.all([
      client.getBlock({ blockTag: 'latest' }).then((b) => ({ timestamp: b.timestamp, read: monotonicNow() })),
      client.getCode({ address: from }),
      client.getCode({ address: CALIBUR.address }),
      client.getTransactionCount({ address: from, blockTag: 'pending' }),
      client.getTransactionCount({ address: from, blockTag: 'latest' }),
    ]);
    if (!isPinnedCode(delegateCode)) return { ok: false, reason: 'delegate-code' };
    const now = block.timestamp;
    if (answer.deadline < now + BigInt(SEND_MARGIN_S)) return { ok: false, reason: 'expired' };
    // A deadline the customer's wallet would never write is not one of its signatures.
    if (answer.deadline > now + BigInt(DEADLINE_S) + 120n) return { ok: false, reason: 'mismatch' };
    // Nor one written before this order's QR was up: a signature for another order of the same amount (A3B-M1).
    if (opts.shownAt !== undefined && answer.deadline < opts.shownAt + BigInt(DEADLINE_S - SHOWN_SLACK_S)) return { ok: false, reason: 'mismatch' };

    const delegation = delegationOf(code);
    if (delegation.kind === 'contract') return { ok: false, reason: 'account' };
    // A transaction of the customer's own still waiting: the checks below would be of a state the chain may never
    // reach (a delegation for the pending number skipped, the call made to an account without code: the shop pays
    // the fee for nothing), or one the customer can change first (audit A3B-L7).
    if (txCount !== txCountLatest) return { ok: false, reason: 'refused' };
    let authorizationList: SignedAuthorization[] | undefined;
    if (delegation.kind !== 'calibur') {
      // Not on Calibur v1.0.0 yet: the customer's delegation must come with it, for its very number.
      const a = answer.authorization;
      if (!a) return { ok: false, reason: 'account' };
      // A high s recovers the same signer, but the chain skips it: checked here too, not only in the QR's reading.
      if (!validAuthorizationSignature(a.r, a.s, a.yParity)) return { ok: false, reason: 'mismatch' };
      const authorization: SignedAuthorization = { address: CALIBUR.address, chainId: order.chainId, nonce: a.nonce, r: a.r, s: a.s, yParity: a.yParity };
      const signer = await recoverAuthorizationAddress({ authorization }).catch(() => null);
      if (!signer || !isAddressEqual(signer, from)) return { ok: false, reason: 'mismatch' };
      // Another number and the chain would skip it, and the call would reach an account without Calibur: nothing paid.
      if (a.nonce !== txCount) return { ok: false, reason: 'account' };
      authorizationList = [authorization];
    }

    const override = delegation.kind === 'calibur' ? undefined : [{ address: from, code: CALIBUR_DESIGNATION }];
    const read = <T>(functionName: 'getSeq' | 'eip712Domain', args: readonly unknown[] = []) =>
      client.readContract({ address: from, abi: caliburAbi, functionName, args, stateOverride: override } as Parameters<typeof client.readContract>[0]) as Promise<T>;
    const [seq, d] = await Promise.all([read<bigint>('getSeq', [0n]), read<readonly [Hex, string, string, bigint, Address, Hex, readonly bigint[]]>('eip712Domain')]);
    let domain: CaliburDomain;
    try {
      domain = checkDomain({ name: d[1], version: d[2], chainId: Number(d[3]), verifyingContract: d[4], salt: d[5] }, from, order.chainId);
    } catch {
      return { ok: false, reason: 'account' };
    }
    const signer = await recoverTypedDataAddress({ ...batchTypedData(domain, batch), signature: answer.signature }).catch(() => null);
    if (!signer || !isAddressEqual(signer, from)) return { ok: false, reason: 'mismatch' };
    if (seq !== answer.nonce) return { ok: false, reason: 'used' };

    // Estimated at 'pending' too, as the number above was read (A3B-L7).
    const tx: Prepared['tx'] = { from: shop, to: from, value: 0n, data: executeData(batch, answer.signature), estimateAt: 'pending', ...(authorizationList ? { authorizationList } : null) };
    try {
      // What the chain would do with it now, sent from the register (Calibur turns any other sender back): at
      // 'pending', the state the delegation's number was read at (A3B-L7).
      await client.call({ account: shop, to: tx.to, data: tx.data, blockTag: 'pending', ...(authorizationList ? { authorizationList } : null) });
      // With a delegation, the call above "succeeds" as well when the RPC drops the authorization without a word
      // (one of Ethereum's public RPCs did on 2026-12-14) or when the chain would skip it: the call then reaches an
      // account with no code. Calibur's sequence number, read the same way, must come back as Calibur's answer.
      if (authorizationList) {
        const probe = await client.call({ account: shop, to: from, data: encodeFunctionData({ abi: caliburAbi, functionName: 'getSeq', args: [0n] }), blockTag: 'pending', authorizationList });
        if (!probe.data || probe.data.length !== 66 || BigInt(probe.data) !== answer.nonce) return { ok: false, reason: 'refused' };
      }
    } catch (e) {
      // Only the chain's own no is "it would not go through": no answer, or "too many requests", says nothing of the
      // customer's money (audit A4 C275).
      return { ok: false, reason: refused(e) ? 'refused' : 'offline' };
    }
    const left = Number(answer.deadline - now) - SEND_MARGIN_S;
    return { ok: true, prepared: { tx, batch, digest: batchDigest(domain, batch), sendBy: { boot: block.read.boot, ms: block.read.ms + left * 1000 } } };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

/**
 * What names a customer's signature whatever its bytes (an s flipped to its twin is the same signature to Calibur):
 * the chain, the account, Calibur's number and the deadline. A new signature by the wallet has a new deadline.
 */
export const answerKey = (a: SponsoredAnswer) => `${a.chainId}:${a.from.toLowerCase()}:${a.nonce}:${a.deadline}`;

/**
 * The customers' answers a register has read, each with the order it was read for (audit A3B-M1). One read for one
 * order is not taken for another: not after it was refused, after 送らない, after a send that failed, or after the
 * order was given up. Kept in memory for half an hour (a signature lives ten minutes); after the app is started
 * again, the check of its deadline against the order's QR (SHOWN_SLACK_S) is what is left.
 */
export class AnswerBook {
  private readonly seen = new Map<string, { order: string; at: number }>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly keepMs = 30 * 60_000,
    private readonly max = 500,
  ) {}

  /** Whether `answer` may be taken for `order` (read for no other order before); it is marked read for `order`. */
  claim(answer: SponsoredAnswer, order: string): boolean {
    const now = this.now();
    for (const [k, v] of this.seen) if (now - v.at > this.keepMs) this.seen.delete(k);
    const key = answerKey(answer);
    const had = this.seen.get(key);
    if (had) return had.order === order;
    // Full: the oldest goes (a Map keeps the order its keys were put in).
    const oldest = this.seen.keys().next();
    if (this.seen.size >= this.max && !oldest.done) this.seen.delete(oldest.value);
    this.seen.set(key, { order, at: now });
    return true;
  }

  clear(): void {
    this.seen.clear();
  }
}

/**
 * The chain's time when the QR went up, from a block of time `blockTime` read later: less the whole seconds the
 * phone's monotonic clock counted since `up` (a different count, after a restart, takes nothing off). Never less
 * than ten minutes before the block: a register left showing one QR for longer takes answers no older than that.
 */
export function whenShown(up: { boot: string; ms: number }, blockTime: bigint, now: { boot: string; ms: number }): bigint {
  const gone = now.boot === up.boot && now.ms > up.ms ? BigInt(Math.floor((now.ms - up.ms) / 1000)) : 0n;
  return blockTime - (gone < 600n ? gone : 600n);
}

/**
 * Whether a receipt's logs carry this order's money: the order's token's own Transfer of exactly the amount to the
 * shop (D159, audit A3B-L7). A transaction of the register's that went through without one paid nothing: the
 * customer's delegation was skipped, or its code did something else. Who it came from is not looked at: money of the
 * amount that reached the shop from the token is what the order wanted.
 */
export function paysOrder(logs: readonly Log[], order: Order): boolean {
  try {
    const transfers = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: logs as Log[], strict: true });
    return transfers.some((l) => isAddressEqual(l.address, order.token) && isAddressEqual(l.args.to, order.shop) && l.args.value === order.amount);
  } catch {
    return false;
  }
}
