import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Address, Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { Network } from '@/core/chain/networks';
import { isFactoryShop, readCoupons, readMenuBytes, readOrder, readPaid, readRules, readShop, type OrderRecord, type PaidLog, type Rule, type ShopOnChain } from '@/core/shop/contract/chain';
import { confirmationsFor, confirmationsOf } from '@/core/shop/confirmations';
import { decodeMenu, menuChanges, type MenuChanges, type PublishedMenu } from '@/core/shop/contract/menu';
import { encodePay, type JoinPayload, type PayPayload, type TillPayload } from '@/core/shop/contract/payload';
import { ClocksApart, newTicket, signTicket, ticketStart, type Use } from '@/core/shop/contract/ticket';
import { editContract, replaceMenu, replaceShop, type Shop, type ShopContract } from '@/core/shop/shop';
import type { SponsoredAnswer } from '@/core/sponsored/qr';
import { msg } from '@/i18n';

import { getClient } from './chainState';
import { opinions } from './opinions';
import { getShopsStore } from './protectedStores';
import { tillAddressOf, withTillKey } from './tillKeys';

/**
 * What the screens of a contract shop read from the chain
 * (docs/SHOP_CONTRACT.md), and the little that is carried between them in
 * memory. Nothing here signs a transaction; a ticket is signed with the
 * till's own key (tillKeys.ts), which can move no money.
 */

export type ChainRead<T> = {
  data: T | null;
  /** `error`: the last read failed; what was read before is still shown. */
  status: 'loading' | 'ok' | 'error';
  refresh: () => void;
};

/** Reads once per `key`, again on `refresh`, and keeps what it had while reading again. */
export function useChainRead<T>(key: string | null, read: () => Promise<T>): ChainRead<T> {
  const [got, setGot] = useState<{ key: string; data: T | null; status: 'loading' | 'ok' | 'error' } | null>(null);
  const [turn, setTurn] = useState(0);
  const reader = useRef(read);
  useEffect(() => {
    reader.current = read;
  });
  useEffect(() => {
    if (!key) return;
    let on = true;
    reader.current().then(
      (data) => on && setGot({ key, data, status: 'ok' }),
      () => on && setGot((was) => ({ key, data: was && was.key === key ? was.data : null, status: 'error' })),
    );
    return () => {
      on = false;
    };
  }, [key, turn]);
  const refresh = useCallback(() => setTurn((n) => n + 1), []);
  const mine = got && got.key === key ? got : null;
  return { data: mine?.data ?? null, status: mine?.status ?? 'loading', refresh };
}

export type ShopView = {
  /** The chain's factory made this contract: its code is the shop contract. False: nothing else here is to be believed. */
  verified: boolean;
  shop: ShopOnChain | null;
  /** The rules for the token the register is paid in. */
  rules: Rule[];
  /** The network's RPCs did not agree on the shop (audit L22): nothing of it is believed. */
  split?: true;
};

async function readView(client: ChainClient, chainId: number, address: Address, token: Address | null): Promise<ShopView> {
  if (!(await isFactoryShop(client, chainId, address))) return { verified: false, shop: null, rules: [] };
  const [shop, rules] = await Promise.all([readShop(client, address), readRules(client, address, token)]);
  return { verified: true, shop, rules };
}

/**
 * What two RPCs must say the same about a shop (audit L22): that the factory made it, who owns it, where its money
 * goes, its tills' keys, its menu, its coupons and their rules. (Not the count of orders: a block between the two
 * answers moves it.)
 */
function viewPrint(v: ShopView): string {
  if (!v.verified || !v.shop) return 'none';
  const s = v.shop;
  return JSON.stringify([
    s.name,
    s.owner,
    s.payout,
    s.pendingOwner,
    s.pendingPayout,
    s.closed,
    s.tokens,
    s.tills.map((x) => [x.till, x.signer]),
    s.kinds.map((k) => [k.id, k.name, k.transferable, k.stopped, k.expiresAt]),
    s.menu.version,
    s.menu.block.toString(),
    s.menu.hash.toLowerCase(),
    v.rules.map((r) => [r.kind, r.min, r.per, r.fixedAmount, r.each, r.cap].map(String)),
  ]);
}

/**
 * The shop as the network's RPCs say it is: two must give the same answer where the network has two or more
 * (audit L22). Throws when too few answer; a view that is `split` when the answers differ.
 */
export async function agreedView(clients: ChainClient[], chainId: number, address: Address, token: Address | null): Promise<ShopView> {
  const answers = (await Promise.all(clients.map((c) => readView(c, chainId, address, token).catch(() => null)))).filter((v): v is ShopView => !!v);
  const need = Math.min(2, clients.length);
  if (!clients.length || answers.length < need) throw new Error('Too few answers.');
  let best: ShopView | null = null;
  let agreeing = 0;
  for (const v of answers) {
    const print = viewPrint(v);
    const n = answers.filter((x) => viewPrint(x) === print).length;
    if (n > agreeing) {
      best = v;
      agreeing = n;
    }
  }
  if (!best || agreeing < need) return { verified: false, shop: null, rules: [], split: true };
  return best;
}

/** A shop as its contract describes it. An address the factory did not make is read no further. */
export function useShopView(network: Network | null, address: Address | undefined, token: Address | null | undefined): ChainRead<ShopView> {
  const key = network && address && token !== undefined ? `${network.id}:${address}:${token}` : null;
  return useChainRead(key, () => agreedView(opinions(network!), network!.chain.id, address!, token!));
}

/** How many coupons of each kind an address holds at a shop. */
export function useCoupons(network: Network | null, shop: Address | undefined, holder: Address | undefined, kinds: number[]): ChainRead<Map<number, bigint>> {
  const key = network && shop && holder ? `${network.id}:${shop}:${holder}:${kinds.join(',')}` : null;
  return useChainRead(key, () => readCoupons(getClient(network!.id), shop!, holder!, kinds));
}

/** A ticket this register made: what the contract's record must say for it to count as its payment. */
export type Issued = { id: bigint; deadline: number; amount: bigint; till: number };

export type OrderWatch = {
  /**
   * `checking`: one RPC says it is paid; another is being asked before the register says so.
   * `mismatch`: the contract has a record under this order's number, but for another amount or
   * another till: it is not this order's payment.
   * `expired`: the ticket's time is up by the phone's clock. Looking goes on, more slowly.
   */
  phase: 'waiting' | 'checking' | 'paid' | 'expired' | 'mismatch';
  order: OrderRecord | null;
  /**
   * While 'checking' a record the RPCs agree on: how many blocks it is in, and how many it must be in before it is
   * 'paid' (audit L20; the numbers are provisional, D92).
   */
  confirmations: { have: number; need: number } | null;
  /** After 'paid', the record went away or changed: the payment was undone. The register says so. */
  gone: boolean;
  /** Who paid, once that has been read from the payment's own record. */
  paid: PaidLog | null;
  /** The chain has not answered the last few times. Looking goes on. */
  offline: boolean;
  /** Only one RPC could be asked, though the network has more: the others did not answer. */
  single: boolean;
  /** Earlier tickets of this register that were paid while this one was up. */
  othersPaid: { id: bigint; amount: bigint }[];
};

const LOOK_EVERY_MS = 4000;
const LOOK_EXPIRED_EVERY_MS = 10_000;
const OFFLINE_AFTER = 2;
/** How long after its last second a ticket is called expired (a payment made at the end, a phone clock that is off). */
const EXPIRY_GRACE_S = 45;
/** Looks, with only one RPC answering, after which its word is taken (with a note). */
const ALONE_AFTER = 8;

const sameRecord = (a: OrderRecord, b: OrderRecord) => a.blockNumber === b.blockNumber && a.amount === b.amount && a.till === b.till && a.seq === b.seq;

/**
 * What the RPCs say about one order: how many answered, how many of them have a record, the record most of those
 * agree on, and the newest block the least advanced of those has (null when it could not be read).
 */
async function ask(clients: ChainClient[], shop: Address, id: bigint): Promise<{ answered: number; found: number; record: OrderRecord | null; agreeing: number; head: bigint | null }> {
  const answers = await Promise.all(
    clients.map((c) =>
      readOrder(c, shop, id).then(
        async (o) => ({ ok: true as const, order: o, head: o ? await Promise.resolve().then(() => c.getBlockNumber()).catch(() => null) : null }),
        () => ({ ok: false as const, order: null, head: null }),
      ),
    ),
  );
  const found = answers.flatMap((a) => (a.ok && a.order ? [{ order: a.order, head: a.head }] : []));
  let record: OrderRecord | null = null;
  let agreeing = 0;
  for (const o of found) {
    const n = found.filter((x) => sameRecord(x.order, o.order)).length;
    if (n > agreeing) {
      record = o.order;
      agreeing = n;
    }
  }
  const heads = record ? found.filter((x) => sameRecord(x.order, record!)).map((x) => x.head) : [];
  const head = heads.length && heads.every((h): h is bigint => h !== null) ? heads.reduce((a, b) => (b < a ? b : a)) : null;
  return { answered: answers.filter((a) => a.ok).length, found: found.length, record, agreeing, head };
}

/** How long a register keeps looking at an order after it is paid, to see that it stays paid (audit L20). */
const KEEP_WATCH_MS = 120_000;

/**
 * Looks at the shop's contract every few seconds for one order, for as
 * long as the screen is up. An order counts as paid when
 *   - it is in the contract's own record (so it is in a block),
 *   - two RPCs say the same, where the network has more than one (one RPC
 *     alone cannot make the register say 「受け取りました」; if the others
 *     stay silent for half a minute its word is taken, and marked), and
 *   - the record is for this ticket's amount and till. The order number is
 *     the shop's, not the till's: someone holding another till's key could
 *     put a payment of nearly nothing under this number, and that must not
 *     pass for this order.
 *
 * Tickets made earlier at this register (`others`) can still be paid until
 * their time is up; they are looked at too, so that a customer who paid an
 * earlier QR is not asked to pay again.
 */
export function useOrderWatch(network: Network | null, shop: Address | undefined, current: Issued | null, others: Issued[]): OrderWatch {
  const key = network && shop && current ? `${network.id}:${shop}:${current.id}` : null;
  const [seen, setSeen] = useState<{ key: string; watch: Omit<OrderWatch, 'offline'>; misses: number } | null>(null);
  const earlier = useRef(others);
  useEffect(() => {
    earlier.current = others;
  });

  useEffect(() => {
    if (!key || !network || !shop || !current) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let misses = 0;
    let alone = 0;
    const othersPaid = new Map<bigint, bigint>();
    const clients = opinions(network);
    const main = getClient(network.id);
    const need = confirmationsFor(network.id);
    // Once paid: the record it was paid by, and until when it is looked at again.
    let settled: { order: OrderRecord; paid: PaidLog | null; single: boolean; until: number } | null = null;
    let gone = false;
    const look = async () => {
      let phase: OrderWatch['phase'] = 'waiting';
      let order: OrderRecord | null = null;
      let paid: PaidLog | null = null;
      let single = false;
      let confirmations: OrderWatch['confirmations'] = null;
      const said = await ask(clients, shop, current.id);
      const needed = Math.min(2, clients.length);
      if (said.answered === 0) misses += 1;
      else {
        misses = 0;
        if (!said.record) {
          alone = 0;
          if (Date.now() / 1000 > current.deadline + EXPIRY_GRACE_S) phase = 'expired';
        } else {
          order = said.record;
          // Silent RPCs are waited for; one that answers "not paid" is never overruled by waiting.
          const othersSilent = said.answered === 1 && clients.length > 1;
          alone = othersSilent ? alone + 1 : 0;
          const sure = said.agreeing >= needed || (othersSilent && alone >= ALONE_AFTER);
          const have = said.head === null ? 0 : confirmationsOf(order.blockNumber, said.head);
          if (!sure) phase = 'checking';
          else if (order.amount !== current.amount || order.till !== current.till) phase = 'mismatch';
          else if (have < need) {
            // In a block, but not yet under enough of them (audit L20).
            phase = 'checking';
            confirmations = { have, need };
          } else {
            phase = 'paid';
            single = said.agreeing < needed;
            // Who paid is in the payment's own record; the register can do without it.
            paid = settled?.paid ?? (await readPaid(main, shop, order.blockNumber, order.blockNumber).catch(() => [])).find((p) => p.id === current.id) ?? null;
          }
        }
      }
      // Paid stays paid on the screen; a record that went away or changed after it is said in red (audit L20).
      if (settled) {
        const answeredEnough = said.answered >= needed;
        if (answeredEnough && said.found === 0) gone = true;
        phase = 'paid';
        order = settled.order;
        paid = settled.paid;
        single = settled.single;
        confirmations = null;
      } else if (phase === 'paid' && order) settled = { order, paid, single, until: Date.now() + KEEP_WATCH_MS };
      // Earlier tickets, by the same agreement: paid for what they said, at this till, they are payments already made.
      const nowS = Date.now() / 1000;
      await Promise.all(
        earlier.current
          .filter((t) => t.id !== current.id && !othersPaid.has(t.id) && nowS < t.deadline + 3600)
          .map(async (t) => {
            const o = await ask(clients, shop, t.id);
            if (o.record && o.agreeing >= needed && o.record.amount === t.amount && o.record.till === t.till) othersPaid.set(t.id, o.record.amount);
          }),
      );
      if (!live) return;
      setSeen({ key, watch: { phase, order, paid, single, confirmations, gone, othersPaid: [...othersPaid].map(([id, amount]) => ({ id, amount })) }, misses });
      const keepLooking = phase === 'paid' ? !!settled && !gone && Date.now() < settled.until : phase !== 'mismatch';
      if (keepLooking) timer = setTimeout(() => void look(), phase === 'expired' ? LOOK_EXPIRED_EVERY_MS : LOOK_EVERY_MS);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` stands for the network, the shop and the order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const mine = seen && seen.key === key ? seen : null;
  return { ...(mine?.watch ?? { phase: 'waiting', order: null, paid: null, single: false, confirmations: null, gone: false, othersPaid: [] }), offline: (mine?.misses ?? 0) >= OFFLINE_AFTER };
}

/**
 * Why no QR could be made for an order: this phone has no till key for the shop, the chain's clock
 * could not be read, or it is far ahead of the phone's.
 */
export class OrderNotMade extends Error {
  constructor(readonly reason: 'key' | 'offline' | 'clock') {
    super(reason === 'key' ? 'No till key on this phone.' : reason === 'clock' ? 'The clocks are far apart.' : 'The chain could not be asked.');
  }
}

/**
 * Makes the QR text for one order: a ticket, signed with this phone's till
 * key for the shop. The ticket's ten minutes start from the phone's clock,
 * held to the chain's (ticketStart, audit L21): without the chain's clock
 * no ticket is made.
 */
export async function makeOrder(p: { entryId: string; network: Network; shop: Address; till: number; token: Address | null; amount: bigint; uses: Use[]; payer?: Address | null }): Promise<PayPayload & { text: string }> {
  let start: number;
  try {
    const block = await getClient(p.network.id).getBlock({ blockTag: 'latest' });
    start = ticketStart(Number(block.timestamp), Date.now() / 1000);
  } catch (e) {
    throw new OrderNotMade(e instanceof ClocksApart ? 'clock' : 'offline');
  }
  const ticket = newTicket({ till: p.till, token: p.token, amount: p.amount, uses: p.uses, now: start, payer: p.payer });
  const chainId = p.network.chain.id;
  const signature = await withTillKey(p.entryId, (key) => signTicket(key, chainId, p.shop, ticket)).catch(() => {
    throw new OrderNotMade('key');
  });
  const payload = { chainId, shop: p.shop, ticket, signature };
  return { kind: 'pay', ...payload, text: encodePay(payload) };
}

/** A tiny store kept in memory, for one thing handed from a screen to the next. */
export function handoff<T>() {
  let value: T | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T | null) {
      value = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

/** The order the scanner read, on its way to the payment screen. */
export const shopPayDraft = handoff<PayPayload>();
export function useShopPayDraft(): PayPayload | null {
  return useSyncExternalStore(shopPayDraft.subscribe, shopPayDraft.get, shopPayDraft.get);
}

/**
 * What a screen asked the scanner for, and what the scanner read for it:
 * a staff phone's signing address (for the owner), a shop to join (for a
 * staff phone), or an address to hand a coupon to.
 */
export type ScanWant = 'till' | 'join' | 'address' | 'signed';
/** `signed`: a customer's answer to the register's 「手数料はお店」 QR (docs/EIP7702.md §8), as read, not yet checked against the chain. */
export type ScanResult = TillPayload | JoinPayload | { kind: 'address'; address: Address } | { kind: 'signed'; answer: SponsoredAnswer };
export const scanResult = handoff<ScanResult>();
export function useScanResult(): ScanResult | null {
  return useSyncExternalStore(scanResult.subscribe, scanResult.get, scanResult.get);
}

/** The address this phone signs a shop's tickets as. `undefined` while it is being read; null when it has no key for the shop. */
export function useTillAddress(entryId: string | null | undefined): Address | null | undefined {
  const [got, setGot] = useState<{ id: string; address: Address | null } | null>(null);
  useEffect(() => {
    if (!entryId) return;
    let on = true;
    tillAddressOf(entryId).then(
      (address) => on && setGot({ id: entryId, address }),
      () => on && setGot({ id: entryId, address: null }),
    );
    return () => {
      on = false;
    };
  }, [entryId]);
  return got && got.id === entryId ? got.address : undefined;
}

/**
 * Whether this phone can ring up orders for a contract shop right now.
 * `unregistered`: the contract does not list this phone's signing address
 * under its till number, so customers' wallets would refuse its QR codes.
 */
export type TillStatus = 'loading' | 'ok' | 'offline' | 'split' | 'unverified' | 'owner-changed' | 'payout-changed' | 'unconfirmed' | 'unregistered' | 'closed';

/**
 * Who the chain says owns the shop, or where its money goes, when that is not what this phone agreed to (audit
 * R2-L15). `unconfirmed`: a shop saved before these were kept has nothing to compare with; its owner and payout as the
 * chain says them now wait for the owner to look, as a change does.
 */
export type ShopChange = { kind: 'owner-changed' | 'payout-changed'; was: Address; now: Address } | { kind: 'unconfirmed'; owner: Address; payout: Address };

export function shopChange(chain: ShopOnChain | null | undefined, agreed: { owner?: Address; payout?: Address } | undefined): ShopChange | null {
  if (!chain || !agreed) return null;
  if (agreed.owner && chain.owner.toLowerCase() !== agreed.owner.toLowerCase()) return { kind: 'owner-changed', was: agreed.owner, now: chain.owner };
  if (agreed.payout && chain.payout.toLowerCase() !== agreed.payout.toLowerCase()) return { kind: 'payout-changed', was: agreed.payout, now: chain.payout };
  if (!agreed.owner || !agreed.payout) return { kind: 'unconfirmed', owner: chain.owner, payout: chain.payout };
  return null;
}

/** What this phone keeps once the owner has taken a change (or the owner and payout of an older shop) as right. */
export function agreedAfter(change: ShopChange): { owner?: Address; payout?: Address } {
  if (change.kind === 'unconfirmed') return { owner: change.owner, payout: change.payout };
  return change.kind === 'payout-changed' ? { payout: change.now } : { owner: change.now };
}

/**
 * Whether this phone can ring up for the shop. `agreed`: the owner and payout this phone agreed to (what the shop
 * keeps); when the chain says another, or the shop keeps none, no order is taken until the owner has looked (audit
 * R2-L15).
 */
export function tillStatus(view: ChainRead<ShopView>, till: number, mine: Address | null | undefined, agreed: { owner?: Address; payout?: Address }): TillStatus {
  if (!view.data) return view.status === 'error' ? 'offline' : 'loading';
  if (view.data.split) return 'split';
  if (!view.data.verified || !view.data.shop) return 'unverified';
  const change = shopChange(view.data.shop, agreed);
  if (change) return change.kind;
  if (mine === undefined) return 'loading';
  const registered = view.data.shop.tills.find((x) => x.till === till)?.signer;
  if (!mine || !registered || registered.toLowerCase() !== mine.toLowerCase()) return 'unregistered';
  return view.data.shop.closed ? 'closed' : 'ok';
}

export const TILL_STATUS_TEXT: Record<Exclude<TillStatus, 'ok' | 'loading'>, string> = {
  offline: msg('ネットワークにつながらないので、お店のコントラクトを確かめられません。'),
  split: msg('接続先（RPC）によって、お店のコントラクトについての答えがちがいます。確かめられないので、会計を止めました。'),
  unverified: msg('このお店のコントラクトが、本物かどうか確かめられませんでした。会計はできません。作りかけのお店は、お店の設定の「お店のコントラクト」から、チェーンに置けます。'),
  'owner-changed': msg('このお店の持ち主が、この端末が知っているアカウントから変わっています。会計を止めました。'),
  'payout-changed': msg('お店のお金の届け先が、この端末が知っているアドレスから変わっています。会計を止めました。'),
  unconfirmed: msg('この端末は、このお店の持ち主とお金の届け先を、まだ確かめていません。確かめるまで、会計を止めます。'),
  unregistered: msg('この端末は、お店の端末として登録されていません。持ち主の端末で、登録してください。'),
  closed: msg('お店を閉じています。お店のコントラクトの画面で開けると、会計ができます。'),
};

/**
 * Whether the chain names another menu than the one this staff phone took in (audit L22): another version, or, where
 * the phone kept it, another hash. The owner's own phone is where the menu is made: it is never due.
 */
export function menuDue(contract: ShopContract | undefined, onChain: ShopOnChain | null | undefined): boolean {
  if (contract?.role !== 'staff' || !onChain || onChain.menu.version === 0) return false;
  if (onChain.menu.version !== (contract.menuVersion ?? 0)) return true;
  return !!contract.menuHash && contract.menuHash.toLowerCase() !== onChain.menu.hash.toLowerCase();
}

/** A published menu read and checked, waiting for staff to look at what it changes. `take` keeps this one (not a later one). */
export type MenuOffer = { version: number; hash: Hex; menu: PublishedMenu; changes: MenuChanges; take: () => boolean };

/**
 * `none`: nothing is due. `reading`: the new menu is being read. `unreadable`: it could not be read, or is not a menu.
 * `due`: it was read; the register rings up again once staff have taken it. Until then the old menu is not used
 * either.
 */
export type MenuUpdate = { phase: 'none' } | { phase: 'reading' } | { phase: 'unreadable'; retry: () => void } | ({ phase: 'due' } & MenuOffer);

/**
 * A staff phone follows the menu its owner published, but only after staff have seen what it changes and taken it
 * (audit L22): when the contract names another menu than this phone holds, it is read (from the one block the
 * contract names, believed only when it hashes to what the contract remembers) and offered with its changes. Nothing
 * is written until `take`. `onTaken`: the lines of the new menu are numbered afresh, so an order rung up from the old
 * one is dropped.
 */
export function useMenuUpdate(entryId: string | undefined, shop: Shop | null, network: Network | null, onChain: ShopOnChain | null | undefined, onTaken?: () => void): MenuUpdate {
  const contract = shop?.contract;
  const due = !!entryId && !!network && !!onChain && menuDue(contract, onChain);
  const key = due && onChain ? `${entryId}:${onChain.menu.version}:${onChain.menu.hash.toLowerCase()}` : null;
  const [turn, setTurn] = useState(0);
  const [got, setGot] = useState<{ key: string; turn: number; menu: PublishedMenu | null } | null>(null);
  useEffect(() => {
    if (!key || !network || !contract || !onChain) return;
    let on = true;
    readMenuBytes(getClient(network.id), contract.address, onChain.menu).then(
      (data) => on && setGot({ key, turn, menu: data ? decodeMenu(data) : null }),
      () => on && setGot({ key, turn, menu: null }),
    );
    return () => {
      on = false;
    };
    // `key` stands for the shop, the version and the hash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, turn]);
  const taken = useRef(onTaken);
  useEffect(() => {
    taken.current = onTaken;
  });

  if (!key || !onChain || !shop || !contract || !entryId) return { phase: 'none' };
  const mine = got && got.key === key && got.turn === turn ? got : null;
  if (!mine) return { phase: 'reading' };
  if (!mine.menu) return { phase: 'unreadable', retry: () => setTurn((n) => n + 1) };
  const menu = mine.menu;
  const version = onChain.menu.version;
  const hash = onChain.menu.hash.toLowerCase() as Hex;
  return {
    phase: 'due',
    version,
    hash,
    menu,
    changes: menuChanges({ items: shop.items, offs: contract.offs ?? {} }, menu),
    take: () => {
      try {
        getShopsStore().update((l) => replaceShop(l, entryId, (s) => editContract(replaceMenu(s, menu.items), { menuVersion: version, menuHash: hash, offs: menu.offs }), Date.now()));
      } catch {
        // The shop is gone from this phone, or the menu no longer fits: nothing was taken.
        return false;
      }
      taken.current?.();
      return true;
    },
  };
}

/** Takes what the scanner read for this screen, once, when it is the kind the screen asked for. */
export function useScanned<K extends ScanResult['kind']>(kind: K, take: (result: Extract<ScanResult, { kind: K }>) => void): void {
  const handler = useRef(take);
  useEffect(() => {
    handler.current = take;
  });
  useEffect(
    () =>
      scanResult.subscribe(() => {
        const r = scanResult.get();
        if (!r || r.kind !== kind) return;
        scanResult.set(null);
        handler.current(r as Extract<ScanResult, { kind: K }>);
      }),
    [kind],
  );
}
