import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Address, Hex } from 'viem';

import type { Network } from '@/core/chain/networks';
import { isCancel } from '@/core/activity/activity';
import { setOwnShopCheck } from '@/core/decode/decode';
import { monotonicNow } from '@/core/guard/clock';
import { factoryFor } from '@/core/shop/contract/chain';
import { findShop, tokenKey, type Cart, type Shop, type ShopEntry } from '@/core/shop/shop';
import { confirmationsFor } from '@/core/shop/confirmations';
import { broughtBy, CoinNotCheckable, lookAgain, lookForMore, READ_ON_MS, startWatch, type Incoming, type WatchTarget } from '@/core/shop/watch';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { msg } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { useSetting } from '@/store/settings';

import { getActivityStore } from './activityStore';
import { appDriver } from './appDriver';
import { networkOfChain } from './extensionState';
import { SHOP, SHOP_CONTRACT } from './features';
import { whenLocked } from './lockSignal';
import type { Issued } from './shopChain';
import { opinions } from './opinions';
import { askCame } from './outcome';
import { getShopsStore } from './protectedStores';
import { setRegisterHeld } from './registerHeld';
import { comingBefore, gaveUp, hashesOf, mayBeIn, payKey, registerOrder, sentBefore, sentFor, takenBefore, useRegisterOrder, type RegisterOrder } from './registerOrder';
import { allTokens } from './tokenState';

/**
 * Whether the 「お店」 tab and the register exist: with the feature on and
 * the option turned on in Settings. With the feature off, the setting is
 * not read.
 */
function useShopOptionOn(): boolean {
  return useSetting('shop')[0];
}
export const useShopOption: () => boolean = SHOP ? useShopOptionOn : () => false;

// A site's call to a shop of this wallet's is red, and always asks (audit L17). Read when a request comes, from the
// list as it is then; any contract shop on the list counts, whichever chain and whoever's phone it is.
if (SHOP_CONTRACT) {
  setOwnShopCheck((to) => {
    const at = to.toLowerCase();
    return getShopsStore()
      .get()
      .some((e) => e.shop.contract?.address.toLowerCase() === at);
  });
}

/**
 * Whether a held register may show the screen at `segments` (audit I1): this shop's register and its payment
 * screen, and the scanner they open. Not the settings, making a register or joining a shop, whatever link asks.
 */
export function heldMayShow(segments: readonly string[], id: string | string[] | undefined, shopId: string | null): boolean {
  if (segments[0] === 'scan') return true;
  if (segments[0] !== 'register' || !shopId || id !== shopId) return false;
  const screen = segments[1];
  return screen === undefined || screen === 'index' || screen === 'pay';
}

/** The owner's shops, newest first. */
export function useShops(): ShopEntry[] {
  return useJsonStore(getShopsStore());
}

/** One of the owner's shops, or null when there is none with this id. */
export function useShop(id: string | null | undefined): Shop | null {
  return findShop(useShops(), id)?.shop ?? null;
}

/**
 * A shop with what it names found in the wallet: its network, the token it is paid in, and its coupon.
 * `tokens` is every token it takes, the main one first; a further token the wallet no longer lists is
 * left out (it cannot be rung up, and the settings say so).
 */
export type ShopParts = { network: Network; token: Token; tokens: Token[]; coupon: { token: Token; amount: bigint } | null };
export type ShopProblem = 'network' | 'token' | 'coupon' | 'contract' | 'tampered';

const sameAddress = (a: string | null | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();

/**
 * A shop is only run with tokens the wallet lists: their symbols, decimals
 * and 送金認証の設定 come from there, not from the shop's data.
 */
export function shopParts(shop: Shop): { ok: true; parts: ShopParts } | { ok: false; problem: ShopProblem } {
  const network = networkOfChain(shop.chainId);
  if (!network) return { ok: false, problem: 'network' };
  if (shop.contract) {
    // Contract shops only where this build has them, and where the chain has a factory to check them against.
    if (!SHOP_CONTRACT || !factoryFor(shop.chainId)) return { ok: false, problem: 'contract' };
    // A list that was edited outside the app could name another contract: nothing is taken through it until the owner has looked.
    if (getShopsStore().tampered()) return { ok: false, problem: 'tampered' };
  }
  const tokens = allTokens(network.id);
  const token = shop.token === null ? nativeToken(network.id) : tokens.find((t) => sameAddress(t.address, shop.token!));
  if (!token) return { ok: false, problem: 'token' };
  const further = (shop.more ?? []).flatMap((m) => {
    const found = m === null ? nativeToken(network.id) : tokens.find((t) => sameAddress(t.address, m));
    return found ? [found] : [];
  });
  const all = [token, ...further];
  if (!shop.coupon) return { ok: true, parts: { network, token, tokens: all, coupon: null } };
  const couponToken = tokens.find((t) => sameAddress(t.address, shop.coupon!.token));
  if (!couponToken) return { ok: false, problem: 'coupon' };
  return { ok: true, parts: { network, token, tokens: all, coupon: { token: couponToken, amount: BigInt(shop.coupon.amount) } } };
}

/** The token an order is rung up in: the one chosen at the register when the shop still takes it, else the main one. */
export function orderToken(parts: ShopParts, chosen: string | null | undefined): Token {
  return (chosen ? parts.tokens.find((t) => tokenKey(t.address) === chosen) : undefined) ?? parts.token;
}

export const SHOP_PROBLEM_TEXT: Record<ShopProblem, string> = {
  network: msg('このネットワークが、ウォレットにありません。'),
  token: msg('受け取るトークンが、ウォレットのトークンにありません。設定で選び直してください。'),
  coupon: msg('クーポンのトークンが、ウォレットのトークンにありません。設定で選び直してください。'),
  contract: msg('このお店のコントラクトは、このアプリのこのネットワークでは使えません。'),
  tampered: msg('お店の設定が、アプリの外で書き換えられたようです。お店の設定で、コントラクトのアドレスを確かめてから、保存し直してください。'),
};

/** What a held register says when something other than its own button tries to leave it. */
export const HELD_TEXT = msg('右上の「レジを閉じる」から閉じてください');

/**
 * The register while it is open. Memory only: which shop's it is, what is
 * being rung up, and whether the register is held (it can then only be left after Face ID or
 * the PIN). A restart of the app begins at the lock screen, which asks for
 * the same thing.
 */
export type ShopSession = {
  shopId: string | null;
  cart: Cart;
  /** レジ: which of the shop's tokens this order is rung up in (`tokenKey`); null is the main one. */
  token: string | null;
  /** コントラクトの形: how many coupons of each kind the customer hands in with this order, by the kind's number. */
  uses: Record<string, number>;
  /**
   * コントラクトの形: the tickets this register has made that may still be paid. A QR that was
   * shown can be paid until its time is up, whatever the register has gone on to since; they are
   * kept so that such a payment is seen (wallet/shopChain.ts).
   */
  issued: (Issued & { order: number })[];
  /** Which order the register is on: it goes up with 「つぎの会計へ」. A ticket belongs to the order it was made for. */
  orderNo: number;
  held: boolean;
};

const NO_USES: Record<string, number> = {};
const NONE_ISSUED: (Issued & { order: number })[] = [];
const CLOSED: ShopSession = { shopId: null, cart: {}, token: null, uses: NO_USES, issued: NONE_ISSUED, orderNo: 0, held: false };
let session: ShopSession = CLOSED;
const listeners = new Set<() => void>();
const set = (next: ShopSession) => {
  session = next;
  setRegisterHeld(next.held);
  listeners.forEach((l) => l());
};

/**
 * The register through the app's lock (owner's decision, 2026-12-15). The lock still drops every screen of the
 * wallet, the register's too, and nothing of it is drawn or read until the wallet is unlocked. But the register is
 * not closed: its order stays, and after the unlock the app goes back to it, to the payment screen when that was up,
 * whose watch goes on from the block it had read up to, so that a payment made meanwhile is shown. Memory only.
 *
 * `payAt`: the payment screen's params while it is up. `away`: the register the lock dropped, until the app has gone
 * back to it. `payAgain`: the payment screen to open again over it. What was found and sent for the order is kept
 * apart from the screens, lock or not (registerOrder).
 *
 * The lock may come more than once before the unlock (left and come back with 「すぐ」, or away again from the lock
 * screen): the payment screen it dropped first is still the one to go back to.
 */
type PayParams = Record<string, string>;
let payAt: PayParams | null = null;
let away: { shopId: string; pay: PayParams | null } | null = null;
let payAgain: { shopId: string; pay: PayParams } | null = null;

whenLocked(() => {
  const { shopId } = session;
  if (!shopId) return;
  // Locked again with no payment screen up: the one an earlier lock dropped, not gone back to yet, is not forgotten.
  const pending = (x: { shopId: string; pay: PayParams | null } | null) => (x?.shopId === shopId ? x.pay : null);
  away = { shopId, pay: payAt ?? pending(away) ?? pending(payAgain) };
});

export const shopSession = {
  get: () => session,
  /** Opening a shop's register: a locked shop is held from here on. Another shop's order is not carried over. */
  open(shopId: string, shop: Shop) {
    if (session.shopId !== shopId) registerOrder.forget();
    if (session.shopId !== shopId) set({ shopId, cart: {}, token: null, uses: NO_USES, issued: NONE_ISSUED, orderNo: 0, held: shop.locked });
    else if (session.held !== shop.locked) set({ ...session, held: shop.locked });
  },
  setCart(cart: Cart) {
    // Emptied by hand: as 「会計をやり直す」.
    if (!Object.keys(cart).length) registerOrder.end();
    set({ ...session, cart });
  },
  /** The customer pays in another of the shop's tokens. The order stays as it is; its total is worked out again. */
  setToken(token: string | null) {
    if (session.token !== token) set({ ...session, token });
  },
  setUses(uses: Record<string, number>) {
    set({ ...session, uses });
  },
  /** The order is rung up afresh, with nothing in it and no coupons handed in (the same customer, starting over). */
  clearCart() {
    registerOrder.end();
    if (Object.keys(session.cart).length || Object.keys(session.uses).length) set({ ...session, cart: {}, uses: NO_USES });
  },
  /** The order is finished: the next one is another customer's. Tickets made so far belong to orders before it. */
  nextOrder() {
    registerOrder.end();
    set({ ...session, cart: {}, uses: NO_USES, orderNo: session.orderNo + 1 });
  },
  /** A ticket was made and shown. Ones whose time ran out an hour ago are let go. */
  issue(ticket: Issued) {
    const now = Date.now() / 1000;
    set({ ...session, issued: [...session.issued.filter((t) => t.id !== ticket.id && now < t.deadline + 3600), { ...ticket, order: session.orderNo }] });
  },
  /** These tickets are done with (paid and taken note of): they are not looked at again. */
  settle(ids: bigint[]) {
    if (session.issued.some((t) => ids.includes(t.id))) set({ ...session, issued: session.issued.filter((t) => !ids.includes(t.id)) });
  },
  /** Leaving the register (after the owner has confirmed, when it was held). */
  close() {
    away = null;
    payAgain = null;
    payAt = null;
    registerOrder.forget();
    set(CLOSED);
  },
  /** Whether the app's lock dropped the register, which is then kept for after the unlock. */
  isAway(): boolean {
    return away !== null && away.shopId === session.shopId;
  },
  /**
   * After the unlock: the shop whose register to go back to, once (null when there is none). The payment screen that
   * was up is opened again by the register (`takePayAgain`).
   */
  comeBack(): string | null {
    const was = away;
    away = null;
    if (!was || was.shopId !== session.shopId) return null;
    payAgain = was.pay ? { shopId: was.shopId, pay: was.pay } : null;
    return was.shopId;
  },
  /** The payment screen to open again over this shop's register after the unlock, once. */
  takePayAgain(shopId: string): PayParams | null {
    const was = payAgain;
    payAgain = null;
    return was && was.shopId === shopId ? was.pay : null;
  },
  /** The payment screen says where it is while it is up (null as it goes). */
  payScreen(params: PayParams | null) {
    payAt = params;
  },
  /** Where the payment screen is while it is up, when it is this register's (audit A4-L81). */
  payUp(): PayParams | null {
    return payAt && payAt.id === session.shopId ? payAt : null;
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useShopSession(): ShopSession {
  return useSyncExternalStore(shopSession.subscribe, shopSession.get, shopSession.get);
}

export type PaymentWatch = {
  /**
   * `starting`: the first look has not come back yet. `confirming`: a payment went through, but is not yet in enough
   * blocks (audit H4, L12). `no-coin`: the shop's address has code, so a payment in the coin cannot be checked there.
   */
  phase: 'starting' | 'waiting' | 'confirming' | 'found' | 'no-coin';
  found: Incoming | null;
  /** While `confirming`: how many blocks the payment is in, and how many it must be in (provisional, D92). */
  confirmations: { have: number; need: number } | null;
  /** After `found`, the payment went away: the register says so. */
  gone: boolean;
  /** The network has one RPC: what it says is not checked against another. */
  single: boolean;
  others: Incoming[];
  /** What the register had sent for another order, and came (audit A4 C276): not this order's payment. `token`: when it may be another. */
  earlier: (Incoming | { amount: bigint; token: Token })[];
  /** What it had sent for another order, and may still come (audit A4 J23). */
  coming: { amount: bigint; token: Token }[];
  /** After `found`: the same amount came again (audit A4 C277). */
  again: Incoming[];
  /** The chain has not answered the last few times. Looking goes on. */
  offline: boolean;
};

const LOOK_EVERY_MS = 4000;
const OFFLINE_AFTER = 2;

/**
 * The payments already taken for an order, by network and receiving address: each transaction with the block hash of
 * its receipt then, newest last. One payment pays one order, even when a later watch reads its block again, after a
 * restart of the app too (audit A2-L60). The same transaction in another block (a local chain started afresh) is not
 * the one that was taken. Only public hashes are kept, the newest MAX_TAKEN of an address.
 */
const TAKEN_KEY = 'shopTaken.v1';
const MAX_TAKEN = 200;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const TAKEN_AT = /:0x[0-9a-f]{40}$/;
let taken: Map<string, Map<Hex, Hex>> | null = null;

function loadTaken(): Map<string, Map<Hex, Hex>> {
  if (taken) return taken;
  taken = new Map();
  try {
    const raw: unknown = JSON.parse(appDriver().get(TAKEN_KEY) ?? '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [at, list] of Object.entries(raw)) {
        if (!TAKEN_AT.test(at) || !Array.isArray(list)) continue;
        // Only pairs of 32-byte hashes: anything else is dropped.
        const pairs = list.filter((p): p is [string, string] => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'string' && HASH.test(x)));
        if (pairs.length) taken.set(at, new Map(pairs.slice(-MAX_TAKEN).map(([tx, block]) => [tx.toLowerCase() as Hex, block.toLowerCase() as Hex])));
      }
    }
  } catch {
    // Nothing kept that can be read: as after a fresh install.
  }
  for (const at of taken.values()) takenBefore(at.keys());
  return taken;
}

function saveTaken(): void {
  try {
    const all = [...loadTaken()].filter(([, at]) => at.size > 0).map(([key, at]) => [key, [...at]]);
    appDriver().set(TAKEN_KEY, JSON.stringify(Object.fromEntries(all)));
  } catch {
    // Kept for this run of the app only.
  }
}

/** The payments taken at an address on a network; what the app keeps is read the first time. */
function takenAt(networkId: string, to: Address): Map<Hex, Hex> {
  const all = loadTaken();
  const key = `${networkId}:${to.toLowerCase()}`;
  let at = all.get(key);
  if (!at) all.set(key, (at = new Map()));
  return at;
}

/** A payment was taken for an order: kept, newest last, and saved. */
function markTaken(at: Map<Hex, Hex>, tx: Hex, block: Hex): void {
  const key = tx.toLowerCase() as Hex;
  const value = block.toLowerCase() as Hex;
  if (at.get(key) === value) return;
  at.delete(key);
  at.set(key, value);
  while (at.size > MAX_TAKEN) at.delete(at.keys().next().value!);
  saveTaken();
}

/** For tests: forgets every payment taken so far, here and in what the app keeps. */
export function forgetTakenPayments(): void {
  taken = new Map();
  saveTaken();
}

/** For tests: as after the app was closed and opened again (what was taken is read anew). */
export function reopenTakenPayments(): void {
  taken = null;
}

/**
 * The transactions the register sent from this address for other orders than `order`, by every hash they were ever
 * signed under (again after five minutes, or faster from the history): never the payment of `order` (audit A4 C276).
 * By the list of transactions, which outlives the app being closed; there is no order from before that, so then it is
 * every one of them.
 */
function sentForOthers(order: RegisterOrder, networkId: string, from: Address): Set<Hex> {
  const theirs = getActivityStore()
    .get()
    .filter((r) => r.kind === 'shop' && r.network === networkId && r.from.toLowerCase() === from.toLowerCase() && !sentFor(order, r));
  return new Set(theirs.flatMap((r) => r.hashes.map((h) => h.toLowerCase() as Hex)));
}

/**
 * Looks at the chain every few seconds for the payment of the order on screen, for as long as the screen is up,
 * through each RPC of the network as an opinion of its own (watch.ts says when a transfer is the payment). Each look
 * goes on from what the order has, and what it finds is written into the order (registerOrder), so that nothing is lost
 * when the screen goes. After the payment was found it is looked at for two minutes more, and a second one of the same
 * amount looked for, for ten. `amount` null: nothing is watched.
 */
export function usePaymentWatch(network: Network | null, to: Address | undefined, token: Address | null | undefined, amount: bigint | null): PaymentWatch {
  // What earlier orders were paid by is known before the first draw: it is not said to be coming (audit A4-J218).
  useState(loadTaken);
  const order = useRegisterOrder(network && to && token !== undefined && amount ? payKey(network.id, to, token, amount) : null);
  const id = order && !order.ended ? order.id : null;

  useEffect(() => {
    if (!id || !network || !to || token === undefined || !amount) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clients = opinions(network);
    // The payments earlier orders took here: never this one's (audit A2-L60).
    const taken = takenAt(network.id, to);
    /** The order while it is still this one, and not finished. */
    const current = () => {
      const o = registerOrder.get();
      return o?.id === id && !o.ended ? o : null;
    };
    const look = async () => {
      const o = current();
      if (!o) return;
      let was = o.watch;
      let state = was?.state ?? null;
      let misses = 0;
      const asked = monotonicNow().ms;
      let noCoin = false;
      try {
        const target: WatchTarget = { token, to, amount, need: confirmationsFor(network.id), taken, notMine: sentForOthers(o, network.id, to), own: o.sent.flatMap(hashesOf) };
        // Timed by the clock that setting the phone's does not move (audit A4-J188).
        if (state) {
          state = await lookAgain(clients, target, state, asked);
          if (state.found) state = await lookForMore(clients, target, state, asked);
        } else {
          state = await startWatch(clients, target);
          // Begun: the QR and ② are up from here on, and do not wait for what came of orders before (audit A4-J203).
          if (current()?.watch === was) {
            registerOrder.update(id, { watch: { state, misses, noCoin, single: clients.length < 2, before: was?.before, read: asked } });
            was = registerOrder.get()!.watch;
          }
        }
      } catch (e) {
        if (e instanceof CoinNotCheckable) noCoin = true;
        else misses = (was?.misses ?? 0) + 1;
      }
      // What was sent for an order before, and is in a block by now: what it brought is said, also when it went in while
      // no payment screen was up (audit A4 J23), and whatever the list has, which goes by one RPC that may hide its
      // receipt (audit A4-J129). One an order was paid by is no news.
      const before = { ...was?.before };
      const now = current();
      const tokens = allTokens(network.id).flatMap((t) => t.address ?? []);
      await Promise.all(
        (now && !misses ? sentBefore(now) : []).map(async (r) => {
          const hashes = r.state === 'done' ? (r.mined ? [r.mined] : []) : mayBeIn(r) ? r.hashes : [];
          if (!hashes.length || before[r.id] || r.hashes.some((h) => takenAt(r.network, r.from).has(h.toLowerCase() as Hex))) return;
          const said = await Promise.all(hashes.map((hash) => broughtBy(clients, hash, tokens, r.from).then((b) => (Array.isArray(b) ? b.map((x) => ({ ...x, hash })) : b), () => null)));
          const inBlock = said.filter((b) => Array.isArray(b));
          // The list gave it up, enough RPCs say that it is in no block, and, asked after that, that its number was used
          // and still not by it: it brought nothing. (Before that number is used it may be waiting in a pool, and it may
          // get in between two questions: audit A4-J165, A4-J187.)
          if (inBlock.length) before[r.id] = inBlock.flat();
          else if (gaveUp(r) && r.nonce !== undefined && said.every((b) => b === 'none')) {
            const own = r.hashes.filter((h) => !isCancel(r, h));
            if ((await askCame(network, own, () => true, { from: r.from, nonce: r.nonce }, 1)) === false) before[r.id] = [];
          }
        }),
      );
      // Finished meanwhile, or another look was quicker: what this one found is not written down, so it is not marked
      // as taken either, and a later look finds it again (audit A4 C251).
      if (current()?.watch === was) {
        // What was found pays this order only (audit A2-L60).
        if (state?.found?.hash && state.foundBlockHash) markTaken(taken, state.found.hash, state.foundBlockHash);
        for (const x of state?.again ?? []) if (x.hash && x.blockHash) markTaken(taken, x.hash, x.blockHash);
        registerOrder.update(id, { watch: { state, misses, noCoin, single: clients.length < 2, before, read: misses ? was?.read : asked } });
      }
      const watching = state?.found ? !state.gone && !!state.found.hash && monotonicNow().ms - (state.foundAt ?? 0) <= READ_ON_MS : !noCoin;
      if (live && watching) timer = setTimeout(() => void look(), LOOK_EVERY_MS);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `id` stands for the network, the address, the token and the amount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const seen = order?.watch ?? null;
  const state = seen?.state ?? null;
  const came = Object.values(seen?.before ?? {}).flat().filter((x) => !state?.earlier?.some((e) => e.hash?.toLowerCase() === x.hash.toLowerCase()));
  const named = (list: { token: Address; amount: bigint }[]) =>
    list.flatMap((x) => {
      const t = network && allTokens(network.id).find((k) => k.address?.toLowerCase() === x.token.toLowerCase());
      return t ? [{ amount: x.amount, token: t }] : [];
    });
  return {
    phase: seen?.noCoin ? 'no-coin' : state?.found ? 'found' : state?.confirmations ? 'confirming' : state ? 'waiting' : 'starting',
    found: state?.found ?? null,
    confirmations: state?.found ? null : (state?.confirmations ?? null),
    gone: state?.gone ?? false,
    single: seen?.single ?? false,
    others: state?.others ?? [],
    earlier: [...(state?.earlier ?? []), ...named(came)],
    coming: order ? named(comingBefore(order)) : [],
    again: state?.again ?? [],
    offline: (seen?.misses ?? 0) >= OFFLINE_AFTER,
  };
}
