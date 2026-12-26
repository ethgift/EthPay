// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useCallback, useEffect, useRef, useState } from 'react';
import { erc20Abi, type Address, type Hex } from 'viem';

import type { Network } from '@/core/chain/networks';
import type { TxRequest } from '@/core/chain/fees';
import { addSend, setStatus } from '@/core/history/history';
import { authAmount } from '@/core/limits/limits';
import { allowTx, payTx, payWithPermitTx } from '@/core/shop/contract/calls';
import { isFactoryShop, kindUsable, readAllowance, readOrder, readPaid, readPaidLogs, readPayment, rewardFor, type Kind, type PaidOutcome, type PaymentView } from '@/core/shop/contract/chain';
import { countsAsPaid, findKnown, knownByName, rememberPaid, sameNameElsewhere, type KnownShop } from '@/core/shop/contract/known';
import type { PayPayload } from '@/core/shop/contract/payload';
import { permitDomain, permitNonce, signPermit, type PermitDomain } from '@/core/shop/contract/permit';
import { NATIVE, TICKET_LIMITS, ticketSigner, type Use } from '@/core/shop/contract/ticket';
import { formatAmount } from '@/core/tokens/amount';
import { readCoinBalance } from '@/core/tokens/balances';
import { nativeToken, type Token } from '@/core/tokens/registry';

import { useAuthorize } from './AuthProvider';
import { mustAuthorize, type ConfirmProof } from './humanCheck';
import { getClient, getHistoryStore } from './chainState';
import { opinions } from './opinions';
import { networkOfChain } from './extensionState';
import { getKnownShopsStore, getLimitsStore } from './protectedStores';
import { needsAuthNow, sentAt } from './spending';
import { txBusy, useShopTx, type TxPhase } from './shopTx';
import { allTokens } from './tokenState';
import { useWallet } from './WalletProvider';

/**
 * お客さんの支払い (docs/SHOP_CONTRACT.md): what the wallet makes sure of
 * before it lets its owner pay an order that came in by QR, and the
 * payment itself.
 *
 * Nothing in the QR is believed as it stands. The contract must be one the
 * chain's factory made; the ticket must be signed by a till registered in
 * that contract; the token must be one the wallet lists; the order must be
 * open and in time; and the coupons it hands in must be the payer's. Only
 * then is there anything to swipe. Whose shop it is cannot be checked by
 * anyone: the wallet says whether it has paid this address before, and
 * warns when a name it knows is at another address.
 */
export type Refusal =
  /** The order is for a chain the wallet does not have. */
  | 'network'
  /** No shop contracts on that chain in this app, or this address is not one. */
  | 'unverified'
  | 'token'
  /** No registered till signed this ticket. */
  | 'signature'
  | 'closed'
  /** The shop does not take this token. */
  | 'not-accepted'
  | 'paid'
  | 'expired'
  /** The owner hid this shop. */
  | 'hidden'
  /** The order hands in coupons the payer does not hold, or that are past their last day. */
  | 'coupons'
  /** The till named another address as the one who may pay this order (audit L19). */
  | 'payer'
  | 'balance'
  | 'offline';

/** How the money gets to the shop. */
export type Route =
  /** The chain's own coin goes with the call. */
  | 'coin'
  /** The shop may already move this much (an earlier allowance that was not used). */
  | 'allowed'
  /** The allowance comes from a signature: one transaction. */
  | 'permit'
  /** An allowance of exactly the amount, then the payment: two transactions. */
  | 'approve';

export type Ready = {
  network: Network;
  token: Token;
  view: PaymentView;
  /** Coupons the rules are expected to give for this payment. */
  reward: Use[];
  /** The kinds named above and in the ticket, by number. */
  kinds: Map<number, Kind>;
  /** This wallet has paid this address before, under the name it has now. */
  known: KnownShop | undefined;
  /** This wallet paid this address before under another name: that name (audit L18). The payment is confirmed. */
  formerName?: string;
  /** A shop paid before has this name at another address. */
  lookalike: KnownShop | undefined;
  route: Route;
  permit: PermitDomain | null;
  /** What the shop may already move of the payer's token. An allowance left over from a payment that did not finish. */
  allowance: bigint;
  /** This order is already paid, by this very account (the answer to an earlier try was lost, or came late). */
  settled?: { hash: Hex; outcome: PaidOutcome };
};

export type PayCheck = { kind: 'loading' } | { kind: 'refused'; reason: Refusal; name?: string } | { kind: 'ready'; ready: Ready };

/** A ticket with less than this left on the chain's clock is not started on: a payment can take two transactions. */
const DEADLINE_MARGIN_S = 45;

/**
 * Whether an order that is already paid was paid by this account, with
 * this very ticket: who paid, in what and how much is in the payment's own
 * record on the chain. (A QR that reuses a paid order's number for another
 * amount is not this payment.) Throws when the chain cannot be asked.
 */
async function ownPayment(network: Network, p: PayPayload, payer: Address): Promise<{ hash: Hex; outcome: PaidOutcome } | null> {
  const client = getClient(network.id);
  const t = p.ticket;
  const order = await readOrder(client, p.shop, t.id);
  if (!order) return null;
  const log = (await readPaid(client, p.shop, order.blockNumber, order.blockNumber)).find((l) => l.id === t.id);
  if (!log || log.payer.toLowerCase() !== payer.toLowerCase()) return null;
  if (log.amount !== t.amount || log.till !== t.till || log.token.toLowerCase() !== t.token.toLowerCase()) return null;
  const receipt = await client.getTransactionReceipt({ hash: log.hash });
  return { hash: log.hash, outcome: readPaidLogs(p.shop, receipt.logs, t.id) };
}

/** The coin through readCoinBalance: a balance no chain can hold is a read that failed (audit A2-L18). */
const balanceOf = (network: Network, token: Token, owner: Address) =>
  token.address ? getClient(network.id).readContract({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) : readCoinBalance(getClient(network.id), { address: owner });

/**
 * Whether the chain's factory made the shop, as the network's RPCs say: two must say so where there are two or more
 * (audit L22). Throws when too few answer.
 */
async function factoryMade(network: Network, chainId: number, shop: Address): Promise<boolean> {
  const clients = opinions(network);
  const said = (await Promise.all(clients.map((c) => isFactoryShop(c, chainId, shop).catch(() => null)))).filter((x): x is boolean => x !== null);
  const need = Math.min(2, clients.length);
  if (!clients.length || said.length < need) throw new Error('Too few answers.');
  return said.filter((x) => x).length >= need;
}

/** Everything that is made sure of before the payment screen offers the swipe. */
export async function checkOrder(p: PayPayload, payer: Address): Promise<PayCheck> {
  const network = networkOfChain(p.chainId);
  if (!network) return { kind: 'refused', reason: 'network' };
  const t = p.ticket;
  const token = t.token === NATIVE ? nativeToken(network.id) : allTokens(network.id).find((x) => x.address?.toLowerCase() === t.token.toLowerCase());
  if (!token) return { kind: 'refused', reason: 'token' };
  // The contract would turn the payment back; nothing is read for it.
  if (t.payer && t.payer.toLowerCase() !== payer.toLowerCase()) return { kind: 'refused', reason: 'payer' };
  const client = getClient(network.id);
  try {
    if (!(await factoryMade(network, p.chainId, p.shop))) return { kind: 'refused', reason: 'unverified' };
    const [view, signer, balance] = await Promise.all([readPayment(client, p.shop, t, payer), ticketSigner(p.chainId, p.shop, t, p.signature), balanceOf(network, token, payer)]);
    const name = view.name;
    const knownShops = getKnownShopsStore().get();
    const known = findKnown(knownShops, p.chainId, p.shop);
    if (known?.hidden) return { kind: 'refused', reason: 'hidden', name };
    if (!signer || view.tillSigner === NATIVE || signer !== view.tillSigner) return { kind: 'refused', reason: 'signature', name };
    const kinds = new Map(view.kinds.map((k) => [k.id, k]));
    if (view.paid) {
      // Paid by someone else, it is refused. Paid by this account, it is this account's payment and is shown as one.
      const settled = await ownPayment(network, p, payer);
      if (!settled) return { kind: 'refused', reason: 'paid', name };
      return { kind: 'ready', ready: { network, token, view, reward: [], kinds, ...knownByName(known, name), lookalike: undefined, route: 'coin', permit: null, allowance: 0n, settled } };
    }
    if (view.closed) return { kind: 'refused', reason: 'closed', name };
    if (!view.accepted) return { kind: 'refused', reason: 'not-accepted', name };
    // The contract goes by the chain's clock. A ticket that claims hours is not one a till of ours made.
    if (view.now > t.deadline - DEADLINE_MARGIN_S || t.deadline - view.now > TICKET_LIMITS.maxTtl) return { kind: 'refused', reason: 'expired', name };
    for (const u of t.uses) {
      const kind = kinds.get(u.kind);
      if (!kind || !kindUsable(kind, view.now) || (view.held.get(u.kind) ?? 0n) < u.amount) return { kind: 'refused', reason: 'coupons', name };
    }
    if (balance < t.amount) return { kind: 'refused', reason: 'balance', name };

    let route: Route = 'coin';
    let permit: PermitDomain | null = null;
    let allowance = 0n;
    if (token.address && t.amount > 0n) {
      allowance = await readAllowance(client, token.address, payer, p.shop);
      if (allowance >= t.amount) route = 'allowed';
      else {
        permit = await permitDomain(client, token.address, p.chainId).catch(() => null);
        route = permit ? 'permit' : 'approve';
      }
    } else if (token.address) route = 'allowed';
    return {
      kind: 'ready',
      ready: {
        network,
        token,
        view,
        reward: rewardFor(view.rules, view.kinds, t.amount, view.now),
        kinds,
        ...knownByName(known, name),
        lookalike: sameNameElsewhere(knownShops, p.chainId, p.shop, name),
        route,
        permit,
        allowance,
      },
    };
  } catch {
    return { kind: 'refused', reason: 'offline' };
  }
}

export type PayPhase =
  | { kind: 'idle' }
  /** Face ID or the PIN, the signature for a permit. */
  | { kind: 'preparing' }
  /** The allowance is on its way (the first of two transactions). */
  | { kind: 'allowing' }
  | { kind: 'paying' }
  | { kind: 'done'; hash: Hex; outcome: PaidOutcome }
  /** Sent, and not in a block after two minutes. It may still go through. `allow`: only the allowance is out; nothing is paid yet. */
  | { kind: 'slow'; hash: Hex; step: 'allow' | 'pay' }
  /** `fee`: the chain would refuse it, or the fee cannot be paid. `reverted`: it was in a block and turned back (the fee was paid). */
  /** `turn`: kept, and goes in after the account's earlier transaction (shopTx, D161): not a failure. */
  | { kind: 'failed'; reason: 'fee' | 'send' | 'reverted'; step: 'allow' | 'pay'; turn?: true };

/** What the パスワード認証 for a payment says (also before a screen reader's double tap confirms the swipe). */
export const payQuestion = (shopName: string, amountText: string) => `「${shopName || 'お店'}」に ${amountText} を支払います。`;

export const payBusy = (p: PayPhase) => p.kind === 'preparing' || p.kind === 'allowing' || p.kind === 'paying';

/** Payments already put in the records in this run of the app, so that one is never counted twice. */
const recorded = new Set<string>();

/**
 * The payment transaction chosen for an order, while it may still be out.
 * An order can be paid by more than one transaction (with a signed
 * allowance, or without): once one of them is signed, a later swipe goes
 * on with that one, whatever the chain answers in between. Otherwise a
 * passing error could send a second, different payment after the first,
 * and one of the two would be turned back with its fee spent.
 */
const chosen = new Map<string, TxRequest>();

/** Keeps a payment in the send history (it counts toward 送金認証の設定) and remembers the shop. Never throws: the payment stands whatever becomes of its records. */
function record(p: PayPayload, ready: Ready, payer: Address, hash: Hex, order?: string): void {
  try {
    const history = getHistoryStore();
    // The row kept while another signing of this payment was on its way is not a second send.
    const before = order ? pendingRow.get(order) : undefined;
    // (Signed for the same number: only one of the two can get in.)
    if (before && before !== hash) history.update((l) => setStatus(l, before, 'replaced'));
    if (recorded.has(hash)) return;
    recorded.add(hash);
    const had = history.get().find((x) => x.hash === hash);
    // Recorded in an earlier run of the app: nothing more to count.
    if (had && had.status !== 'pending') return;
    // Kept while it was still on its way: it is in a block now.
    if (had) history.update((l) => setStatus(l, hash, 'confirmed'));
    else if (p.ticket.amount > 0n) {
      history.update((l) =>
        addSend(l, { hash, network: ready.network.id, tokenId: ready.token.id, from: payer, to: p.shop, amount: p.ticket.amount.toString(), ...sentAt(), status: 'confirmed' }),
      );
    }
    // A payment of nothing, or of very little, does not make the shop one this wallet knows (audit L18).
    if (countsAsPaid(p.ticket.amount, authAmount(getLimitsStore().get(), ready.token.id))) {
      getKnownShopsStore().update((l) => rememberPaid(l, { chainId: p.chainId, address: p.shop, name: ready.view.name, now: Date.now() }));
    }
  } catch {
    // Nothing to do: the shop will be new again next time.
  }
}

/** The pending row of each order's payment, by order: an order has one payment, however often it was signed for. */
const pendingRow = new Map<string, Hex>();

/** A payment that is out and not yet in a block: kept as a pending send, and settled when its block comes. */
function recordPending(order: string, p: PayPayload, ready: Ready, payer: Address, hash: Hex): void {
  try {
    const history = getHistoryStore();
    if (p.ticket.amount === 0n || history.get().some((x) => x.hash === hash)) return;
    // Signed again for the same number, the payment has another hash: the row of the first signing is not a second send.
    const before = pendingRow.get(order);
    pendingRow.set(order, hash);
    history.update((l) =>
      addSend(before ? setStatus(l, before, 'replaced') : l, { hash, network: ready.network.id, tokenId: ready.token.id, from: payer, to: p.shop, amount: p.ticket.amount.toString(), ...sentAt(), status: 'pending' }),
    );
    void getClient(ready.network.id)
      .waitForTransactionReceipt({ hash, timeout: 15 * 60_000, pollingInterval: 4_000 })
      .then(
        // (A receipt with another hash is some other transaction that took the number: this one did not happen.)
        (r) => history.update((l) => setStatus(l, hash, r.transactionHash === hash && r.status === 'success' ? 'confirmed' : 'failed')),
        () => {},
      );
  } catch {
    // The payment stands without its record.
  }
}

/**
 * The payment of one order. `check` is read again before every try, so
 * that a second swipe after a dropped connection goes on from where the
 * chain says things are (an allowance that did go through is not made
 * again; an order that did get paid is not paid again, and could not be).
 */
export function useShopPay(payload: PayPayload | null, account: { id: string; address: Address } | null | undefined) {
  const wallet = useWallet();
  const authorize = useAuthorize();
  const key = payload && account ? `${payload.chainId}:${payload.shop}:${payload.ticket.id}:${account.address}` : null;
  // Both belong to one order and one payer: another order starts from nothing.
  const [got, setGot] = useState<{ key: string; check: PayCheck } | null>(null);
  const [at, setAt] = useState<{ key: string; phase: PayPhase } | null>(null);
  const check: PayCheck = got && got.key === key ? got.check : { kind: 'loading' };
  const settled = check.kind === 'ready' ? check.ready.settled : undefined;
  // An order this account has paid is done, however this screen came to hear of it.
  const phase: PayPhase = settled ? { kind: 'done', ...settled } : at && at.key === key ? at.phase : { kind: 'idle' };
  const network = check.kind === 'ready' ? check.ready.network : null;
  const tx = useShopTx(network, account);
  const busy = useRef(false);

  /** Reads the order again, and puts a payment this account already made in its records. */
  const read = useCallback(async (): Promise<PayCheck | null> => {
    if (!payload || !account) return null;
    const c = await checkOrder(payload, account.address);
    if (c.kind === 'ready' && c.ready.settled) record(payload, c.ready, account.address, c.ready.settled.hash, `${payload.chainId}:${payload.shop}:${payload.ticket.id}:${account.address}`);
    return c;
  }, [payload, account]);

  const look = useCallback(async () => {
    if (!key) return;
    const c = await read();
    if (c) setGot({ key, check: c });
  }, [read, key]);

  useEffect(() => {
    if (!key) return;
    let on = true;
    void read().then((c) => on && c && setGot({ key, check: c }));
    return () => {
      on = false;
    };
    // `key` stands for the order and the payer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const pay = useCallback(async (proof?: ConfirmProof): Promise<void> => {
    if (busy.current || !payload || !account || !key) return;
    busy.current = true;
    const setPhase = (p: PayPhase) => setAt({ key, phase: p });
    try {
      setPhase({ kind: 'preparing' });
      const c = await read();
      if (!c || c.kind !== 'ready' || c.ready.settled) {
        if (c) setGot({ key, check: c });
        return setPhase({ kind: 'idle' });
      }
      const { network: net, token, route, permit, lookalike, formerName, allowance } = c.ready;
      const t = payload.ticket;
      const amountText = `${formatAmount(t.amount, token.decimals, token.decimals)} ${token.symbol}`;
      // 送金認証の設定, as for any send; a name the wallet knows from another address, and a shop paid
      // before under another name, are always confirmed.
      const ask =
        !!lookalike ||
        formerName !== undefined ||
        needsAuthNow({ tokenId: token.id, to: payload.shop, amount: t.amount });
      if (mustAuthorize(ask, proof) && !(await authorize(payQuestion(c.ready.view.name, amountText), undefined, { high: ask }))) return setPhase({ kind: 'idle' });

      const fail = async (said: 'fee' | 'send' | 'reverted' | 'slow' | 'unknown' | 'busy' | 'cancelled', step: 'allow' | 'pay', hash?: Hex, turn?: true) => {
        // Development builds only: one that may be out is still told as not sent here. The next try sends the same bytes.
        const reason = said === 'unknown' ? 'send' : said;
        if (reason === 'slow' && hash) {
          // A payment that is out counts toward 送金認証の設定 from now, whenever its block comes.
          if (step === 'pay') recordPending(key, payload, c.ready, account.address, hash);
          return setPhase({ kind: 'slow', hash, step });
        }
        if (reason === 'busy' || reason === 'cancelled' || reason === 'slow') return setPhase({ kind: 'idle' });
        if (step === 'pay') {
          // The chain will not take this transaction as it is: the next try may choose another way.
          if (reason !== 'send') chosen.delete(key);
          // Turned back, or refused, because the order is paid already (an earlier try got through after all)?
          const now = await read();
          if (now) setGot({ key, check: now });
          if (now?.kind === 'ready' && now.ready.settled) return setPhase({ kind: 'idle' });
        }
        setPhase({ kind: 'failed', reason, step, ...(turn && reason === 'send' ? { turn } : null) });
      };

      // A payment already signed for this order is gone on with, as it is.
      const kept = chosen.get(key);
      if (kept) {
        setPhase({ kind: 'paying' });
        const paid = await tx.run(kept, null, net);
        if (!paid.ok) return await fail(paid.reason, 'pay', paid.hash, paid.turn);
        chosen.delete(key);
        record(payload, c.ready, account.address, paid.hash, key);
        return setPhase({ kind: 'done', hash: paid.hash, outcome: readPaidLogs(payload.shop, paid.logs, t.id) });
      }

      let payment = payTx(account.address, payload.shop, t, payload.signature);
      let viaApprove = route === 'approve';
      if (route === 'permit' && permit && token.address) {
        try {
          const nonce = await permitNonce(getClient(net.id), token.address, account.address);
          const signedPermit = await wallet.withSigningKey(account.id, (k) =>
            signPermit(k, permit, { owner: account.address, spender: payload.shop, value: t.amount, nonce, deadline: BigInt(t.deadline) }),
          );
          payment = payWithPermitTx(account.address, payload.shop, t, payload.signature, signedPermit);
          await getClient(net.id).estimateGas({ account: account.address, to: payment.to, data: payment.data, value: payment.value });
        } catch {
          // Either the token did not take the signature after all (the ordinary allowance always works), or the
          // order itself has changed meanwhile: only the first is a reason to go on.
          const again = await read();
          if (!again || again.kind !== 'ready' || again.ready.settled) {
            if (again) setGot({ key, check: again });
            return setPhase({ kind: 'idle' });
          }
          payment = payTx(account.address, payload.shop, t, payload.signature);
          viaApprove = true;
        }
      }
      if (viaApprove && token.address) {
        setPhase({ kind: 'allowing' });
        // Some tokens only take a new allowance over one of nothing: what was left over is taken away first.
        if (allowance > 0n) {
          const cleared = await tx.run(allowTx(account.address, token.address, payload.shop, 0n), null, net);
          if (!cleared.ok) return await fail(cleared.reason, 'allow', cleared.hash, cleared.turn);
        }
        for (let round = 0; ; round++) {
          const allowed = await tx.run(allowTx(account.address, token.address, payload.shop, t.amount), null, net);
          if (!allowed.ok) return await fail(allowed.reason, 'allow', allowed.hash, allowed.turn);
          // The allowance took its time: the order is looked at once more before the payment itself goes out.
          const still = await read();
          if (!still || still.kind !== 'ready' || still.ready.settled) {
            if (still) setGot({ key, check: still });
            return setPhase({ kind: 'idle' });
          }
          if (still.ready.allowance >= t.amount) break;
          // What "went through" was an allowance of the same amount from an earlier order, used up since: once more.
          if (round === 1) return await fail('send', 'allow');
        }
      }
      setPhase({ kind: 'paying' });
      chosen.set(key, payment);
      const paid = await tx.run(payment, null, net);
      if (!paid.ok) return await fail(paid.reason, 'pay', paid.hash, paid.turn);
      chosen.delete(key);

      record(payload, c.ready, account.address, paid.hash, key);
      setPhase({ kind: 'done', hash: paid.hash, outcome: readPaidLogs(payload.shop, paid.logs, t.id) });
    } finally {
      busy.current = false;
    }
  }, [account, authorize, key, payload, read, tx, wallet]);

  return { check, phase, pay, recheck: look, txPhase: tx.phase as TxPhase, busy: payBusy(phase) || txBusy(tx.phase) };
}

export const REFUSAL_TEXT: Record<Refusal, string> = {
  network: 'このお支払いのネットワークが、ウォレットにありません。',
  unverified: '本物のお店のコントラクトか、確かめられませんでした。このQRコードでは払えません。',
  token: 'このお支払いのトークンが、ウォレットのトークンにありません。',
  signature: 'このQRコードは、お店に登録された端末のものではありません。払えません。',
  closed: 'このお店は、いま支払いを受けつけていません。',
  'not-accepted': 'このお店は、このトークンを受けつけていません。',
  paid: 'この会計は、もう支払われています。',
  expired: 'このQRコードは、期限が切れています。お店の人に、出し直してもらってください。',
  hidden: 'あなたが隠したお店です。払うときは、先に「隠したお店」から戻してください。',
  coupons: 'この会計で使うクーポンを、このアカウントは持っていないか、期限が切れています。',
  payer: 'このQRコードは、別のアドレスから払うためのものです。お店の人に見せたアドレスのアカウントに切り替えるか、出し直してもらってください。',
  balance: '残高が足りません。',
  offline: 'ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。',
};
