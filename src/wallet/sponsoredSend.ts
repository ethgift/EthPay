import { useCallback, useEffect, useState } from 'react';
import { keccak256, toHex, zeroAddress, type Address, type Hex } from 'viem';

import type { FeeQuote } from '@/core/chain/fees';
import type { ChainClient } from '@/core/chain/client';
import type { Network } from '@/core/chain/networks';
import { capQuestion, capState, FIRST_PAYMENT_GAS, FIRST_PAYMENT_GAS_NEXT, lostQuestion, type CapState, type FeeCap } from '@/core/sponsored/feeCap';
import type { Order } from '@/core/sponsored/payment';
import type { SponsoredAnswer } from '@/core/sponsored/qr';
import { AnswerBook, answerKey, paysOrder, prepareSponsored, whenShown, type SubmitRefusal } from '@/core/sponsored/submit';
import { monotonicNow } from '@/core/guard/clock';
import { msg } from '@/i18n';

import { getActivityStore } from './activityStore';
import { getClient } from './chainState';
import type { Receipt } from './landed';
import { lostToday, recordLost } from './lostFees';
import { askCame, askPaid } from './outcome';
import { pricesNow } from './prices';
import { comingBefore, gaveUp, hashesOf, inTime, mayBeIn, payKey, registerOrder, useRegisterOrder, type RegisterOrder, type SentForOrder } from './registerOrder';
import { useScanned } from './shopChain';
import { stillOpen, useShopTx } from './shopTx';

/**
 * お店のレジの「手数料はお店」 (docs/EIP7702.md §8), the register's side: it reads the customer's answer, makes sure of it
 * against the chain and its own order (submit.ts), and sends it as its own transaction, paying the fee. Over the shop's
 * cap, the person at the register is asked first (Face ID or the PIN); 送らない is the end of it, and the customer pays
 * with the ordinary QR. Whether the customer has paid is told by the money arriving (the screen's watch for the order),
 * never by this transaction. One in its block without the order's Transfer is told at once as money that did not come
 * (D159), unless another RPC says that it is in no block yet (audit A4-L139): then it is waited for. Its fee, like that
 * of one turned back, counts toward the day's cap on such fees (lostFees.ts).
 */
export type SponsoredSendPhase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'refused'; reason: SubmitRefusal }
  | { kind: 'sending' }
  /** Sent and in a block with the order's Transfer: the screen waits for the money to be seen arriving. */
  | { kind: 'sent'; hash: Hex }
  /** In a block and gone through, but without the order's Transfer: no money came (D159). The fee was paid all the same. */
  | { kind: 'no-money'; hash: Hex }
  | { kind: 'slow'; hash: Hex }
  /** Signed, and no RPC said that it took it: it may be out, and is never said not to be (audit A4 C286). */
  | { kind: 'unknown'; hash: Hex }
  /**
   * What was sent for this order before may still arrive (audit A4 C275): whatever came of the last answer, nobody is
   * to pay again now. `payer`: it was sent for an order before this one, for the customer whose answer was read now
   * (audit A4 J23); it holds back nobody else.
   */
  | { kind: 'earlier'; payer?: Address }
  /** `turn`: kept, and goes in after the register account's earlier transaction (shopTx, D161): not a failure. */
  | { kind: 'failed'; reason: 'fee' | 'send' | 'reverted' | 'cancelled'; turn?: true };

export const SUBMIT_REFUSAL_TEXT: Record<SubmitRefusal, string> = {
  mismatch: msg('この会計の署名ではありません。お客さまに、このレジのQRコードを読み取り直してもらってください。'),
  expired: msg('署名の期限が切れています。お客さまに、もう一度読み取ってもらってください。'),
  used: msg('この署名は、もう使われています。'),
  account: msg('お客さまのアカウントが、署名の後で変わりました。ふつうのQRコードで払ってもらってください。'),
  'delegate-code': msg('いまは、手数料をお店が払う支払いができません。ふつうのQRコードで払ってもらってください。'),
  refused: msg('このままでは通りません（お客さまの残高など）。ふつうのQRコードで払ってもらってください。'),
  offline: msg('ネットワークにつながりませんでした。もう一度読み取ってください。'),
};

/**
 * The gas a first payment takes on the chain as it is now (audit A4, C300). Glamsterdam charges about 183,600 for
 * making an account: whether it is on is seen by what 1 wei to an address nobody has used is estimated at (21,000
 * before it, about 207,000 after). No estimate: the number before it.
 */
async function firstPaymentGas(client: ChainClient): Promise<bigint> {
  try {
    const fresh = keccak256(toHex(Date.now())).slice(0, 42) as Address;
    return (await client.estimateGas({ account: zeroAddress, to: fresh, value: 1n })) > 100_000n ? FIRST_PAYMENT_GAS_NEXT : FIRST_PAYMENT_GAS;
  } catch {
    return FIRST_PAYMENT_GAS;
  }
}

/**
 * Whether a first payment (with its delegation) would already cost more than the cap at the chain's price now: the
 * register says so next to its QR, before any customer has answered (EIP7702.md §8, 見積もる時). `unknown` when the fee
 * or the price of ETH could not be read, which is not "over" (audit A4-I50). Null until known.
 */
export function useOverCapNow(network: Network | null, cap: FeeCap | undefined): CapState | null {
  const [over, setOver] = useState<{ key: string; over: CapState } | null>(null);
  // By value: the shop and its parts are read afresh on each render.
  const key = network && cap ? `${network.id}:${cap.currency}:${cap.value}` : null;
  const currency = cap?.currency;
  const value = cap?.value;
  useEffect(() => {
    if (!key || !network || !currency || !value) return;
    const c: FeeCap = { currency, value };
    let on = true;
    const client = getClient(network.id);
    void Promise.all([client.estimateFeesPerGas(), pricesNow(), firstPaymentGas(client)]).then(
      ([fees, prices, gas]) => on && setOver({ key, over: capState(gas * (fees.maxFeePerGas ?? 0n), c, prices) }),
      () => on && setOver({ key, over: 'unknown' }),
    );
    return () => {
      on = false;
    };
    // `key` stands for the network and the cap.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return over && over.key === key ? over.over : null;
}

/** Every answer this register has read, with the order it was read for (audit A3B-M1): one answer, one order. */
export const answersRead = new AnswerBook();

/** How often the chain's time is asked again while it could not be read for the QR on screen. */
const SHOWN_RETRY_MS = 5_000;
/** How often everyone is asked again of money that a receipt shows and the watch does not find (audit A4-J128). */
const PAID_AGAIN_MS = 30_000;

/** Where a transaction stands in the list of transactions, which also knows of what was signed for its number later. */
const recordOf = (id: string) => getActivityStore().get().find((r) => r.id === id);

/** Whether what this customer paid by for an order before may still arrive: they are not to pay this one now (audit A4 J23). */
const paidBefore = (order: RegisterOrder, payer: Address) => comingBefore(order).some((b) => b.payer.toLowerCase() === payer.toLowerCase());

/**
 * What was sent for the order and nobody knows yet what came of: neither settled, nor turned back, cancelled or refused by
 * every RPC as the list has it (mayBeIn; audit A4-J127, A4-J164).
 */
const openFor = (order: RegisterOrder): SentForOrder[] =>
  order.sent.filter((s) => {
    const r = recordOf(s.record);
    // In a block and gone through: its money is there, or about to be seen.
    return !s.over && !s.paid && (!r || r.state === 'done' || mayBeIn(r));
  });
/** Whether the list ended it while it may still come. */
const givenUp = (s: SentForOrder) => {
  const r = recordOf(s.record);
  return !!r && gaveUp(r);
};

/** Whether its money may still arrive by the time. */
function stillIn(order: RegisterOrder, s: SentForOrder): boolean {
  const now = monotonicNow();
  return now.boot === s.at.boot && inTime(order, now.ms - s.at.ms);
}

/** The newest transaction sent for the order whose money may still arrive, or null (audit A4 C275). */
const mayArrive = (order: RegisterOrder): SentForOrder | null => openFor(order).reverse().find((s) => !givenUp(s) && stillIn(order, s)) ?? null;

/** Whether what is told of the last answer is that something is waited for. */
const waited = (p: SponsoredSendPhase) => p.kind === 'slow' || p.kind === 'unknown' || p.kind === 'earlier' || p.kind === 'sent' || (p.kind === 'failed' && !!p.turn);

/**
 * What the screen says of the order's last answer now. Money that came is said whatever was read since (audit A4-J95,
 * J98). While something sent for the order is open, no failure is told, as each tells the customer to pay another way:
 * also once nothing can arrive any more, until everyone was asked what came of it (useSponsoredSend; audit A4-J91,
 * J95, J96). Then the wait is over.
 */
function phaseNow(order: RegisterOrder): SponsoredSendPhase {
  const p = order.send;
  if (working(p)) return p;
  const paid = order.sent.find((s) => s.paid);
  if (paid) return { kind: 'sent', hash: paid.hash };
  if (openFor(order).length) return p.kind === 'refused' || p.kind === 'no-money' || (p.kind === 'failed' && !p.turn) ? { kind: 'earlier' } : p;
  if (p.kind === 'earlier' && p.payer) return paidBefore(order, p.payer) ? p : { kind: 'idle' };
  if (!waited(p)) return p;
  const last = order.sent.at(-1);
  if (!last) return p.kind === 'earlier' ? { kind: 'idle' } : p;
  const state = recordOf(last.record)?.state;
  if (state === 'failed') return { kind: 'failed', reason: 'reverted' };
  if (state === 'lost' || state === 'cancelled') return { kind: 'failed', reason: 'send' };
  if (state === 'done') return { kind: 'no-money', hash: last.hash };
  return { kind: 'refused', reason: 'expired' };
}

/** Whether the watch has the order's money: found, or in a block already. */
const watched = (o: RegisterOrder) => !!(o.watch?.state?.found || o.watch?.state?.confirmations);
/** Whether the order's money is there, in a block already, or known to have come: nothing more is sent for it (audit A4 J24, A4-J98). */
const hasMoney = (o: RegisterOrder) => watched(o) || o.sent.some((s) => s.paid);

/**
 * The transaction of which everyone is asked now whether the money came with it: one that the list gave up, at once
 * (audit A4-J127, A4-J186); any other once its money can arrive no more by the time. So too one whose money a receipt showed,
 * while the watch, which wants two RPCs, does not have it: that receipt may have been made up, or its block replaced
 * (audit A4-J128).
 */
function toAsk(o: RegisterOrder): SentForOrder | null {
  if (watched(o)) return null;
  const paid = o.sent.find((s) => s.paid);
  if (paid) return stillIn(o, paid) ? null : paid;
  const open = openFor(o);
  return open.find(givenUp) ?? (mayArrive(o) ? null : (open[0] ?? null));
}

const working = (p: SponsoredSendPhase) => p.kind === 'checking' || p.kind === 'sending';

/** What came of those is known: written into the order `id`, while it is still the one, in place of what was known before. */
function settle(id: string, which: (s: SentForOrder) => boolean, how: 'paid' | 'over') {
  const o = registerOrder.get();
  if (o?.id === id) registerOrder.update(id, { sent: o.sent.map((s) => (which(s) ? { ...s, paid: undefined, over: undefined, [how]: true as const } : s)) });
}

/**
 * `shown`: this order's 「手数料はお店」 QR is on the screen now. The chain's time when it first was is kept for the
 * order (A3B-M1): an answer signed before it is not this order's. `ready`: the watch for the money has begun; before
 * that nothing is sent, as what arrived meanwhile would never be found (audit A4 J17).
 *
 * The order, with what was sent for it and what came of that, is kept outside the screen (registerOrder): a send goes
 * on being the same order's after the app's lock and after 「戻る」, and the answer the customer signed for it is taken.
 */
export function useSponsoredSend(network: Network | null, account: { id: string; address: Address } | null | undefined, order: Order | null, cap: FeeCap | undefined, shown = false, ready = true) {
  const tx = useShopTx(network, account);
  const mine = useRegisterOrder(order && network ? payKey(network.id, order.shop, order.token, order.amount) : null);
  const id = mine?.id ?? null;

  useEffect(() => {
    if (!shown || !id || !network) return;
    const mark = () => {
      const o = registerOrder.get();
      return o?.id === id ? o.shown : null;
    };
    if (!mark()) registerOrder.update(id, { shown: { at: null, up: monotonicNow() } });
    if (mark()?.at !== null) return;
    let on = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // While it cannot be read (no connection), asked again; a block read later is taken back by the time gone since
    // (whenShown), so that an answer signed meanwhile is not refused (review R-B-1, 2026-12-14).
    const look = () =>
      void getClient(network.id)
        .getBlock({ blockTag: 'latest' })
        .then(
          (b) => {
            const m = mark();
            if (m && m.at === null) registerOrder.update(id, { shown: { ...m, at: whenShown(m.up, b.timestamp, monotonicNow()) } });
          },
          () => {
            if (on && mark()?.at === null) timer = setTimeout(look, SHOWN_RETRY_MS);
          },
        );
    look();
    return () => {
      on = false;
      clearTimeout(timer);
    };
    // `id` stands for the network and the order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, id]);

  const send = useCallback(
    async (answer: SponsoredAnswer) => {
      const at = registerOrder.get();
      if (!network || !account || !order || !cap || !at || at.id !== id || at.ended || working(at.send) || hasMoney(at)) return;
      const setPhase = (send: SponsoredSendPhase) => registerOrder.update(at.id, { send });
      // Still waiting for the money: looked at again until it is signed (audit A4 J24). If not, the answer is let go: the
      // screen shows the payment, or another order.
      const wanted = () => {
        const o = registerOrder.get();
        return o?.id === at.id && !o.ended && !hasMoney(o);
      };
      if (!ready) return setPhase({ kind: 'refused', reason: 'offline' });
      try {
        // Before it counts as read: once the first has come, or can come no more, the same answer is looked at.
        if (paidBefore(at, answer.from)) return setPhase({ kind: 'earlier', payer: answer.from });
        setPhase({ kind: 'checking' });
        // Read once for one order: never taken for another, whatever came of it there (A3B-M1).
        if (!answersRead.claim(answer, at.id)) return setPhase({ kind: 'refused', reason: 'mismatch' });
        // An order whose QR for this was never up has no answer of its own.
        if (!at.shown) return setPhase({ kind: 'refused', reason: 'mismatch' });
        const key = answerKey(answer);
        // The answer that is out already, read again: the same transaction is gone on with. Checked anew it would be
        // refused, as an RPC that counts what waits has it paid already (audit A4 C275). So too when the list has it in a
        // block, but nobody could say whether the money came with it: that is asked again (audit A4-J74).
        const out = mayArrive(at);
        const state = out && recordOf(out.record)?.state;
        const same = out?.answer === key && (state === 'sent' || (state === 'done' && stillOpen(network.id, out.tx))) ? out : null;
        // Another answer while one is out: it could bring the money only if the first does not. It is waited for, also
        // while everyone is asked what came of it (audit A4-J98).
        if (!same && openFor(at).length) return setPhase({ kind: 'earlier' });
        let paying: Pick<SentForOrder, 'tx' | 'sendBy'> | null = same;
        if (!paying) {
          const client = getClient(network.id);
          let r: Awaited<ReturnType<typeof prepareSponsored>>;
          try {
            // Not read yet when the QR went up (no connection then): the chain's time now, less the time since.
            let since = registerOrder.get()?.shown?.at ?? null;
            if (since === null) {
              since = whenShown(at.shown.up, (await client.getBlock({ blockTag: 'latest' })).timestamp, monotonicNow());
              registerOrder.update(at.id, { shown: { ...at.shown, at: since } });
            }
            r = await prepareSponsored(client, account.address, order, answer, { shownAt: since });
          } catch {
            return setPhase({ kind: 'refused', reason: 'offline' });
          }
          if (!r.ok) return setPhase({ kind: 'refused', reason: r.reason });
          paying = r.prepared;
        }
        if (!wanted()) return setPhase(at.send);
        const { tx: request, sendBy } = paying;
        // The customer's signature may run out while the register is asked: nothing is signed then, only to be turned
        // back in its block for the shop's fee (audit A4 C363). One that is out already is still waited for.
        let late = false;
        const go = () => {
          if (!wanted()) return false;
          const now = monotonicNow();
          late = now.boot === sendBy.boot && now.ms > sendBy.ms;
          return !late;
        };
        setPhase({ kind: 'sending' });
        // The fee is quoted again just before signing; over the cap (or with no price to tell), the person at the register
        // is asked. So too when it would take the fees lost in the last 24 hours past the day's cap (D159).
        let quoted: bigint | undefined;
        const ask = async (fee: FeeQuote): Promise<string | null> => {
          quoted = fee.maxFee;
          const prices = await pricesNow();
          return capQuestion(fee.maxFee, cap, prices) ?? lostQuestion(await lostToday(order.chainId, account.address), fee.maxFee, cap, prices);
        };
        // Known to be this order's before it goes out, by every hash it is signed under. What the list has already, and
        // this order did not send, was sent for another one (before the app was closed): it stays that one's (C276).
        const signed = (record: string, hash: Hex) => {
          const all = registerOrder.get()?.id === at.id ? registerOrder.get()!.sent : [];
          const known = all.some((s) => s.record === record);
          if (!known && recordOf(record)) return;
          registerOrder.update(at.id, { sent: known ? all.map((s) => (s.record === record ? { ...s, hash } : s)) : [...all, { record, hash, answer: key, tx: request, sendBy, at: monotonicNow() }] });
        };
        const over = () => settle(at.id, (s) => s.answer === key && !s.paid, 'over');
        // Lost: the most it was signed to pay (known here, whatever an RPC says), else what its block says it paid.
        const lost = (hash: Hex, fee: bigint | undefined) => recordLost(order.chainId, account.address, hash, quoted ?? fee ?? 0n);
        // Whether the order's money came with it: one RPC that leaves the logs out, or makes a receipt up before there
        // is one, must not have the register say that it did not, and the customer pay twice (audit A4-L139).
        let paid: boolean | null = false;
        const brings = async (r: Receipt, fee?: bigint) => {
          const came = () => {
            settle(at.id, (s) => s.answer === key, 'paid');
            return (paid = true);
          };
          if (paysOrder(r.logs, order)) return came();
          const hash = r.transactionHash;
          // Counted as lost at once, and even when another RPC shows the money: one RPC's word does not take a fee off
          // the day's count (at worst the register asks a little sooner).
          await lost(hash, fee);
          paid = await askPaid(
            network,
            hash,
            (x) => paysOrder(x.logs, order),
            () => setPhase({ kind: 'slow', hash }),
          );
          return paid ? came() : paid;
        };
        const sent = await tx.run(request, ask, network, undefined, signed, go, brings);
        if (!sent.ok && sent.reason === 'cancelled' && !wanted()) return setPhase(at.send);
        if (!sent.ok && sent.reason === 'cancelled' && late) return setPhase({ kind: 'refused', reason: 'expired' });
        // The usual RPC says it was turned back and no other says the same (audit A4-L18): the customer is not asked to
        // pay again, and its fee counts as lost all the same, as below.
        if (sent.doubted && sent.hash) await lost(sent.hash, sent.fee);
        if (sent.ok) {
          if (paid) return setPhase({ kind: 'sent', hash: sent.hash });
          over();
          return setPhase({ kind: 'no-money', hash: sent.hash });
        }
        if (sent.reason === 'reverted') over();
        if (sent.reason === 'reverted' && sent.hash) await lost(sent.hash, sent.fee);
        if ((sent.reason === 'slow' || sent.reason === 'unknown') && sent.hash) return setPhase({ kind: sent.reason, hash: sent.hash });
        // Being sent already, from a screen that is gone (the lock): it is waited for. When it was another order's, not
        // out yet, this answer is read again (audit A4 J50).
        const now = registerOrder.get();
        if (sent.reason === 'busy') return setPhase(now && openFor(now).length ? { kind: 'earlier' } : { kind: 'failed', reason: 'send' });
        setPhase({ kind: 'failed', reason: sent.reason === 'slow' || sent.reason === 'unknown' ? 'send' : sent.reason, ...(sent.turn && sent.reason === 'send' ? { turn: sent.turn } : null) });
      } catch {
        // Never left at 「送っています」, which would keep the next answer out. What went out is still waited for.
        setPhase({ kind: 'failed', reason: 'send' });
      }
    },
    [account, cap, id, network, order, ready, tx],
  );

  // The scanner hands the customer's answer back to this screen.
  useScanned('signed', (r) => void send(r.answer));

  // The register says that the money did not come, and has the customer pay another way, only once this was asked: the
  // watch may have missed it, as it goes by the RPC that is furthest behind (audit A4-J91). Whatever was read since, and
  // also with the ordinary QR up (audit A4-J94, J95).
  const ask = mine ? (toAsk(mine)?.record ?? null) : null;
  useEffect(() => {
    if (!ask || !network || !order || !id) return;
    let on = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const o = registerOrder.get();
      const s = o?.sent.find((x) => x.record === ask);
      if (!o || !s) return;
      // One that is in no block can be in none any more once its time is over, or once its number was used (audit
      // A4-J165). Known before anyone is asked for its receipt: it may get in meanwhile (audit A4-J187).
      const late = !stillIn(o, s);
      const r = recordOf(s.record);
      const number = !late && r?.nonce !== undefined ? { from: r.from, nonce: r.nonce } : undefined;
      const came = await askCame(network, hashesOf(s), (x) => paysOrder(x.logs, order), number);
      if (!on) return;
      const over = came === false && (late || !!number);
      if (over || (came && !s.paid)) settle(id, (x) => x.record === ask, over ? 'over' : 'paid');
      if (!over) timer = setTimeout(() => void look(), came ? PAID_AGAIN_MS : SHOWN_RETRY_MS);
    };
    void look();
    return () => {
      on = false;
      clearTimeout(timer);
    };
    // `id` stands for the network and the order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ask]);

  // Until it is known that nothing came, and still when the money did.
  const arriving = !!mine && (openFor(mine).length > 0 || mine.sent.some((s) => s.paid));
  return {
    phase: mine ? phaseNow(mine) : ({ kind: 'idle' } as SponsoredSendPhase),
    /** Something sent for this order may still arrive, or came: nobody is to pay another way now (audit A4 C275, A4-J94). */
    arriving,
    /** Lets go of what the last answer said, unless it is still on its way. */
    reset: () => {
      if (mine && !arriving && !working(mine.send)) registerOrder.update(mine.id, { send: { kind: 'idle' } });
    },
  };
}
