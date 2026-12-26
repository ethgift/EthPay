import { AppState } from 'react-native';
import { keccak256, stringToHex, type Address, type Hex } from 'viem';

import { addTx, bumpFee, cancelsOf, endTx, holdsAuthorization, isCancel, nextToSend, patchTx, paymentOf, functionName, type TxCall, type TxKind, type TxRecord } from '@/core/activity/activity';
import { priced, quoteOld, stillEnough, withinShown, type QuotedAt } from '@/core/chain/feeGuard';
import { carriesAuthorization, carriesOwnAuthorization, type FeeQuote, type TxRequest } from '@/core/chain/fees';
import { findNetwork, isBuiltin, txNetwork, type NetworkId } from '@/core/chain/networks';
import { noReceipt } from '@/core/chain/sendErrors';
import type { Decoded } from '@/core/decode/decode';
import { monotonicNow } from '@/core/guard/clock';
import { setStatus, type SendRecord } from '@/core/history/history';
import { MAY_ARRIVE_MS, paymentIn } from '@/core/sponsored/payment';
import { chainFee } from '@/core/tokens/balances';
import { useJsonStore } from '@/store/jsonStore';

import { callSealed, forgetActivityStore, fromOldPhone, getActivityStore, ownRecord, rawHolds, sealCall } from './activityStore';
import { consume } from './authGate';
import { broadcast, type Broadcast } from './broadcast';
import { getClient, getHistoryStore } from './chainState';
import { guardedQuote, plainSendGas } from './feeQuote';
import { mostSeen, seenBy, type Seen } from './landed';
import { awayCount, awayNow, lockedNow, whenBack, whenLocked } from './lockSignal';
import { COUNT_WAIT_MS, forgetUsed, nonceUsed, resetNonces, within, withNonce } from './nonces';
import { opinions, publicOpinions } from './opinions';
import { settleOutcome } from './outcome';
import { recordSent, signForNonce, spendRows } from './requestFlow';
import { sentAgo } from './registerOrder';
import { release, releaseAll, releaseOwn, reserve, reserveOwn } from './reserved';
import { rpcUrlFor } from './rpcKeys';
import { noteRpcDisagreement } from './rpcTrust';

export { getActivityStore };
export type { Broadcast };

/**
 * The transactions this wallet was asked to send, and the sending of them
 * one at a time (docs/SCREENS.md 3-1, 「進行中」).
 *
 * A transaction a site asked for is not sent while another of the same
 * account is still on its way on that network: it waits here, in the app
 * (発信待ち), and goes out when the one before it is in a block. So at most
 * one is out (発信済) at a time, a waiting one can still be taken back for
 * nothing, and it is signed only when it goes: with the fee of that
 * moment (asked again when it is past what the owner was shown, audit M12)
 * and the number that is then free.
 *
 * What waits is held in memory only. Closing the app drops it (it is then
 * listed as not sent), so nothing approved long ago goes out by surprise
 * the next time the app is opened. A lock does the same (audit A2-L17,
 * D108): what waits then ends 送れず, unsent, and its site is told no. From the owner's yes until it is signed,
 * what it will send or allow counts toward 送金認証の設定 as
 * reserved (reserved.ts, audit M11); then its own history rows take over.
 *
 * While the app is in the background nothing of a site's is signed or sent, nor anything sent again (audit C264): what
 * waits only waits, and goes on once the app is back and has not locked (lockSignal, tellBack).
 *
 * Every transaction the wallet sends goes through here (docs/security/fixes/clock-send.md §4; audit M10, R2-L19):
 * its number is handed out by the one allocator (nonces.ts), and it is signed, then written down (the history for
 * the 24-hour count, and this list with its number, hash and bytes), and only then sent. What an RPC answers to the
 * sending is not taken as "not sent" unless every RPC turned it away for what it is: anything else (a lost answer, a
 * time-out, "nonce too low") may have gone out, and is watched for, with the same bytes sent again now and then.
 * Nothing new is ever signed in its place. The send screen, coupons, contract shops and extensions send at once
 * (with the next number); a site's transaction keeps its turn behind every one of the account's that is out.
 */

/** What signs: the wallet (its key leaves the vault only inside `fn`). */
export type Signing = { withSigningKey<T>(accountId: string, fn: (key: Hex) => Promise<T>): Promise<T> };

type Signer = Signing & {
  /** The account that signs for an address, if it is still in the wallet. */
  accountIdOf(address: Address): string | undefined;
};

/**
 * Asks the owner whether a site's transaction that waited may go with the fee of now (`now`), which is past what
 * they were shown (`shown`) when approving (audit M12). True: sign with `now`.
 */
/**
 * Asks again about a fee that went up. `live`: whether the transaction is still worth asking about (stillWanted), for
 * a question that waits its turn behind another (D103).
 */
export type FeeReconfirm = (p: { shown: FeeQuote; now: FeeQuote; networkId: NetworkId; site: string | null; live: () => boolean }) => Promise<boolean>;

type Held = {
  tx: TxRequest;
  /** The origin of the site that asked: the list keeps its host only, which is not enough to tell two sites apart (audit C287). */
  origin: string | null;
  /**
   * The fee the owner saw when approving. Used when the transaction goes out at once, also when it is only old by then
   * and still enough (feeGuard.stillEnough, audit A4-J194). One that waited, or whose fee is no longer enough, is
   * priced again when it goes (at the same ratio), and asked again when that is past what was shown (audit M12).
   */
  fee: FeeQuote;
  /** When `fee` was worked out: then as shown, or for the question the owner said yes to (audit A4-J196). */
  quotedAt: QuotedAt | undefined;
  /** The ratio to the current price the owner chose on the fee sheet. */
  ratio: number;
  reconfirm: FeeReconfirm | undefined;
  /** See submitTx. */
  look: (() => Promise<boolean>) | undefined;
  waited: boolean;
  decoded: Decoded | undefined;
  resolve(hash: Hex): void;
  reject(e: Error): void;
};

/**
 * Why a transaction that was waiting never went out: taken back, could not be sent, or the wallet locked while it
 * waited (D108; listed 送れず, and its site is told no, as for one taken back).
 */
export class NotSent extends Error {
  constructor(readonly reason: 'cancelled' | 'failed' | 'locked') {
    super(reason === 'cancelled' ? 'Cancelled before it was sent.' : reason === 'locked' ? 'The wallet locked before it was sent.' : 'Could not be sent.');
  }
}

export function useActivity(): TxRecord[] {
  return useJsonStore(getActivityStore());
}

/** Told of every transaction that comes to its end by itself (not one the owner took back while it waited). */
type EndListener = (record: TxRecord) => void;
const endListeners = new Set<EndListener>();
/** Listen for transactions coming to their end: in a block (done, failed, cancelled by its cancel) or given up (lost). */
export function onTxEnded(listener: EndListener): () => void {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}

/**
 * Ends a transaction that is still in progress, and tells the listeners. Nothing happens to one already over.
 * `sole`: 'failed' is one endpoint's word, with no public one to ask (a network the owner added).
 */
function finish(id: string, state: Exclude<TxRecord['state'], 'waiting' | 'sent'>, opts: { mined?: Hex; from?: 'waiting' | 'sent'; quiet?: boolean; patch?: Partial<TxRecord>; sole?: boolean } = {}): void {
  let ended: TxRecord | undefined;
  getActivityStore().update((l) => {
    const now = l.find((x) => x.id === id);
    if (!now || !(now.state === 'waiting' || now.state === 'sent') || (opts.from && now.state !== opts.from)) return l;
    const next = endTx(opts.patch ? patchTx(l, id, opts.patch) : l, id, state, opts.mined);
    ended = next.find((x) => x.id === id);
    return next;
  });
  // Done: one of its own transactions got in and ran. The history's row (kept under the hash it was first sent with)
  // was left 送っています for good when the wait for its receipt was cut off (the app closed, or no receipt within two
  // minutes; device check 2026-12-13). A row still on its way, or one the wait could not settle (unsure), is moved to
  // 送りました. Failed in its block: to 失敗 when a public endpoint says so too, else to 確かめ中 (`sole`; the warning
  // about a second payment stays then) (audit A4-I123). Counted all the same. A row the wait settled otherwise is left
  // as it is. A cancelled one's row, and one of which nothing got in (lost), are left alone too (still counted, the
  // safe side: a coupon looked at again may send its own bytes again, A2-L63); the home list says 取り消し and 送れず
  // for them from this list.
  const became = state === 'done' ? ('confirmed' as const) : state === 'failed' ? (opts.sole ? ('unsure' as const) : ('failed' as const)) : null;
  if (ended && became) {
    const own = new Set(ended.hashes.filter((h) => !isCancel(ended!, h)));
    if (own.size) {
      try {
        getHistoryStore().update((l) => l.map((x) => (own.has(x.hash) && (x.status === 'pending' || x.status === 'unsure') ? { ...x, status: became } : x)));
      } catch {
        // Then the row stays on its way: counted all the same.
      }
    }
  }
  if (!ended || opts.quiet) return;
  for (const listener of [...endListeners]) {
    try {
      listener(ended);
    } catch {
      // A listener's trouble is its own.
    }
  }
}

/**
 * Ends a site's transaction that did not go out, and tells its page why. The page is answered first, and a list that
 * cannot be written (no space left) stops nothing: the record is then still 発信待ち, and is ended by a later look, as
 * nothing holds it any more (audit A4-L40).
 */
function endUnsent(id: string, h: Held | undefined, reason: NotSent['reason'], quiet: boolean): void {
  drop(id);
  h?.reject(new NotSent(reason));
  try {
    finish(id, reason === 'cancelled' ? 'cancelled' : 'lost', { quiet });
  } catch {
    // See above.
  }
}

const held = new Map<string, Held>();
const sending = new Set<string>();
/** One ask at a time (two accounts' transactions can come to their turn together). */
let asking: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = asking.then(fn, fn);
  asking = next.catch(() => undefined);
  return next;
}
let signer: Signer | null = null;
let seq = 0;
/** How many times the wallet has locked in this run (lockSignal). */
let locks = 0;

/** Forgets a transaction held in memory, and what it reserved of the 24-hour amount with it (audit M11). */
function drop(id: string): void {
  held.delete(id);
  release(id);
}

const strings = (f: { gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }) => ({
  gas: f.gas.toString(),
  maxFeePerGas: f.maxFeePerGas.toString(),
  maxPriorityFeePerGas: f.maxPriorityFeePerGas.toString(),
});
const callOf = (tx: TxRequest): TxCall => ({ to: tx.to, value: tx.value.toString(), ...(tx.data ? { data: tx.data } : null) });
const newId = () => `${Date.now().toString(36)}-${(++seq).toString(36)}`;

/**
 * The call kept to send again with a higher fee, when it is the one this app sent for that number and account
 * (audit L30). Null otherwise: then it can still be cancelled, not sent again. Never for one that carries an
 * EIP-7702 authorization: signed again from the call alone, it would go without it (D160).
 */
export function keptCall(r: TxRecord): TxCall | null {
  if (r.state !== 'sent' || r.nonce === undefined || !r.call || r.cancelHash || holdsAuthorization(r)) return null;
  return callSealed(r) ? r.call : null;
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const find = (id: string) => getActivityStore().get().find((x) => x.id === id);

/** When each transaction's bytes were last put out, by record (in memory: after a restart, the first look sends them). */
const pushed = new Map<string, number>();
/** How often the bytes of one that is out are sent again: while no RPC is known to have them, and once one is. */
const PUSH_UNKNOWN_MS = 30_000;
const PUSH_ACCEPTED_MS = 120_000;

/**
 * Ends a site's transaction that waited, unsent, because the wallet locked (audit A2-L17, D108): as closing the app
 * does (afterRestart), it is listed 送れず, with no notice (the owner locked it; the history says so), and the page is
 * told no. Nothing was signed or sent, so nothing is paid.
 */
function endAtLock(id: string, h: Held | undefined): void {
  endUnsent(id, h, 'locked', true);
}

/**
 * The wallet has locked (told at once, before TxRunner takes the signer away): every site transaction that waits ends
 * (endAtLock). One whose turn is under way (being priced, its fee asked about, being signed) ends as that step returns
 * (send), and one handed over after the lock (a Face ID yes heard after it) ends as it is handed over (submitTx).
 */
function lockEndsWaiting(): void {
  locks += 1;
  for (const r of getActivityStore().get()) {
    if (r.state !== 'waiting' || sending.has(r.id)) continue;
    endAtLock(r.id, held.get(r.id));
  }
}
whenLocked(lockEndsWaiting);

/**
 * In the background, or back but not yet decided whether to lock (audit C264). The phone's own word counts too: the
 * background task may run with no screen, and so no WalletProvider to tell.
 */
const inBackground = () => awayNow() || AppState.currentState === 'background';
whenBack(() => pump());

/** The wallet is open (or closed again): only an open one can sign what waits. */
export function setTxSigner(s: Signer | null): void {
  signer = s;
  if (s) pump();
}

/**
 * A transaction the owner has approved. It goes out at once when nothing
 * of this account is on its way, else it waits its turn. `sent` settles
 * when it has really gone out (with its hash), or when it never will.
 */
export function submitTx(p: {
  from: Address;
  networkId: NetworkId;
  tx: TxRequest;
  fee: FeeQuote;
  /** When `fee` was worked out (monotonicNow): older than a minute, it is looked at again before it is signed (audit A4-J175). Not given: just now. */
  quotedAt?: QuotedAt;
  /** The ratio `fee` was priced at (feeGuard.priced): one that waits is priced again at it. 1× when not given. */
  ratio?: number;
  /** How to ask again when the fee has gone up while it waited. Without it, such a transaction is not sent. */
  reconfirm?: FeeReconfirm;
  /**
   * Whether it may still be signed, asked right before that where time has gone by since the owner's yes: it waited behind
   * another, for the app to come back, or for a yes to a higher fee. A site can have its contract do something else by
   * then, or have the transaction in front change it (the owner's decision D8 of 2026-12-24). A no, or no answer, ends it
   * unsent (送れず). Not asked of one that goes at once: the browser has looked just before (web.tsx's lookAgain).
   */
  look?: () => Promise<boolean>;
  decoded: Decoded | undefined;
  site: string | null;
  origin?: string | null;
}): { id: string; waits: boolean; sent: Promise<Hex> } {
  const id = newId();
  // What it will send or allow, counted from this moment on, before the next request is looked at (audit M11): rows
  // without a hash of their own yet. If they cannot be worked out, it is not taken (nothing is held or listed).
  const rows = spendRows({ from: p.from, networkId: p.networkId, decoded: p.decoded }, '0x');
  const waits = getActivityStore()
    .get()
    .some((x) => (x.state === 'sent' || x.state === 'waiting') && x.network === p.networkId && same(x.from, p.from));
  const sent = new Promise<Hex>((resolve, reject) => {
    held.set(id, { tx: p.tx, origin: p.origin ?? null, fee: p.fee, quotedAt: p.quotedAt, ratio: p.ratio ?? 1, reconfirm: p.reconfirm, look: p.look, waited: waits || inBackground(), decoded: p.decoded, resolve, reject });
  });
  reserve(id, rows);
  try {
    getActivityStore().update((l) =>
      addTx(l, { id, network: p.networkId, from: p.from, fn: functionName(p.decoded), site: p.site, at: Date.now(), state: 'waiting', hashes: [], call: callOf(p.tx) }),
    );
  } catch (e) {
    // Not in the list, so not taken: nothing of it stays held or counted.
    drop(id);
    throw e;
  }
  // Handed over after the lock (a Face ID / fingerprint yes heard after it): it ends at once, unsent (D108).
  if (lockedNow()) endAtLock(id, held.get(id));
  else pump();
  return { id, waits, sent };
}

/** Sends every waiting transaction whose turn has come. */
function pump(): void {
  // Also in the moment between the lock and TxRunner taking the signer away (audit A2-L17).
  if (!signer || lockedNow() || inBackground()) return;
  for (const r of nextToSend(getActivityStore().get())) {
    if (sending.has(r.id)) continue;
    const h = held.get(r.id);
    // Gone from memory, or its address was taken out of use (このアドレスを使うのをやめる): it will never go out.
    if (!h || !signer.accountIdOf(r.from)) {
      endUnsent(r.id, h, 'failed', false);
      continue;
    }
    sending.add(r.id);
    void send(r, h).finally(() => {
      sending.delete(r.id);
      pump();
    });
  }
}

async function send(r: TxRecord, h: Held): Promise<void> {
  const s = signer;
  const accountId = s?.accountIdOf(r.from);
  if (!s || !accountId) return;
  // Whether its network is there as its turn starts: removed while the turn is under way, it is taken back (D99).
  const hadNetwork = !!findNetwork(r.network);
  // A lock while its turn is under way ends it, unsent, even if the wallet is open again by the next step (D108).
  const at = locks;
  const lockedSince = () => locks !== at || lockedNow();
  // Taken back while its turn was under way (cancelWaiting, audit A4-I122): it is over in the list, and its page has
  // been told no. Looked at before the owner is asked anything, and once more as it is written down.
  const takenBack = () => held.get(r.id) !== h;
  // The app left while its turn was under way: it only waits, never ends for that (a Face ID or phone PIN screen can
  // be such a leave too), and has its turn again, priced anew, once the app is back (audit C264).
  const left = awayCount();
  const waits = () => {
    h.waited = true;
  };
  const notAway = () => {
    if (inBackground()) throw new Error('In the background.');
  };
  let out: Sent;
  try {
    let fee = h.fee;
    // One that waited its turn is priced again for now, whatever it was shown with. One whose fee is only old keeps it
    // while it is still enough (audit A4-J194); so does one whose question stood open for more than a minute before the
    // yes (audit A4-J196: the price may have gone on rising meanwhile).
    let anew = h.waited;
    let late = h.waited;
    while (anew || quoteOld(h.quotedAt)) {
      // Guarded, at the ratio the owner chose; past what they were shown, asked again with the new fee, and sent only on
      // a yes (audit M12). A no takes it back, as 取り消す would. Its network gone: never priced on another chain, it is
      // not sent (audit A2-M6).
      const quote = await guardedQuote(txNetwork(r.network), h.tx);
      const quotedAt = monotonicNow();
      if (takenBack()) return;
      if (!anew && stillEnough(h.fee, quote, h.ratio)) break;
      anew = false;
      const now = priced(quote, h.ratio);
      fee = now;
      if (withinShown(now, h.fee)) break;
      const ask = h.reconfirm;
      const live = () => stillWanted(r.id);
      const yes = ask ? await inTurn(() => ask({ shown: h.fee, now, networkId: r.network, site: r.site, live })).catch(() => false) : false;
      // Locked while asking, whatever the answer (the lock's no for a sheet, or a Face ID / fingerprint yes heard
      // after the lock): it ends 送れず, unsent, as every site transaction that waits at a lock does (D108). The lock
      // answers a sheet no before TxRunner takes the signer away: that no is not the owner's (audit A2-L17). With no
      // wallet screen open while the screen is being made anew, authorizeOnScreen answers false, which is not the
      // owner's no either: the signer has gone then too (TxRunner follows the same wallet as the AuthProvider), and
      // it still waits, to be asked in the new screen (audit A2-L48). So these checks must stay before the no.
      if (lockedSince()) return endAtLock(r.id, h);
      if (!signer) return;
      if (!yes) {
        // Taken back: what it reserved of the 24-hour amount goes with it (audit M11).
        return endUnsent(r.id, h, 'cancelled', true);
      }
      // The owner has said yes to this fee: not asked about it again if the app left meanwhile.
      h.fee = now;
      h.quotedAt = quotedAt;
      late = true;
    }
    if (inBackground()) return waits();
    if (late && h.look) {
      const here = awayCount();
      const may = await h.look().catch(() => false);
      // The same ends as for the question above: taken back, locked, or the screen being made anew meanwhile.
      if (takenBack()) return;
      if (lockedSince()) return endAtLock(r.id, h);
      if (!signer) return;
      // The app left while it was looked at: that look says little. It is looked at again once the app is back.
      if (inBackground() || awayCount() !== here) return waits();
      if (!may) return endUnsent(r.id, h, 'failed', false);
    }
    out = await sendNow({
      signer: {
        withSigningKey: async (id, fn) => {
          notAway();
          return s.withSigningKey(id, fn);
        },
      },
      accountId,
      from: r.from,
      networkId: r.network,
      tx: h.tx,
      fee,
      fn: r.fn,
      site: r.site,
      kind: 'site',
      id: r.id,
      // The same record as before, for 送金認証の設定 (written before it goes); it takes the reserved rows' place.
      record: (hash) => {
        // Signed, but taken back meanwhile: neither written nor sent (audit A4-I122).
        if (takenBack()) throw new Error('Taken back.');
        // Signed, but the wallet locked (and perhaps opened again) since its turn began: neither written nor sent (D108).
        if (lockedSince()) throw new Error('Locked.');
        notAway();
        recordSent({ account: { id: accountId, address: r.from }, networkId: r.network, decoded: h.decoded }, hash);
        release(r.id);
      },
    });
  } catch {
    if (takenBack()) return;
    // Nothing went out. The wallet locked in the middle (told at once, before TxRunner takes the signer away): it ends
    // 送れず, unsent (audit A2-L17, D108). The screen being made anew (no signer, not locked): it still waits (A2-L48).
    // Otherwise (no fee or number could be had, the key would not sign) it never will go.
    if (lockedSince()) return endAtLock(r.id, h);
    if (!signer) return;
    // Its network was removed while its turn was under way (being priced or asked about): taken back, as removing
    // the network takes back every one that waits there (cancelWaitingOn, audit A2-M6, D99).
    if (hadNetwork && !findNetwork(r.network)) {
      return endUnsent(r.id, h, 'cancelled', true);
    }
    if (inBackground() || awayCount() !== left) return waits();
    return endUnsent(r.id, h, 'failed', false);
  }
  drop(r.id);
  // Turned away by every RPC: it is in no pool (the list says 送れず), and the page is told. Out, or perhaps out: the
  // page gets its hash. Told "failed", a page would ask again, and both could be carried out (audit M10).
  if (out.outcome === 'refused') h.reject(new NotSent('failed'));
  else h.resolve(out.hash);
}

/** A transaction signed and written down (see sendNow). */
export type Written = { id: string; hash: Hex; raw: Hex; nonce: number };
export type Sent = Written & { outcome: Broadcast; errors: unknown[] };

export type SendInput = {
  /** The wallet; a site's transaction is signed by the one TxRunner gives. */
  signer?: Signing;
  accountId: string;
  from: Address;
  networkId: NetworkId;
  tx: TxRequest;
  fee: FeeQuote;
  /** What the list calls it (see functionName). */
  fn: string;
  site: string | null;
  kind: TxKind;
  /** A site's transaction that waited in the list: its record. */
  id?: string;
  /**
   * Writes the caller's own record of it (the history's rows for the 24-hour count; a shop's kept bytes) with its
   * hash, before it is in the list and before it goes. Throwing stops it: nothing goes out.
   */
  record?: (hash: Hex, signed: { raw: Hex; nonce: number; id: string }) => void;
  /**
   * A send from the app's own send screen: the row it will have, without a hash yet. Counted and shown from now until
   * `record` has written the real one, or the send stops (reserved.ts, audit A4-L71).
   */
  awaiting?: SendRecord;
};

/**
 * Signs `p.tx` for `nonce` and writes it down: the history first (counted toward 送金認証の設定 even if
 * the app is closed the next moment), then the list, with its number, hash, bytes and sealed call. Throws only
 * before it is in the list: then nothing may be sent (nobody could follow it).
 */
async function signAndWrite(s: Signing, p: SendInput, nonce: number): Promise<Written> {
  const signed = await signForNonce(s, { account: { id: p.accountId, address: p.from }, networkId: p.networkId, tx: p.tx, fee: p.fee, nonce });
  const id = p.id ?? newId();
  p.record?.(signed.hash, { ...signed, nonce, id });
  writeNew(p, id, nonce, signed);
  return { ...signed, id, nonce };
}

/** Puts a signed transaction in the list as out (see signAndWrite). Throws when the list cannot be written. */
function writeNew(p: SendInput, id: string, nonce: number, { raw, hash }: { raw: Hex; hash: Hex }): void {
  // What a register's payment pays, also of one kept without its call (audit A4-J185).
  const pay = p.kind === 'shop' ? paymentIn(p.tx.data, p.from) : null;
  try {
    getActivityStore().update((l) => {
      const before = l.find((x) => x.id === id);
      return addTx(l, {
        id,
        network: p.networkId,
        from: p.from,
        fn: p.fn,
        site: p.site,
        kind: p.kind,
        at: before?.at ?? Date.now(),
        state: 'sent',
        delivery: 'unknown',
        nonce,
        hashes: [hash],
        raws: { [hash]: raw },
        // The call as it was signed, from memory: not a copy in the list, which anyone with the database could change.
        // A transaction that carries an EIP-7702 authorization (a register's type-4 payment with a customer's
        // delegation, a removal of the account's own delegation, 「残った鍵を消す」) is not kept as a call to sign again
        // faster: signed again without its authorization it would do something else, or nothing. One that carries the
        // account's OWN authorization (signed for the number after its own) is never cancelled either (D160, audit
        // A3B-L11; D153): a cancel would use up its number and leave the authorization, public once sent, good for the
        // next. The mark says so to the list (holdsAuthorization).
        ...(carriesAuthorization(p.tx) ? (carriesOwnAuthorization(p.tx) ? { authorization: true as const } : null) : sealCall({ id, network: p.networkId, from: p.from }, nonce, callOf(p.tx))),
        ...(pay ? { pays: { payer: p.tx.to, token: pay.token, amount: pay.amount.toString() } } : null),
        fee: strings(p.fee),
      });
    });
  } catch (e) {
    // Not written, so not sent: the history's row does not stay "on its way".
    try {
      getHistoryStore().update((l) => setStatus(l, hash, 'failed'));
    } catch {
      // Then it stays: counted, which is the safe side.
    }
    throw e;
  }
}

/**
 * Adds bytes signed again for a record's own number (a higher fee, or a cancel) to it, before they go. False when it
 * is no longer out. A cancel is added to its cancels, not put in the place of the one before: that one may still be
 * the one that gets in (audit A2-L63).
 */
function addSigned(id: string, signed: { hash: Hex; raw: Hex }, fee: { gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }, cancel = false): boolean {
  let added = false;
  getActivityStore().update((l) => {
    const now = l.find((x) => x.id === id);
    if (!now || now.state !== 'sent') return l;
    added = true;
    return patchTx(l, id, {
      hashes: [...now.hashes.filter((x) => x !== signed.hash), signed.hash],
      raws: { ...now.raws, [signed.hash]: signed.raw },
      fee: strings(fee),
      ...(cancel ? { cancelHash: signed.hash, cancels: [...cancelsOf(now).filter((x) => x !== signed.hash), signed.hash] } : null),
    });
  });
  return added;
}

/**
 * What a sending of `hash` said, written in its record. Taken: the record says so. Turned away by every RPC on its
 * first sending: those bytes are in no pool, and are taken off the record (their history row says failed, still
 * counted); a record left with nothing out is over (送れず), and its number is free again. A cancel taken off leaves
 * the one sent before it, if any, as the record's cancel: that one is still out (audit A2-L63). A sending again of
 * bytes that went out before never takes anything off (they may be out from the first time). Where the network has one
 * endpoint only (one the owner added), its row says that too: the notice about paying twice still counts it (A4-L64).
 */
function delivered(id: string, hash: Hex, outcome: Broadcast, opts: { first: boolean; quiet?: boolean }): void {
  try {
    if (outcome === 'accepted') {
      getActivityStore().update((l) => (l.some((x) => x.id === id && x.state === 'sent' && x.delivery !== 'accepted') ? patchTx(l, id, { delivery: 'accepted' }) : l));
      return;
    }
    if (!opts.first) return;
    const r = find(id);
    if (outcome === 'unknown') {
      // Nobody said it has the new bytes: the record says so, and they are sent again as often as any such (audit
      // C255). Not for a second cancel: the one before it may be the one that is out.
      if (r?.state === 'sent' && r.delivery !== 'unknown' && !(isCancel(r, hash) && cancelsOf(r).length > 1)) getActivityStore().update((l) => patchTx(l, id, { delivery: 'unknown' }));
      return;
    }
    const network = r && findNetwork(r.network);
    const oneSaid = !!network && opinions(network).length < 2;
    getHistoryStore().update((l) => l.map((x) => (x.hash === hash ? { ...x, status: 'failed', ...(oneSaid ? { oneSaid } : null) } : x)));
    if (!r || r.state !== 'sent' || !r.hashes.includes(hash)) return;
    const { [hash]: _gone, ...raws } = r.raws ?? {};
    void _gone;
    const left = r.hashes.filter((x) => x !== hash);
    const cancels = cancelsOf(r).filter((x) => x !== hash);
    const patch: Partial<TxRecord> = { hashes: left, raws, ...(isCancel(r, hash) ? { cancelHash: cancels[cancels.length - 1], cancels: cancels.length ? cancels : undefined } : null) };
    if (left.length) getActivityStore().update((l) => patchTx(l, id, patch));
    else finish(id, 'lost', { from: 'sent', quiet: opts.quiet, patch });
  } catch {
    // The list could not be written: the watcher still has it.
  }
}

/**
 * Sends a new transaction now (the send screen, a coupon, a contract shop, a step of an extension, a site's whose
 * turn has come): takes the next number from the allocator, signs, writes it down, and sends it to every RPC.
 * Throws only when nothing was written and nothing sent (locked, no number could be had, the key would not sign).
 * Once it returns, the transaction is in the list whatever `outcome` says, and the watcher follows it.
 */
export async function sendNow(p: SendInput): Promise<Sent> {
  const s = p.signer ?? signer;
  if (!s) throw new Error('Locked.');
  const id = p.id ?? newId();
  if (p.awaiting) reserveOwn({ id, fn: p.fn, row: p.awaiting });
  // The first sending is done before the next number is handed out: one turned away frees its number for the next.
  return withNonce(p.networkId, p.from, async (nonce) => {
    const w = await signAndWrite(s, { ...p, id }, nonce);
    releaseOwn(id);
    const { outcome, errors } = await broadcast(p.networkId, w.raw, w.hash);
    pushed.set(w.id, Date.now());
    // A site's that never went out is told of; on the app's own screens the screen itself says so.
    delivered(w.id, w.hash, outcome, { first: true, quiet: p.kind !== 'site' });
    watch();
    // Turned away by every RPC: it is over, and nothing else would let the site's transaction behind it go now, which
    // would then go out by surprise after some later send (audit A4-I124).
    pump();
    return { ...w, outcome, errors };
  }).finally(() => releaseOwn(id));
}

/**
 * Signs again for a number the caller's transaction already holds (a contract shop's change, or a step of an
 * extension, tried again with the fee of now): of everything signed for one number at most one can ever be carried
 * out. Written into its record `p.id` while that is out (else into a record of its own), then sent.
 */
export async function sendForNumber(p: SendInput & { nonce: number }): Promise<Sent> {
  const s = p.signer ?? signer;
  if (!s) throw new Error('Locked.');
  const signed = await signForNonce(s, { account: { id: p.accountId, address: p.from }, networkId: p.networkId, tx: p.tx, fee: p.fee, nonce: p.nonce });
  const line = p.id && find(p.id)?.state === 'sent' ? p.id : newId();
  p.record?.(signed.hash, { ...signed, nonce: p.nonce, id: line });
  let w: Written = { ...signed, id: line, nonce: p.nonce };
  if (line !== p.id || !addSigned(line, signed, p.fee)) {
    const id = line === p.id ? newId() : line;
    writeNew({ ...p, id: undefined }, id, p.nonce, signed);
    w = { ...w, id };
  }
  const { outcome, errors } = await broadcast(p.networkId, w.raw, w.hash);
  pushed.set(w.id, Date.now());
  delivered(w.id, w.hash, outcome, { first: true, quiet: true });
  watch();
  pump();
  return { ...w, outcome, errors };
}

/**
 * Sends the very bytes of a transaction again, as they were signed (a coupon looked at again, the watcher). Never a
 * new transaction. Taken: the record says so; turned away: nothing is taken off (they may be out from before).
 */
export async function broadcastAgain(id: string | undefined, raw: Hex, hash: Hex, networkId: NetworkId): Promise<{ outcome: Broadcast; errors: unknown[] }> {
  const said = await broadcast(networkId, raw, hash);
  if (id) {
    pushed.set(id, Date.now());
    delivered(id, hash, said.outcome, { first: false });
  }
  return said;
}

/**
 * The same bytes again for a transaction that is out (the list's 「同じものを送り直す」, and the watcher): the newest
 * of its own signed bytes kept in the list, after checking they are its own (rawHolds). Null when there is nothing
 * of it to send.
 */
export async function sendSameAgain(id: string): Promise<Broadcast | null> {
  const r = find(id);
  if (!r || r.state !== 'sent' || !r.raws) return null;
  for (const hash of [...r.hashes].reverse()) {
    const raw = r.raws[hash];
    if (raw && (await rawHolds(r, hash, raw))) return (await broadcastAgain(id, raw, hash, r.network)).outcome;
  }
  return null;
}

/**
 * Whether a site's transaction still waits to go out on a network that is still there: false once it has ended, or its
 * added network was removed (D99). A fee question for it that waited its turn is then not asked (D103).
 */
export function stillWanted(id: string): boolean {
  const r = find(id);
  return !!r && r.state === 'waiting' && !!findNetwork(r.network);
}

/** Whether it is out as far as the app knows, with no RPC having said it has it (TxDelivery). */
export function deliveryUnknown(id: string): boolean {
  const r = find(id);
  return r?.state === 'sent' && r.delivery === 'unknown';
}

/**
 * Takes back a transaction that is still waiting, also one whose turn is under way (its fee or number is asked for, or
 * it is being signed): that ends unsent, as nothing goes out before it is written down as sent (audit A4-I122). False
 * when it is no longer waiting (it is going out, or has gone).
 */
export function cancelWaiting(id: string): boolean {
  const r = find(id);
  if (!r || r.state !== 'waiting') return false;
  const h = held.get(id);
  // The owner did this just now, here: no notice of it is needed.
  endUnsent(id, h, 'cancelled', true);
  return true;
}

/**
 * An added network was removed (audit A2-M6, D99): every transaction that waits to go out on it is taken back at once,
 * as 取り消す would (nothing was sent, nothing is paid), and its site is told no, also one whose turn is under way (being
 * priced, or its fee asked about). One already out stays in the list as it is, not
 * looked at until the same network is added again.
 */
function cancelWaitingOn(networkId: NetworkId): void {
  for (const r of getActivityStore().get()) if (r.state === 'waiting' && r.network === networkId) cancelWaiting(r.id);
}

/** Which endpoint a network has, without the address itself: that may hold the owner's API key. */
const endpointMark = (rpc: string): Hex => keccak256(stringToHex(rpc));

/**
 * An added network whose endpoint was `rpc` is gone (cancelWaitingOn too). Added again with another endpoint it may be
 * another chain with the same number, and signed bytes hold on both: what is out keeps where it was sent, and is sent
 * again by itself only there (pushIfDue); the numbers seen used are forgotten (audit C335).
 */
export function networkRemoved(networkId: NetworkId, rpc: string | undefined): void {
  cancelWaitingOn(networkId);
  forgetUsed(networkId);
  // (Its endpoint not known, as for one blocked: the mark of no endpoint, so nothing is sent again by itself.)
  const leftAt = endpointMark(rpc ?? '');
  getActivityStore().update((l) => l.map((x) => (x.state === 'sent' && x.network === networkId && !x.leftAt ? { ...x, leftAt } : x)));
}

/**
 * Takes back every site's transaction that waits and that `is` picks, by the origin that asked and the account it would
 * go from, and gives how many: its site was disconnected or blocked, or given another address, or the account is no
 * longer used (audit C287). What the owner takes for stopped is not sent later.
 */
export function cancelWaitingWhere(is: (w: { origin: string | null; from: Address }) => boolean): number {
  return getActivityStore()
    .get()
    .filter((r) => r.state === 'waiting' && is({ origin: held.get(r.id)?.origin ?? null, from: r.from }) && cancelWaiting(r.id)).length;
}

export type Replacement = { gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; maxFee: bigint };

/**
 * What it would cost, at most, to put another transaction in the place of
 * one that is out: the same call with a higher fee (`faster`), or a
 * transfer of nothing to oneself, which uses up the number so that the
 * first can never run (`cancel`). Null when it cannot be replaced (any
 * more), and always for one that carries an EIP-7702 authorization (D160).
 * A cancel takes exactly 21,000 on the app's own networks; on one the owner added it is estimated, as a chain may count
 * more for it (Arbitrum counts its L1 cost in gas): 21,000 only when no estimate comes (audit A4, C298).
 */
export async function quoteReplacement(id: string, kind: 'faster' | 'cancel'): Promise<Replacement | null> {
  return (await askReplacement(id, kind))?.price ?? null;
}

/** That price, with what it was made of: the fee it was last sent with, and the network's now. */
async function askReplacement(id: string, kind: 'faster' | 'cancel') {
  const r = find(id);
  if (!r || r.state !== 'sent' || !r.fee || r.nonce === undefined || holdsAuthorization(r) || (kind === 'faster' && !keptCall(r))) return null;
  // Never priced on another chain in place of a network that is gone (audit A2-M6).
  if (!findNetwork(r.network)) return null;
  const [now, gas] = await Promise.all([
    getClient(r.network).estimateFeesPerGas(),
    kind === 'faster' ? BigInt(r.fee.gas) : isBuiltin(r.network) ? 21_000n : plainSendGas(r.network, r.from, r.from),
  ]);
  // A fee no chain can charge is a read that failed: nothing is offered, as when the read throws (chainFee, audit A2-L18).
  const tip = chainFee(now.maxPriorityFeePerGas);
  const market = { maxFeePerGas: chainFee(now.maxFeePerGas, tip), maxPriorityFeePerGas: tip };
  return { price: bumpFee(r.fee, market, gas), old: r.fee, market };
}

/**
 * The price a replacement goes with once the one the owner was shown got old (audit A4-J212): `shown` itself while it is
 * still enough for the network (stillEnough) and to take the place of what is out; else the one of now. Null when it
 * cannot be replaced any more; throws when nothing answers.
 *
 * Its tip can be far above the network's: it has to be an eighth more than the first one's. Enough is what still pays
 * the network's (audit A4-J229): held against its own, a price could be refused in the moment it was quoted, with the
 * market standing still, and again at every press.
 */
export async function replacementNow(id: string, kind: 'faster' | 'cancel', shown: Replacement): Promise<Replacement | null> {
  const asked = await askReplacement(id, kind);
  if (!asked) return null;
  const { price, old, market } = asked;
  const least = bumpFee(old, { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n });
  const replaces = shown.maxFeePerGas >= least.maxFeePerGas && shown.maxPriorityFeePerGas >= least.maxPriorityFeePerGas;
  // viem's fee is 1.2 × the base fee and the tip.
  const tip = market.maxPriorityFeePerGas;
  const now = { ...price, likelyFee: price.maxFee, market: { baseFee: ((market.maxFeePerGas - tip) * 10n) / 12n, tip, tipCap: tip } };
  const pays = { ...shown, likelyFee: shown.maxFee, maxPriorityFeePerGas: shown.maxPriorityFeePerGas < tip ? shown.maxPriorityFeePerGas : tip };
  return replaces && stillEnough(pays, now, 1) ? shown : price;
}

/**
 * `gone`: it got into a block before it could be replaced. `lost`: it ended 送れず, as another transaction used its
 * number (audit C309). `unsure`: no RPC said it took the new bytes (no answer, a time-out, "number used" with no
 * receipt yet): they may be out, and are sent again by the watcher (audit C255). `moved`: the price had got old and is
 * no longer enough: nothing was signed (audit A4-J212).
 */
export type ReplaceResult = 'ok' | 'gone' | 'lost' | 'unsure' | 'failed' | 'moved';
const endedAs = (id: string): ReplaceResult => (find(id)?.state === 'lost' ? 'lost' : 'gone');

/**
 * Sends the replacement `quoteReplacement` priced. 'faster' signs the kept call again: needs
 * authorize(…, 'tx.faster'), and only a call whose HMAC from when it was sent still holds (keptCall; audit L30).
 * A cancel (nothing, to oneself) asks nothing here; while the strict guard is on, the card that offers it asks first
 * (TxActionDialog, D105). `at`: when it was priced (not given: just now). Older than a minute, as when the PIN was left
 * open, it is looked at again before it is signed (audit A4-J212).
 */
export async function replaceTx(id: string, kind: 'faster' | 'cancel', fee: Replacement, at?: QuotedAt): Promise<ReplaceResult> {
  if (kind === 'faster') consume('tx.faster');
  const r = find(id);
  const s = signer;
  if (!r || r.state !== 'sent' || r.nonce === undefined) return endedAs(id);
  // One that carries an EIP-7702 authorization is waited for, never replaced (D160, audit A3B-L11).
  if (holdsAuthorization(r)) return 'failed';
  const accountId = s?.accountIdOf(r.from);
  // (A cancel that is out is made faster by another cancel, not by the call it is there to stop: keptCall is null then.)
  const kept = kind === 'faster' ? keptCall(r) : null;
  if (!s || !accountId || (kind === 'faster' && !kept)) return 'failed';
  if (quoteOld(at)) {
    const now = await replacementNow(id, kind, fee).catch(() => null);
    if (now !== fee) return find(id)?.state !== 'sent' ? endedAs(id) : now ? 'moved' : 'failed';
  }
  const tx: TxRequest = !kept ? { from: r.from, to: r.from, value: 0n } : { from: r.from, to: kept.to, value: BigInt(kept.value), data: kept.data };
  const quote: FeeQuote = { ...fee, likelyFee: fee.maxFee };
  let signed: { raw: Hex; hash: Hex };
  try {
    signed = await signForNonce(s, { account: { id: accountId, address: r.from }, networkId: r.network, tx, fee: quote, nonce: r.nonce });
  } catch {
    return 'failed';
  }
  // Written down before it goes, like any transaction: if it is carried out, the list knows it for its own.
  if (!addSigned(id, signed, fee, kind === 'cancel')) return find(id)?.state === 'sent' ? 'failed' : endedAs(id);
  const { outcome } = await broadcast(r.network, signed.raw, signed.hash);
  pushed.set(id, Date.now());
  delivered(id, signed.hash, outcome, { first: true });
  if (outcome !== 'accepted') {
    // Most often the number is already used: the first one got in. Look now.
    await check(id);
    if (find(id)?.state !== 'sent') return endedAs(id);
    if (outcome === 'refused') return 'failed';
    watch();
    return 'unsure';
  }
  watch();
  return 'ok';
}

/** How often the ones that are out are looked for. */
const EVERY = 3000;
/** How many looks in a row must find the number used by something else before a transaction is given up as lost. */
const STRIKES = 3;
const DAY_MS = 86_400_000;
const strikes = new Map<string, number>();
/** How many looks in a row must find a cancel's receipt at the usual endpoint only before it ends the record (audit A4 C368). */
const ALONE_LOOKS = 4;
const alone = new Map<string, number>();
/** The next look at each network's own: one that does not answer holds up none but its own (audit A4-I127). */
const timers = new Map<NetworkId, ReturnType<typeof setTimeout>>();
/** The networks being looked at by the watcher now: the next look is set when this one is over. */
const looking = new Set<NetworkId>();
let watching = false;

/** Starts looking for the transactions that are out; `stopWatching` ends it. The app does this once, at its root. */
export function startWatching(): void {
  watching = true;
  watch();
}

export function stopWatching(): void {
  watching = false;
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
}

function watch(): void {
  if (!watching) return;
  for (const network of networksOut()) {
    if (timers.has(network) || looking.has(network)) continue;
    timers.set(
      network,
      setTimeout(() => {
        timers.delete(network);
        looking.add(network);
        void checkOn(network).finally(() => {
          looking.delete(network);
          watch();
        });
      }, EVERY),
    );
  }
}

/** The networks with a transaction that is out. */
const networksOut = () => [...new Set(getActivityStore().get().flatMap((x) => (x.state === 'sent' ? [x.network] : [])))];

/** One look at every transaction that is out on this network; then what waits behind one that ended goes. */
async function checkOn(network: NetworkId): Promise<void> {
  const out = getActivityStore()
    .get()
    .filter((x) => x.state === 'sent' && x.network === network);
  await Promise.all(out.map((x) => check(x.id)));
  pump();
}

/** One look at every transaction that is out, each network by itself (audit A4-I127). */
export async function checkAll(): Promise<void> {
  await Promise.all(networksOut().map(checkOn));
  pump();
}

async function check(id: string): Promise<void> {
  const r = find(id);
  if (!r || r.state !== 'sent') return;
  // Its network gone (an added one removed, or not registered yet in the background task): not looked at, and nothing
  // of it asked of another chain (no strikes, not sent again) until the network is there again (audit A2-M6).
  const network = findNetwork(r.network);
  if (!network) return;
  const client = getClient(r.network);
  // Newest first: the one sent last, with the highest fee, is the likeliest to be in.
  const newest = [...r.hashes].reverse();
  // A receipt that could not be asked for (a time-out, a lost answer) is not "there is none" (audit A4-I127).
  let unread = false;
  // Its cancel is in by the usual endpoint's word only.
  let oneSaid = false;
  for (const hash of newest) {
    const receipt = await client.getTransactionReceipt({ hash }).catch((e: unknown) => {
      if (!noReceipt(e)) unread = true;
      return null;
    });
    if (!receipt) continue;
    if (isCancel(r, hash) && network.rpcs.length > 1) {
      // A receipt of one of its cancels (any of them, A2-L63) says that what it stops never ran: one server's word is
      // not enough for that (audit A2-L25).
      // The public RPCs (rpcs[1] and rpcs[2], A2-L3) are asked which of the record's hashes they have a receipt for,
      // each waited for COUNT_WAIT_MS at most, as in the look below: an answer that comes later is no answer, like one
      // that could not be asked. So one that hangs holds this look, and with it the waiting transactions of every
      // account on this network (let go after checkOn's looks), for 1.5 s, not for its 8 s time-out. When one of them
      // shows a receipt in time, the record ends with the hash that at least two of the looks (the usual client's and theirs) show, and
      // more than show any other (mostSeen, as in the look below); a tie or one look alone is looked at again.
      // Outvoted, the record ends with their hash (取り消し when that is another of its cancels, A2-L63), and an own
      // endpoint is marked (audit H3). When none of them shows a receipt in time (they fail, hang, have none for any
      // hash, are a block behind, or there are none: a network the owner added; the local chain's one RPC is the usual
      // client's), it ends 取り消し all the same, but only after three more looks, and marked `oneSaid` where there are
      // others to ask (audit A4 C368): so a receipt the usual client makes up for a cancel before anything is in a block
      // is still believed, and so is one it makes up while the public RPCs with receipts are slower than COUNT_WAIT_MS
      // (the price of not waiting for a hanging one). The notice about paying twice then stays (useTwin).
      // The wait has a second price, on Base, where both public RPCs serve receipts: one of them that makes up a
      // receipt for the original holds a real cancel at 取り消し中 (and the account's later site transactions at 発信待ち) while
      // the other is honest but slower than COUNT_WAIT_MS (a tie). Before the vote's wait was capped at COUNT_WAIT_MS,
      // this hold happened only while the other failed, hung past its time-out or had no receipt yet (a block behind);
      // a slow honest answer outvoted the liar. It is attack-only, and no money moves. The other side, on Ethereum and
      // Polygon: a drpc that lies but answers after more than 1.5 s no longer holds a real cancel (it ends 取り消し).
      // With the public RPCs as they answered up to 2026-12-13, drpc was the only one with receipts on Ethereum and
      // Polygon (cloudflare-eth.com had none for any hash, polygon-rpc.com wanted a key), so the vote there was the
      // usual client against drpc: a lying drpc that makes up a receipt for the original, and answers in time, held a
      // real cancel at 取り消し中 (and the account's later site transactions at 発信待ち) while it lied, and a lying usual
      // client was held at 取り消し中 instead of a false 取り消し. Both are attacks only and move no money. Those two were
      // replaced with Tenderly's public gateway (D130, the owner's decision; it served receipts when checked read-only
      // on 2026-12-13), so Ethereum and Polygon vote with two public RPCs, as Base does. On Sepolia, a test network,
      // the public RPCs are rpcs[0] and rpcs[1] (opinions.ts); rpcs[1] was sepolia.drpc.org (refusing free use), so a
      // cancel ended on rpcs[0]'s word alone, and since D130 rpcs[1] is Tenderly's gateway there too.
      // One server can also have two of the looks (left open, not closed here): when the usual client's first RPCs (the
      // owner's own endpoint, if set, and rpcs[0]) answer with errors, viem's fallback answers from rpcs[1] (from
      // rpcs[2] when rpcs[1] errors too; on Base it serves receipts), which is asked again below as a public RPC. Such a
      // server that lies then ends a cancel 取り消し by itself, as before the vote, on Base even against the honest third.
      // (A public RPC of the own endpoint's company is not asked below: A2-L3, A4-L77.)
      const others = publicOpinions(network);
      const looks = await Promise.all(others.map((c) => within(COUNT_WAIT_MS, seenBy(c, newest))));
      if (looks.some((x) => !!x)) {
        const most = mostSeen([{ hash, status: receipt.status }, ...looks]);
        if (!most) return;
        if (most.hash !== hash) {
          if (rpcUrlFor(network.id)) noteRpcDisagreement(network.id);
          await noteUsed(r);
          strikes.delete(id);
          finish(id, isCancel(r, most.hash) ? 'cancelled' : most.status === 'success' ? 'done' : 'failed', { mined: most.hash, from: 'sent' });
          return;
        }
      } else if (others.length) {
        // They may be a block behind: looked at again before it ends on one word.
        const n = (alone.get(id) ?? 0) + 1;
        alone.set(id, n);
        if (n < ALONE_LOOKS) return;
        oneSaid = true;
      }
      alone.delete(id);
    }
    // Any of its cancels, not only the newest: the one sent first may be the one that got in (audit A2-L63).
    let sole = false;
    let state: 'cancelled' | 'done' | 'failed' = isCancel(r, hash) ? 'cancelled' : receipt.status === 'success' ? 'done' : 'failed';
    // "Turned back" from one endpoint is asked again of the public ones (audit H3). Nobody answering: looked at
    // again next time, and the account's later site transactions wait behind it until one answers. So on a test
    // network rpcs[0], the usual client's own server, is one of them, as before A2-L3 (opinions.ts): Sepolia's other
    // one answers nothing today. A network the owner added has no other to ask: its one endpoint's word ends it.
    if (state === 'failed') {
      const settled = await settleOutcome(network, hash, 'failed', 1);
      if (settled === 'confirmed') state = 'done';
      else if (settled === 'unsure') {
        if (publicOpinions(network).length) return;
        sole = true;
      }
    }
    // The register's own payment for a customer: gone through by one endpoint's word, while the public ones say that no
    // block has it. The register goes on counting it as one that may still come (comingBefore), also for the next order,
    // so that nobody pays twice; looked at again, and only until its signature has run out (audit A4-J75).
    if (state === 'done' && r.kind === 'shop' && paymentOf(r) && Math.abs(sentAgo(r)) <= MAY_ARRIVE_MS) {
      const looks = await Promise.all(publicOpinions(network).map((c) => within(COUNT_WAIT_MS, seenBy(c, newest).then((seen) => ({ seen }))).then((x) => x?.seen)));
      if (looks.includes(null) && !looks.some((x) => !!x)) {
        await pushIfDue(r);
        return;
      }
    }
    await noteUsed(r);
    strikes.delete(id);
    finish(id, state, { mined: hash, from: 'sent', sole, ...(oneSaid ? { patch: { oneSaid } } : null) });
    return;
  }
  // None of them is in. If the account's number has moved past it all the same, something else took its place
  // (the same key in another wallet). A few looks, because a receipt can come a moment after the count.
  const used = await client.getTransactionCount({ address: r.from, blockTag: 'latest' }).catch(() => null);
  if (used === null || r.nonce === undefined || used <= r.nonce) {
    strikes.delete(id);
    await pushIfDue(r);
    return;
  }
  // That is one server's word, and its receipt can be a moment behind, or hidden (audit A2-L42): before a strike the
  // public RPCs are asked too. A receipt they show ends the record when most of them show it, or when the only one shown
  // is of the record's own transaction (not one of its cancels, A2-L63) gone through (one public RPC's 'success' is
  // believed, as in audit H3). Any other (one alone turned back or cancelling, two that differ) is looked at again,
  // with no strike. Nor is it a strike while the public RPCs that answer do not count the number as used: its bytes go
  // out again. With none to ask (a network the owner added), or none answering, as before. Each is waited for
  // COUNT_WAIT_MS at most, as for a number (nonces.ts): one that hangs is no answer, and does not hold up the look, and
  // with it the waiting transactions of every account there (let go after checkOn's looks), until its time-out.
  const others = publicOpinions(network);
  if (others.length) {
    const nonce = r.nonce;
    const [looks, counts] = await Promise.all([
      // An answer too late is one that could not be asked (undefined), not "none" (null) (audit C256).
      Promise.all(others.map((c) => within(COUNT_WAIT_MS, seenBy(c, newest).then((seen) => ({ seen }))).then((x) => x?.seen))),
      Promise.all(others.map((c) => within(COUNT_WAIT_MS, Promise.resolve().then(() => c.getTransactionCount({ address: r.from, blockTag: 'latest' }))))),
    ]);
    const shown = looks.filter((x): x is Seen => !!x);
    const got = mostSeen(looks) ?? (shown.length === 1 && !isCancel(r, shown[0].hash) && shown[0].status === 'success' ? shown[0] : null);
    if (got) {
      await noteUsed(r);
      strikes.delete(id);
      finish(id, isCancel(r, got.hash) ? 'cancelled' : got.status === 'success' ? 'done' : 'failed', { mined: got.hash, from: 'sent' });
      return;
    }
    if (shown.length) return;
    const said = counts.filter((x): x is number => x !== null);
    if (said.length && said.every((x) => x <= nonce)) {
      strikes.delete(id);
      await pushIfDue(r);
      return;
    }
    // Older than a day, not a strike either when none of them could say that there is no receipt (a weak connection, a
    // rate limit): the usual RPC of Ethereum drops receipts after about six days, so its "none" says nothing then, and
    // the payment may well have arrived (audit C256). In its first day as before (D133): the usual RPC is only seconds
    // behind there, and a payment that another transaction replaced must not hold up the site's transactions behind it.
    if (!looks.includes(null) && Math.abs(Date.now() - r.at) > DAY_MS) return;
  }
  // Its receipt may be there: not a strike, and looked at again.
  if (unread) return;
  const n = (strikes.get(id) ?? 0) + 1;
  strikes.set(id, n);
  if (n < STRIKES) return;
  strikes.delete(id);
  finish(id, 'lost', { from: 'sent', ...(fromOldPhone(r) ? { patch: { oldPhone: true } } : null) });
}

/**
 * One of a record's transactions is in a block: its number is used. The allocator is told before the record ends
 * (audit A2-L42), so that one waiting for it is not given the same number while the public RPCs are a block behind.
 * Only a record this app sent itself (as for the numbers held, nonces.ts). One with the account's own authorization has
 * used the next number too (audit A4, C288).
 */
async function noteUsed(r: TxRecord): Promise<void> {
  if (r.nonce !== undefined && (await ownRecord(r))) nonceUsed(r.network, r.from, r.authorization ? r.nonce + 1 : r.nonce);
}

/**
 * Its number still free and none of its hashes in a block: its own bytes are sent again, now and then (more often
 * while no RPC is known to have taken them). After a restart, the first look does it: bytes written down just before
 * the app was closed go out then.
 */
async function pushIfDue(r: TxRecord): Promise<void> {
  // The phone's background task only looks at receipts (audit C264).
  if (!r.raws || inBackground()) return;
  // Nor is an earlier iPhone's put out again by itself: that phone may have made it faster or cancelled it (audit C308).
  if (fromOldPhone(r)) return;
  if (r.leftAt && r.leftAt !== endpointMark(txNetwork(r.network).rpcs[0])) return;
  const every = r.delivery === 'unknown' ? PUSH_UNKNOWN_MS : PUSH_ACCEPTED_MS;
  const last = pushed.get(r.id);
  // (The phone's clock set back since: due as well, not only once it has caught up, audit C336.)
  if (last !== undefined && Math.abs(Date.now() - last) < every) return;
  pushed.set(r.id, Date.now());
  await sendSameAgain(r.id).catch(() => null);
}

/** For tests: forget everything held in memory (the list is read from storage anew, as after a restart). */
export function resetTxActivity(): void {
  stopWatching();
  held.clear();
  releaseAll();
  sending.clear();
  locks = 0;
  strikes.clear();
  alone.clear();
  looking.clear();
  pushed.clear();
  endListeners.clear();
  signer = null;
  asking = Promise.resolve();
  forgetActivityStore();
  resetNonces();
}
