import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Address, Hex } from 'viem';

import { isCancel } from '@/core/activity/activity';
import { quoteOld, stillEnough, TokenGasTooHigh, withinShown, type QuotedAt } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { noReceipt, refused } from '@/core/chain/sendErrors';
import { monotonicNow } from '@/core/guard/clock';
import { addSend, keptName, setStatus } from '@/core/history/history';
import { couponNeedsAuth } from '@/core/shop/couponBudget';
import { couponFeeHigh } from '@/core/shop/couponFee';
import { isCaliburAccount, isSponsoredChain } from '@/core/sponsored/calibur';
import type { FeeCap } from '@/core/sponsored/feeCap';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { buildTransfer } from '@/core/tokens/transfer';
import { msg, t } from '@/i18n';

import { useAuthorize } from './AuthProvider';
import { mustAuthorize, type ConfirmProof } from './humanCheck';
import { getClient, getHistoryStore } from './chainState';
import { guardedQuote } from './feeQuote';
import { broadcastAgain, checkAll, getActivityStore, sendNow } from './txActivity';
import { opinions } from './opinions';
import { waitAndSettle } from './outcome';
import { pricesNow, useFiatFee } from './prices';
import { sentAt } from './spending';
import { trustedNow } from './unlockClock';
import { useFeeAgain } from './useFeeAgain';
import { useWallet } from './WalletProvider';

/**
 * お店のレジ: handing a coupon to the customer who paid. It is an
 * ordinary send of one of the wallet's tokens, made after the swipe on the
 * register, and kept in the same history as any send. Whether Face ID or
 * the PIN is asked for is the coupon's own count (couponNeedsAuth: the
 * shop's coupons a day, and one per payer an hour at a register facing
 * customers), not the token's 送金認証の設定 (audit R2-L16, R2-L17). A network fee that is high asks too, and is said
 * in the question (couponFeeHigh, audit A4-L75); the fee is worked out before the swipe, for the card to show, and
 * again about once a minute while the card waits (audit A4-J195).
 *
 * The transaction is signed once, for one transaction number, and kept
 * for the payment (`order`) outside the screen. It goes through the same
 * line as the account's other transactions (audit R2-L19, M10; txActivity
 * sendNow): its number comes from the one allocator, and before it goes
 * out it is written in the history (for the 24-hour count) and in the
 * activity list with its number, hash and bytes, so that a site's
 * transaction waits behind it. What the endpoints answer to the sending
 * is not trusted either way ("nonce too low" can mean it went out through
 * another endpoint): unless every one turned it away, the coupon is
 * watched for by its hash. Trying again sends the same bytes, so a coupon
 * can never go out twice; only when its number was taken by another
 * transaction, and it is in no block, is it signed anew: when the line has
 * given it up after its own looks and enough RPCs say so plainly. A call
 * that failed says nothing (audit A2-L63). Signing it anew always asks for
 * Face ID or the PIN, inside the coupons a day too, and until it is signed
 * (an ask turned down leaves the payment asking): what is left of A2-L63,
 * RPCs that agree on a wrong answer, then gives no second coupon on the
 * swipe alone (decision D145).
 */
export type CouponPhase =
  | { kind: 'idle' }
  /** Working out the fee, asking for Face ID or the PIN, signing. */
  | { kind: 'preparing' }
  | { kind: 'sending' }
  /** Sent; waiting for its block. */
  | { kind: 'waiting'; hash: Hex }
  | { kind: 'done'; hash: Hex }
  /** Out, but not in a block after two minutes. */
  | { kind: 'slow'; hash: Hex }
  /** In a block, and turned back there (said by a public endpoint too). */
  | { kind: 'reverted'; hash: Hex }
  /** One endpoint says turned back and no other could say: not to be sent again (audit H3). */
  | { kind: 'unsure'; hash: Hex }
  /**
   * It did not go out. `fee`: the chain's own no, not enough of the coupon or of the coin for the fee (when working out
   * the fee, or from every endpoint it was sent to). `gas`: the coupon's token needs more gas than a transfer may
   * (audit A4-M10). `send`: anything else, a connection that failed among it, which says nothing about the coupons that
   * are left (audit A4-I48); trying again helps.
   */
  | { kind: 'failed'; reason: 'fee' | 'gas' | 'send' };

/** A coupon signed and written down: its record in the activity list, its bytes, and whom it goes to. */
type Signed = { id: string; raw: Hex; hash: Hex; nonce: number; to: Address };

/** The coupon signed for each payment, by network, account and payment, while the app runs: one coupon per payment. */
const kept = new Map<string, Signed>();

/**
 * The payments whose coupon is being made and sent right now, each until the endpoints have answered. Not the screen's
 * own mark: after the app's lock another screen shows the same payment, and its swipe waits for this one (audit A4 J19).
 */
const going = new Map<string, Promise<void>>();

/**
 * The payments whose first coupon lost its number to another transaction: the next one signed for them is a second
 * coupon, and asks for Face ID or the PIN whatever the coupons a day say (decision D145). Kept until it is signed, so
 * that a swipe after an ask was turned down asks again. With whom the first was for: the next one goes there too.
 */
const again = new Map<string, Address>();

/**
 * How each payment's coupon stands, whichever screen sent it (audit A4 C364): one that comes up after the app's lock
 * shows it, and is told when it changes. Nothing is sent or asked by looking.
 */
const phases = new Map<string, CouponPhase>();
const IDLE: CouponPhase = { kind: 'idle' };
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** A signed coupon's record in the line (txActivity), while the list still has it. */
const recordOf = (id: string) => getActivityStore().get().find((x) => x.id === id);

/**
 * Where a signed coupon is (audit A2-L63). `mined` (with the hash that is in) when its record in the line is in a
 * block (done or failed: perhaps by a faster one of it, made in 「進行中」), or an RPC has the receipt of the coupon or
 * of a faster one of it (never of a cancel: that is no coupon). `taken` only when the line itself has given it up
 * after its looks (送れず, or a cancel took its place) and enough RPCs (two, or a network's only one) say plainly that
 * they have a receipt of none of them and have counted past its number (the count and the receipts from the same one,
 * so that a block it has is seen in both): another transaction took the number, and this one can never go in. A call
 * that failed says nothing: one look that went wrong never signs a second coupon. Else `out`, maybe still on its way.
 */
async function whereIs(network: Network, from: Address, signed: Signed): Promise<{ at: 'mined'; hash: Hex } | { at: 'taken' } | { at: 'out' }> {
  const record = recordOf(signed.id);
  if (record?.state === 'done' || record?.state === 'failed') return { at: 'mined', hash: record.mined ?? signed.hash };
  // The coupon and any faster one of it, newest first (the likeliest to be in).
  const own = [signed.hash, ...(record ? record.hashes.filter((h) => h !== signed.hash && !isCancel(record, h)) : [])].reverse();
  const clients = opinions(network);
  const asked = clients.length ? clients : [getClient(network.id)];
  const said = await Promise.all(
    asked.map(async (c) => {
      // Each: its hash when there is a receipt, null when the RPC says plainly there is none, undefined when it could not say.
      const looks = await Promise.all(own.map((hash) => c.getTransactionReceipt({ hash }).then(() => hash, (e: unknown) => (noReceipt(e) ? null : undefined))));
      const none = looks.every((x) => x === null);
      const used = none ? await c.getTransactionCount({ address: from, blockTag: 'latest' }).catch(() => null) : null;
      return { seen: looks.find((x) => !!x), plainly: none && used !== null && used > signed.nonce };
    }),
  );
  const seen = said.find((x) => x.seen)?.seen;
  if (seen) return { at: 'mined', hash: seen };
  const givenUp = record?.state === 'lost' || record?.state === 'cancelled';
  return givenUp && said.filter((x) => x.plainly).length >= Math.min(2, asked.length) ? { at: 'taken' } : { at: 'out' };
}

/** What the パスワード認証 for handing out a coupon says (also before a screen reader's double tap confirms the swipe). */
export const couponQuestion = (amount: bigint, token: Token) => t('クーポン {amount} {symbol} を配ります。', { amount: formatAmount(amount, token.decimals, 8), symbol: token.symbol });

/** What it says when the coupon is signed anew, its first one having lost its number to another transaction (D145). */
export const couponAgainQuestion = (amount: bigint, token: Token) =>
  t('前のクーポンは送れませんでした。クーポン {amount} {symbol} を、もう一度署名して配ります。', { amount: formatAmount(amount, token.decimals, 8), symbol: token.symbol });

/** The line added to either question when the network fee is over the shop's cap, or the app's number (audit A4-L75). */
const couponFeeLine = (fee: string) => t('ネットワーク手数料が、最大 {fee} かかります。', { fee });

/** The fee a coupon would go out with, worked out before the swipe (`at`); `high`: over what is paid without asking. */
type Shown = { key: string; fee: FeeQuote | null; high: boolean; at: QuotedAt };

/** Whether `maxFee` is over what goes out without asking. The price of ETH is read only for a cap set in 円 and so on. */
const feeIsHigh = async (maxFee: bigint, network: Network, cap: FeeCap | undefined) =>
  couponFeeHigh(maxFee, network, cap, cap && cap.currency !== 'eth' ? await pricesNow() : { ethUsd: null, eurUsd: null, jpyUsd: null });

/**
 * `estimate`: a coupon can be handed out here, so its fee is worked out at once (`fee`, null until then; `feeError`:
 * it could not be, `estimateAgain` tries anew). `question`: what a screen reader's double tap is asked with, the fee
 * in it when that is high. `feeCap`: the shop's own for 「手数料はお店」. Given back as `to`: whom the coupon goes to, the
 * signed one's recipient before the one asked for; `signed`: it cannot be changed any more.
 */
export function useCouponSend(p: { network: Network; account: { id: string; address: Address } | undefined; token: Token; to: Address | null; payer: Address | null; amount: bigint; perDay: number; held: boolean; order: string; feeCap?: FeeCap; estimate?: boolean }) {
  const wallet = useWallet();
  const authorize = useAuthorize();
  const busy = useRef(false);
  const { network, account, token, payer, amount, perDay, held, order, estimate } = p;
  const slot = `${network.id}:${account?.address.toLowerCase()}:${order}`;
  const phase = useSyncExternalStore(subscribe, () => phases.get(slot) ?? IDLE);
  const signedTo = useSyncExternalStore(subscribe, () => kept.get(slot)?.to ?? again.get(slot) ?? null);
  const to = signedTo ?? p.to;
  const capCurrency = p.feeCap?.currency;
  const capValue = p.feeCap?.value;
  // By value: the shop is read afresh on each render.
  const feeCap = useMemo(() => (capCurrency && capValue ? { currency: capCurrency, value: capValue } : undefined), [capCurrency, capValue]);
  const fiat = useFiatFee(network);
  const feeText = useCallback((maxFee: bigint) => fiat(maxFee) ?? `${formatAmount(maxFee, 18, 6)} ${nativeToken(network.id).symbol}`, [fiat, network]);
  const key = estimate && account && to ? `${network.id}:${account.address}:${token.id}:${to}:${amount}:${capCurrency}:${capValue}` : null;
  const [shown, setShown] = useState<Shown | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!key || !account || !to) return;
    let live = true;
    void guardedQuote(network, buildTransfer(token, account.address, to, amount))
      .then(
        async (fee): Promise<Shown> => ({ key, fee, high: await feeIsHigh(fee.maxFee, network, feeCap), at: monotonicNow() }),
        (e: unknown): Shown | 'none' => (refused(e) || e instanceof TokenGasTooHigh ? { key, fee: null, high: false, at: monotonicNow() } : 'none'),
      )
      .catch((): 'none' => 'none')
      .then((s) => {
        if (!live) return;
        // One on the card stays while a coupon is on its way, and when nothing answered this time (audit A4-J195).
        const here = (was: Shown | null) => was?.key === key && !!was.fee;
        if (s === 'none') setShown((was) => (here(was) ? was : { key, fee: null, high: false, at: monotonicNow() }));
        else setShown((was) => (here(was) && busy.current ? was : s));
      });
    return () => {
      live = false;
    };
    // `key` stands for the coupon, the network, the two addresses and the cap; `asks` for being asked anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, asks]);
  const mine = shown && shown.key === key ? shown : null;
  // Left open, the card keeps up with the price (audit A4-J195).
  useFeeAgain(
    !!mine?.fee && (phase.kind === 'idle' || phase.kind === 'failed'),
    () => mine?.at,
    () => {
      if (busy.current) return false;
      setAsks((n) => n + 1);
      return true;
    },
  );

  const send = useCallback(async (proof?: ConfirmProof): Promise<void> => {
    if (busy.current || !account || !to) return;
    busy.current = true;
    const setPhase = (next: CouponPhase) => {
      phases.set(slot, next);
      changed();
    };
    let letGo = () => {};
    try {
      while (going.has(slot)) {
        setPhase({ kind: 'sending' });
        await going.get(slot);
      }
      const own = new Promise<void>((done) => {
        letGo = () => {
          // Only its own: another screen may have taken the payment up since.
          if (going.get(slot) === own) going.delete(slot);
          done();
        };
      });
      going.set(slot, own);
      let signed = kept.get(slot);
      /** The coupon's own hash or a faster one of it that an RPC has in a block, when it was signed before. */
      let seen: Hex | undefined;
      if (signed) {
        // Signed before: in a block already, sent again as it is, or (its number taken by another) signed anew.
        setPhase({ kind: 'sending' });
        const where = await whereIs(network, account.address, signed);
        if (where.at === 'taken') {
          const gone = signed.hash;
          getHistoryStore().update((l) => setStatus(l, gone, 'replaced'));
          kept.delete(slot);
          again.set(slot, signed.to);
          signed = undefined;
        } else if (where.at === 'out') await broadcastAgain(signed.id, signed.raw, signed.hash, network.id).catch(() => undefined);
        else seen = where.hash;
      }
      if (!signed) {
        setPhase({ kind: 'preparing' });
        // A second one goes where the first was to go, whatever was read since on another screen (audit A4 C364).
        const dest = again.get(slot) ?? to;
        const tx = buildTransfer(token, account.address, dest, amount);
        let fee: FeeQuote;
        let at: QuotedAt;
        const noFee = (e: unknown) => setPhase({ kind: 'failed', reason: e instanceof TokenGasTooHigh ? 'gas' : refused(e) ? 'fee' : 'send' });
        try {
          // Fails here when the wallet does not hold enough coupons, or enough of the network's coin for the fee; and
          // when nothing answers, which is not that (audit A4-I48).
          fee = await guardedQuote(network, tx);
          at = monotonicNow();
        } catch (e) {
          return noFee(e);
        }
        // A second coupon for the payment always asks, even after a screen reader's swipe that asked already (D145).
        const anew = again.has(slot);
        // Over what the shop pays without asking (audit A4-L75): asked, with the fee. Not twice, when a screen reader's
        // swipe was asked with this fee already.
        let high = await feeIsHigh(fee.maxFee, network, feeCap);
        const saidFee = proof?.via === 'assist' && !!mine?.fee && mine.high && withinShown(fee, mine.fee);
        if (key) setShown({ key, fee, high, at });
        const now = trustedNow();
        // The history found changed outside the app in the last 24 hours: every handout asks too (D134, audit A2-L43).
        const ask =
          anew ||
          (now !== null && getHistoryStore().changedWithin?.(now) === true) ||
          couponNeedsAuth({ perDay, held, history: getHistoryStore().get(), tokenId: token.id, to: dest, payer, amount, now });
        const question = anew ? couponAgainQuestion(amount, token) : couponQuestion(amount, token);
        if ((anew || (high && !saidFee) || mustAuthorize(ask, proof)) && !(await authorize(high ? `${question}\n${couponFeeLine(feeText(fee.maxFee))}` : question, undefined, { high: ask || high }))) return setPhase({ kind: 'idle' });
        // The question left open for more than a minute (audit A4-J195): the same fee goes while it is still enough. Else
        // the one of now, asked about by itself when it is high and more than what was said yes to.
        while (quoteOld(at)) {
          const was = fee;
          const saidHigh = high;
          let next: FeeQuote;
          try {
            next = await guardedQuote(network, tx);
          } catch (e) {
            return noFee(e);
          }
          at = monotonicNow();
          if (stillEnough(was, next, 1)) break;
          fee = next;
          high = await feeIsHigh(fee.maxFee, network, feeCap);
          if (key) setShown({ key, fee, high, at });
          if (!high || (saidHigh && withinShown(fee, was))) break;
          if (!(await authorize(`${question}\n${couponFeeLine(feeText(fee.maxFee))}`, undefined, { high: true }))) return setPhase({ kind: 'idle' });
        }
        setPhase({ kind: 'sending' });
        let out;
        try {
          // Its number from the account's line; signed, written down (the history, and the line), then sent.
          out = await sendNow({
            signer: wallet,
            accountId: account.id,
            from: account.address,
            networkId: network.id,
            tx,
            fee,
            fn: msg('クーポン'),
            site: null,
            kind: 'coupon',
            // Marked as not from the send screens: the customer picks where the coupon goes, so its recipient is not
            // made someone the owner sent to (D126).
            record: (hash, made) => {
              getHistoryStore().update((l) =>
                l.some((x) => x.hash === hash) ? l : addSend(l, { hash, network: network.id, tokenId: token.id, from: account.address, to: dest, amount: amount.toString(), ...sentAt(), status: 'pending', ...keptName(token), fromSite: true, ...(payer && payer.toLowerCase() !== dest.toLowerCase() ? { payer } : null) }),
              );
              // Kept before it goes, not once every endpoint has answered: a swipe after the lock sends this one (J19).
              kept.set(slot, { ...made, hash, to: dest });
              changed();
            },
          });
        } catch {
          // Nothing was signed or written: nothing went out.
          kept.delete(slot);
          return setPhase({ kind: 'failed', reason: 'send' });
        }
        // Turned away by every endpoint: in no pool, and not kept. Its number is free again. Not always for what the
        // account holds: a fee under the block's base fee is turned away too.
        if (out.outcome === 'refused') {
          kept.delete(slot);
          return setPhase({ kind: 'failed', reason: out.errors.length > 0 && out.errors.every(refused) ? 'fee' : 'send' });
        }
        signed = { id: out.id, raw: out.raw, hash: out.hash, nonce: out.nonce, to: dest };
        again.delete(slot);
      }
      // It is out: from here on another screen can only send this same one.
      letGo();
      const { id, hash } = signed;
      // Made faster in 「進行中」, the coupon is in a block by the faster one: that one is waited for, and its outcome is
      // written in the history's row, which goes by the first hash. Not a cancelled one's: what is in a block then is
      // the cancel, not the coupon (audit A2-L63; the line knows every cancel of it).
      const rec = recordOf(id);
      const settleOn = (rec?.state === 'done' || rec?.state === 'failed') && rec.mined ? rec.mined : (seen ?? hash);
      setPhase({ kind: 'waiting', hash: settleOn });
      const outcome = await waitAndSettle(network, settleOn).catch(() => 'pending' as const);
      if (outcome !== 'pending') {
        try {
          getHistoryStore().update((l) => setStatus(l, hash, outcome));
        } catch {
          // Not written (the phone is full): what came of the coupon is said all the same (audit A4 C302).
        }
        // The line is told now, not at its next look: the next coupon, or a site's transaction, need not wait for it.
        void checkAll().catch(() => undefined);
      }
      setPhase({ kind: outcome === 'confirmed' ? 'done' : outcome === 'failed' ? 'reverted' : outcome === 'unsure' ? 'unsure' : 'slow', hash: settleOn });
    } catch {
      // Not foreseen (the phone is full while the first coupon is struck off): how it stands outlives the screen, so it
      // must not stay at 「配っています」, with no way on. One signed before is looked at again; none is signed anew for it.
      const was = kept.get(slot);
      setPhase(was ? { kind: 'slow', hash: was.hash } : { kind: 'failed', reason: 'send' });
    } finally {
      letGo();
      busy.current = false;
    }
  }, [account, amount, authorize, feeCap, feeText, held, key, mine, network, payer, perDay, slot, to, token, wallet]);

  const question = couponQuestion(amount, token);
  return {
    phase,
    to,
    signed: signedTo !== null,
    send,
    fee: mine?.fee ?? null,
    feeError: !!mine && !mine.fee,
    estimateAgain: () => {
      setShown(null);
      setAsks((n) => n + 1);
    },
    question: mine?.fee && mine.high ? `${question}\n${couponFeeLine(feeText(mine.fee.maxFee))}` : question,
  };
}

/**
 * Whether the account that paid is one a coupon can be sent to as it is (audit R2-L18): `code` when an RPC says it
 * has code (a contract: an exchange's or an app's go-between, a pool, a router, or an account delegated by
 * EIP-7702), where a coupon may never reach the customer or be taken by anyone; `unknown` when no RPC could say.
 * Then the register asks for the customer's own address instead. `on` false: nothing is asked.
 */
export function usePayerKind(network: Network, payer: Address | null, on: boolean): 'checking' | 'plain' | 'code' | 'unknown' {
  const key = on && payer ? `${network.id}:${payer}` : null;
  const [seen, setSeen] = useState<{ key: string; kind: 'plain' | 'code' | 'unknown' } | null>(null);
  useEffect(() => {
    if (!key || !payer) return;
    let live = true;
    void Promise.all(
      opinions(network).map((c) =>
        c.getCode({ address: payer }).then(
          // A customer of 「手数料はお店」 is delegated to Calibur v1.0.0 on Ethereum (docs/EIP7702.md §8): still the
          // customer's own key, as a plain account is.
          (code) => !!code && code !== '0x' && !(isSponsoredChain(network.chain.id) && isCaliburAccount(code)),
          () => null,
        ),
      ),
    ).then((said) => {
      if (live) setSeen({ key, kind: said.some((x) => x === true) ? 'code' : said.some((x) => x === false) ? 'plain' : 'unknown' });
    });
    return () => {
      live = false;
    };
    // `key` stands for the network and the payer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return seen && seen.key === key ? seen.kind : 'checking';
}
