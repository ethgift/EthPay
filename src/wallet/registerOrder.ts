import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Address, Hex } from 'viem';

import { paymentOf, type TxRecord } from '@/core/activity/activity';
import type { TxRequest } from '@/core/chain/fees';
import { monotonicNow } from '@/core/guard/clock';
import type { WatchState } from '@/core/shop/watch';
import { MAY_ARRIVE_MS } from '@/core/sponsored/payment';

import { getActivityStore } from './activityStore';
import type { SponsoredSendPhase } from './sponsoredSend';

/**
 * The order the simple register is being paid for (audit A4 C252, C275, C276, C333). There is one, and it is kept
 * here, outside the screens: what the watch has found, and what the register itself sent for it. The payment screen
 * only shows it. So it is the same order after the app's lock, after 「戻る」, and on two screens that came up at once;
 * a payment that came meanwhile is shown when it is on screen again.
 *
 * It begins when the payment screen comes up for an amount, a token and an address (`key`) that the unfinished order
 * is not for, and it ends with 「つぎの会計へ」, with 「会計をやり直す」 (or an order emptied by hand), and with the
 * register being closed. An order that has ended is never taken up again: what it found is no other order's (audit
 * A2-L60, A4-L1). Memory only: after the app was closed there is no order, and whatever the register had sent before
 * was sent for another one (shopState, sentForOthers).
 */
export type RegisterOrder = {
  /** Its own: no two orders have the same. */
  id: string;
  /** What is waited for (payKey). */
  key: string;
  /** When it began, by the phone's monotonic clock (ms). */
  began: number;
  /**
   * What the watch has found so far (shopState, usePaymentWatch); null before its first look came back. `before`: what
   * transactions sent for orders before this one brought, by their record, once in a block (audit A4 J23), or nothing,
   * for one that the list gave up and that is in no block. `read`: when
   * the last look that the chain answered began, by the phone's monotonic clock (ms).
   */
  watch: { state: WatchState | null; misses: number; noCoin: boolean; single: boolean; before?: Readonly<Record<string, Came[]>>; read?: number } | null;
  /** 「手数料はお店」: when its QR first went up. `at`, the chain's time then, is null until it could be read. */
  shown: { at: bigint | null; up: { boot: string; ms: number } } | null;
  /** 「手数料はお店」: how the last answer read for it went. */
  send: SponsoredSendPhase;
  /** 「手数料はお店」: every transaction the register signed for it, oldest first. */
  sent: SentForOrder[];
  ended: boolean;
};

export type SentForOrder = {
  /** Its record in the list of transactions, whatever is signed for its number later. */
  record: string;
  hash: Hex;
  /** The customer's answer it carries (answerKey), and the transaction as it was made of it. */
  answer: string;
  tx: TxRequest;
  /** Until when it may be signed (Prepared). */
  sendBy: { boot: string; ms: number };
  /** When it was first signed, by the phone's monotonic clock. */
  at: { boot: string; ms: number };
  /** It is known to bring nothing: turned back in its block, gone through without the money, or never in a block in time. */
  over?: true;
  /** The order's money came with it, as an RPC has it in its receipt (audit A4-J94). The watch still makes sure of it. */
  paid?: true;
};

/** Money that came by a transaction the register sent for an order before. */
export type Came = { hash: Hex; token: Address; amount: bigint };

/** What names what is waited for: the network, the address, the token and the amount. */
export const payKey = (networkId: string, to: Address, token: Address | null, amount: bigint) => `${networkId}:${to}:${token ?? 'coin'}:${amount}`.toLowerCase();

let order: RegisterOrder | null = null;
let count = 0;
const listeners = new Set<() => void>();
/** The payments that orders which were paid have shown, as their own or as an earlier one's: no later order tells of them. */
const told = new Set<string>();
/** Those that orders were paid by before the app was closed (shopState, what was taken): told of as well (audit A4-J218). */
export const takenBefore = (hashes: Iterable<string>): void => {
  for (const h of hashes) told.add(h.toLowerCase());
};
/** When this run of the app sent what the register sent lately (SentForOrder.at), by its record (audit A4-J188). */
const sentAt = new Map<string, SentForOrder['at']>();
const MAX_SENT_AT = 50;
const shownBy = (o: RegisterOrder) =>
  [o.watch?.state?.found, ...(o.watch?.state?.again ?? []), ...(o.watch?.state?.earlier ?? []), ...Object.values(o.watch?.before ?? {}).flat()].flatMap((x) => (x?.hash ? [x.hash.toLowerCase()] : []));
const set = (next: RegisterOrder | null) => {
  if (next === order) return;
  if (order?.watch?.state?.found && order.id !== next?.id) shownBy(order).forEach((h) => told.add(h));
  order = next;
  listeners.forEach((l) => l());
};

export const registerOrder = {
  get: () => order,
  /** The order that is not finished yet and waits for this, if there is one. */
  unfinished: (key: string): RegisterOrder | null => (order && !order.ended && order.key === key ? order : null),
  /** The payment screen is up for `key`: the unfinished order for it goes on, or a new one begins. */
  begin(key: string) {
    if (!registerOrder.unfinished(key)) set({ id: `order-${++count}-${Date.now().toString(36)}`, key, began: monotonicNow().ms, watch: null, shown: null, send: { kind: 'idle' }, sent: [], ended: false });
  },
  /** Something is known about the order `id`: dropped when another has begun since. */
  update(id: string, change: Partial<Pick<RegisterOrder, 'watch' | 'shown' | 'send' | 'sent'>>) {
    change.sent?.forEach((s) => sentAt.set(s.record, s.at));
    while (sentAt.size > MAX_SENT_AT) sentAt.delete(sentAt.keys().next().value!);
    if (order?.id === id) set({ ...order, ...change });
  },
  /** The order is finished, or given up. The screen that shows it still does until it goes. */
  end() {
    if (order && !order.ended) set({ ...order, ended: true });
  },
  /** The register is closed. */
  forget() {
    set(null);
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/**
 * Whether money signed for `age` ms ago may still come by the time alone. The time ends the wait only when the chain has
 * been read since: with no connection it may be in a block long ago (audit A4 J25).
 */
export function inTime(o: RegisterOrder, age: number): boolean {
  const read = o.watch?.read;
  return age <= MAY_ARRIVE_MS || read === undefined || age - (monotonicNow().ms - read) <= MAY_ARRIVE_MS;
}

/** Every hash that one sent for an order was signed under. */
export const hashesOf = (s: SentForOrder): Hex[] => [...new Set([s.hash, ...(getActivityStore().get().find((r) => r.id === s.record)?.hashes ?? [])])];

/** Whether the register sent it for `o`. */
export const sentFor = (o: RegisterOrder, r: Pick<TxRecord, 'id' | 'hashes'>) => o.sent.some((s) => s.record === r.id || r.hashes.includes(s.hash));

/**
 * How long ago the register sent it (ms): by the monotonic clock for what this run of the app sent, as the phone's own
 * may be set meanwhile (audit A4-J188); by the phone's clock for what was sent before the app was closed.
 */
export function sentAgo(r: Pick<TxRecord, 'id' | 'at'>): number {
  const at = sentAt.get(r.id);
  const now = monotonicNow();
  return at?.boot === now.boot ? now.ms - at.ms : Date.now() - r.at;
}

/**
 * What the register sent for other orders not long before `o` began, or since, and no paid order has shown (audit A4
 * J23). By the list of transactions, so also after 「会計をやり直す」, with another token or address, and after the app
 * was closed.
 */
export function sentBefore(o: RegisterOrder): TxRecord[] {
  const lasted = monotonicNow().ms - o.began;
  return getActivityStore()
    .get()
    .filter((r) => r.kind === 'shop' && o.key.startsWith(`${r.network}:`.toLowerCase()) && Math.abs(sentAgo(r) - lasted) <= MAY_ARRIVE_MS && !sentFor(o, r) && !r.hashes.some((h) => told.has(h.toLowerCase())));
}

/**
 * Whether the list ended it by what one RPC may have hidden or made up: given up as lost (audit A4-J127), or cancelled
 * by a cancel that only the usual RPC has in a block (`oneSaid`, audit A4-J186). It may still come. Not one that every
 * RPC turned away on its only sending: that one is in no pool, and has no hash left to ask about, so that what waited
 * for an answer about it waited in vain (audit A4-J164).
 */
export const gaveUp = (r: Pick<TxRecord, 'state' | 'hashes' | 'oneSaid'>): boolean => (r.state === 'lost' || (r.state === 'cancelled' && !!r.oneSaid)) && r.hashes.length > 0;

/** Whether what was sent may still get into a block, as the list has it. */
export const mayBeIn = (r: Pick<TxRecord, 'state' | 'hashes' | 'oneSaid'>): boolean => r.state === 'sent' || gaveUp(r);

/**
 * Those of them whose money may still come: from whom, and how much. Until enough RPCs said what came of it, or that it
 * is in no block and can be in none (the watch's `before`; for one the list has as sent too, audit A4-J166). So too one
 * that the list has as done: until this order's own look has it, nothing else tells of it (audit A4-J218).
 */
export function comingBefore(o: RegisterOrder): { payer: Address; token: Address; amount: bigint }[] {
  const shown = shownBy(o);
  return sentBefore(o).flatMap((r) => {
    const open = (r.state === 'done' || mayBeIn(r)) && !o.watch?.before?.[r.id];
    if (!open || !inTime(o, sentAgo(r)) || r.hashes.some((h) => shown.includes(h.toLowerCase()))) return [];
    const pays = paymentOf(r);
    return pays ? [pays] : [];
  });
}

/**
 * The order for `key` (null: nothing is waited for), begun or gone on with. Read as it is at the first draw: what was
 * found is shown at once, also when the address is known only later (audit A4 C333). One that had ended before this
 * screen came up is not shown, not even for the moment until the new one begins.
 */
export function useRegisterOrder(key: string | null): RegisterOrder | null {
  const now = useSyncExternalStore(registerOrder.subscribe, registerOrder.get, registerOrder.get);
  const [before] = useState(() => (order?.ended ? order.id : null));
  useEffect(() => {
    if (key) registerOrder.begin(key);
  }, [key]);
  return now && now.key === key && now.id !== before ? now : null;
}
