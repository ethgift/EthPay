import { useSyncExternalStore } from 'react';
import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type Hex, type Log } from 'viem';

import { addShopPaid } from '@/core/activity/activity';
import type { ChainClient } from '@/core/chain/client';
import { findNetwork, type Network } from '@/core/chain/networks';
import { clockNowOrWall } from '@/core/guard/clock';
import { addSend, keepNewest, keptName, setStatus, type SendRecord } from '@/core/history/history';
import { signedLifeMs } from '@/core/history/twin';
import { ageOf } from '@/core/limits/limits';
import { CALIBUR_DESIGNATION, caliburAbi, isCaliburAccount } from '@/core/sponsored/calibur';
import type { SponsorRequest } from '@/core/sponsored/qr';
import type { Token } from '@/core/tokens/registry';
import { msg } from '@/i18n';

import { getActivityStore } from './activityStore';
import { getClient, getHistoryStore } from './chainState';
import { publicOpinions } from './opinions';
import { sentAt } from './spending';
import { findAnyToken } from './tokenState';

/**
 * A 「手数料はお店」 signature, watched from the moment it is signed until it is used or runs out (D155 3, audit A3B-M1),
 * whatever screen is open: closing the payment screen, or the app, no longer ends the watch (it is taken up again from
 * the send history at the next start, resumeSponsoredWatches). What came of it goes into the send history: a payment
 * the shop received is listed among sends; one that ran out is marked so (still counted toward the 24 hours).
 *
 * 「支払いました」 only when the shop's deposit is found (D156, audit A3B-L4): Calibur's sequence number moving says only
 * that the signature can no longer be used (another signature for the same number, a key of the account's, could have
 * used it). The token's own record must show this amount going from the account to this shop. When it does not after
 * a few looks, the signature is said to be used up, and the customer is asked to have the shop check its deposit.
 *
 * 「期限が切れました。お店には届いていません」 only when more than the usual endpoint says so, the time and the number both
 * (audit A4-L17, C367): see askOthers; and only after the deposit was looked for once (audit A4-I32). Nor is
 * 「この署名は使えなくなりました」 on the usual endpoint's word while the public ones know better (audit A4-L140): see askUsed.
 */
export type WatchState =
  | { kind: 'waiting' }
  /** Its time is over by the phone's clock, but what came of it is not known yet (audit A4-L84): no QR, no 「進行中」. */
  | { kind: 'checking' }
  | { kind: 'done'; hash: Hex }
  /** The sequence number moved, but no deposit to this shop of this amount was found (D156). */
  | { kind: 'gone' }
  /** `unsettled`: nobody but the usual endpoint could say that the shop was not paid (audit A4 C367). Never said so then. */
  | { kind: 'expired'; unsettled?: true };

/** A signature waiting for the shop to send it; `reopen`: its answer QR can be shown again (answerOf). */
export type WaitingPayment = Watched & { reopen: boolean };

/**
 * `block`: the newest block when it was signed; the payment can only be in a block after it (and by the deadline). The
 * order's `name` is the shop's own, for the payment's row in the history.
 */
export type Watched = { order: SponsorRequest; token: Token; from: Address; digest: Hex; seq: bigint; deadline: bigint; block?: bigint };

/** How often the chain is asked whether the register has sent the payment. */
export const WATCH_MS = 4_000;
/** How many more looks for the deposit once the sequence number has moved (D156), WATCH_MS apart. */
const DEPOSIT_LOOKS = 4;
/** How many more looks once the time is over while no public RPC can say what came of it (audit A4 C367). */
const UNSETTLED_LOOKS = 4;
/** How many blocks of the token's record a public RPC is asked for at once: some answer no more. */
const LOG_STEP = 100n;
/**
 * How many looks one watch goes on for while the chain cannot say: eighty minutes of the app running, past any deadline
 * a signature can have (an hour and ten minutes). Not by the clock: a phone that slept through it still gets its looks.
 */
const GIVE_UP_LOOKS = 1_200;
/** How many looks for one whose time was over when its watch began: it is looked at again at the next unlock. */
const LATE_LOOKS = 15;
/**
 * How many blocks after the signing block the payment is looked for: past the hour and ten minutes the longest signature
 * lives (audit A4-I31; 350 blocks of 12 s), on the chains it is for. One sent after half an hour was past the 150 of before.
 */
const SPAN = 400n;
/** Without the signing block (a row written before it was kept): this far back from where the number was seen moved. */
const BACK = 64n;

const states = new Map<string, WatchState>();
/** What each watched signature pays, by its key: for the home screen's 「お店への支払いが進行中です」 (2026-12-16). */
const watched = new Map<string, Watched>();
/**
 * The answer QR's text of each signature still waiting, by its key, so the customer can open it again from the home
 * screen after closing it (2026-12-16, the owner). Kept in memory only, never written down: it is dropped once the
 * signature is used or runs out, and gone after the app is started again (the card then only says it is under way).
 */
const answers = new Map<string, string>();
/** The watched signatures still waiting, rebuilt when anything changes (the same array until then). */
let waitingNow: WaitingPayment[] = [];
/** Moved on by resetSponsoredWatches: every watch of an older one stops at its next look. */
let generation = 0;
const running = new Set<string>();
const listeners = new Set<() => void>();
const keyOf = (digest: Hex) => digest.toLowerCase();
const emit = () => {
  waitingNow = [...watched.entries()].filter(([k]) => states.get(k)?.kind === 'waiting').map(([k, w]) => ({ ...w, reopen: answers.has(k) }));
  listeners.forEach((l) => l());
};
function set(digest: Hex, s: WatchState) {
  states.set(keyOf(digest), s);
  if (s.kind !== 'waiting') answers.delete(keyOf(digest));
  emit();
}

/** Keeps the answer QR of a signature that is being watched, to be shown again (answerOf). */
export function rememberAnswer(digest: Hex, text: string): void {
  const key = keyOf(digest);
  if (!watched.has(key) || states.get(key)?.kind !== 'waiting') return;
  answers.set(key, text);
  emit();
}

/** The answer QR of a signature still waiting, when this run of the app made it. */
export function answerOf(digest: Hex): string | null {
  return answers.get(keyOf(digest)) ?? null;
}

/** What a watched signature pays (its order and token), or null when it is not watched in this run of the app. */
export function watchedOf(digest: Hex): Watched | null {
  return watched.get(keyOf(digest)) ?? null;
}

const WAITING: WatchState = { kind: 'waiting' };
/** Not over yet: waited for, or being looked at after its time. */
const open = (s: WatchState | undefined) => s?.kind === 'waiting' || s?.kind === 'checking';

/** Where a signature's watch stands (waiting when it is not watched yet). The same object until it changes. */
export function watchState(digest: Hex | null): WatchState {
  return (digest && states.get(keyOf(digest))) || WAITING;
}

/**
 * Every signature still waiting for the shop to send it (2026-12-16, the owner: the wallet says a payment is under way
 * while the customer is elsewhere in the app). The same array until something changes.
 */
export function useWaitingPayments(): WaitingPayment[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => waitingNow,
    () => waitingNow,
  );
}

export function useWatchState(digest: Hex | null): WatchState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => watchState(digest),
    () => watchState(digest),
  );
}

/**
 * Whether the signature for `seq` has been used, at the newest block: Calibur's sequence number has moved past it.
 * With the block's time. An account whose code is not Calibur's (not yet, as before the first payment, or no more:
 * another wallet put its own in place right after the payment) keeps its number, read as if the code were there, as
 * before signing (readAccount; audit A4-I32). `used` is null where that cannot be read.
 */
async function used(client: ChainClient, account: Address, seq: bigint): Promise<{ used: boolean | null; at: bigint; block: bigint }> {
  const block = await client.getBlock();
  const code = await client.getCode({ address: account, blockNumber: block.number });
  const getSeq = { address: account, abi: caliburAbi, functionName: 'getSeq', args: [0n], blockNumber: block.number } as const;
  const now = isCaliburAccount(code)
    ? await client.readContract(getSeq)
    : await client.readContract({ ...getSeq, stateOverride: [{ address: account, code: CALIBUR_DESIGNATION }] }).catch(() => null);
  return { used: now === null ? null : now > seq, at: block.timestamp, block: block.number };
}

const rowOf = (digest: Hex) => safeList().find((x) => x.kind === 'signed' && keyOf(x.hash) === keyOf(digest));

/** Whether the time of the signature is over by the phone's own clock, the one nobody can set. */
function late(digest: Hex): boolean {
  const row = rowOf(digest);
  return !!row && ageOf(row, clockNowOrWall()) > signedLifeMs(row);
}

/** What each public RPC that answers says of the signature's number, at its newest block. */
const askPublic = async (network: Network, w: Watched) =>
  (await Promise.all(publicOpinions(network).map((client) => used(client, w.from, w.seq).then((u) => ({ ...u, client }), () => null)))).flatMap((x) => (x ? [x] : []));

/**
 * What the public RPCs say of a signature that is used by the usual endpoint's word, while its record shows no payment
 * (audit A4-L140): the payment, when one of them shows it; 'unused', when none says that the number has moved, one
 * says that it has not, and nothing says that the time is over: waited for, then, as before; else null. Never throws.
 */
async function askUsed(network: Network, w: Watched): Promise<Hex | 'unused' | null> {
  const said = await askPublic(network, w);
  const found = await Promise.all(said.filter((x) => x.used !== false).map((x) => findPayment(x.client, w, range(w, x.block, x.block), LOG_STEP).catch(() => null)));
  const hash = found.find((x) => x !== null);
  if (hash) return hash;
  const unused = said.some((x) => x.used === false) && !said.some((x) => x.used);
  return unused && !late(w.digest) && !said.some((x) => x.at > w.deadline) ? 'unused' : null;
}

/**
 * What others than the usual endpoint say of a signature that has run out unused by its word (audit A4-L17, C367). Each
 * public RPC is asked for its newest block's time, and Calibur's number there:
 * - its client, when one says that the number has moved: the shop may well have been paid;
 * - 'expired', when one says that the time is over and the number has not moved: it never can be used now;
 * - 'unsettled', when none says either, but one says at least that the time is over, or the phone's own clock does, the
 *   one nobody can set;
 * - null: not over by any other word. One endpoint that said its newest block was eleven minutes ahead, once, ended the
 *   watch, and a payment made with the signature after that was never listed.
 * With nobody else to ask, the phone's clock is enough. Never throws.
 */
async function askOthers(network: Network, w: Watched): Promise<ChainClient | 'expired' | 'unsettled' | null> {
  const said = await askPublic(network, w);
  const moved = said.find((x) => x.used);
  if (moved) return moved.client;
  const past = said.filter((x) => x.at > w.deadline);
  if (past.some((x) => x.used === false)) return 'expired';
  return !past.length && !late(w.digest) ? null : publicOpinions(network).length ? 'unsettled' : 'expired';
}

/**
 * The transaction that paid this shop this amount from the account with this signature, from the token's own record
 * between `fromBlock` and `toBlock`. Not one the history has already (the customer's own payment, sent from this
 * phone), and not one the account sent itself: the shop (the register) sends the 「手数料はお店」 one. Without these, the
 * customer's own payment again by the ordinary QR could be taken for the shop's, and the shop's go unlisted and
 * uncounted. Null: there is none. Throws when that could not be read, which is not the same (audit A4-L84).
 * `step`: how many blocks are asked for at once.
 */
async function paymentHash(client: ChainClient, w: Watched, fromBlock: bigint, toBlock: bigint, step: bigint): Promise<Hex | null> {
  const { order, from } = w;
  const event = erc20Abi.find((x) => x.type === 'event' && x.name === 'Transfer')!;
  const logs: Log[] = [];
  for (let at = fromBlock; at <= toBlock; at += step) {
    const end = at + step - 1n;
    logs.push(...(await client.getLogs({ address: order.token, event, args: { from, to: order.shop }, fromBlock: at, toBlock: end < toBlock ? end : toBlock })));
  }
  const known = new Set(safeList().map((x) => x.hash.toLowerCase()));
  const found = parseEventLogs({ abi: erc20Abi, logs, eventName: 'Transfer', strict: true }).filter(
    (l) => isAddressEqual(l.address, order.token) && isAddressEqual(l.args.from, from) && isAddressEqual(l.args.to, order.shop) && l.args.value === order.amount && !known.has(l.transactionHash.toLowerCase()),
  );
  let unread: unknown = null;
  for (const l of found.reverse()) {
    try {
      const tx = await client.getTransaction({ hash: l.transactionHash });
      if (!isAddressEqual(tx.from, from)) return l.transactionHash;
    } catch (e) {
      unread = e;
    }
  }
  if (unread) throw unread;
  return null;
}

/** The other watched signatures for the same payment as `w`: the same number of the same account, to this shop, of this amount. */
const twinsOf = (w: Watched): [string, Watched][] =>
  [...watched].filter(
    ([key, x]) => key !== keyOf(w.digest) && x.seq === w.seq && x.token.id === w.token.id && x.order.amount === w.order.amount && isAddressEqual(x.from, w.from) && isAddressEqual(x.order.shop, w.order.shop),
  );

/**
 * The deposit another watch of this app found for the same payment (audit A4-I88): an order signed twice, for the same
 * number, can be used once, and the watch that saw it first has its transaction in the history already, where
 * paymentHash leaves it out. The other signature was said to be used up (「この署名は使えなくなりました」) though the shop
 * was paid. Only what a watch found itself: the customer's own payment in the history is never taken for it (D156).
 */
function foundByTwin(w: Watched): Hex | null {
  for (const [key] of twinsOf(w)) {
    const s = states.get(key);
    if (s?.kind === 'done') return s.hash;
  }
  return null;
}

/** The payment of `w`: from the token's own record, or as found by another watch of the same payment. */
async function findPayment(client: ChainClient, w: Watched, [fromBlock, toBlock]: [bigint, bigint], step = toBlock - fromBlock + 1n): Promise<Hex | null> {
  try {
    return (await paymentHash(client, w, fromBlock, toBlock, step)) ?? foundByTwin(w);
  } catch (e) {
    const twin = foundByTwin(w);
    if (twin) return twin;
    throw e;
  }
}

/** Where the payment is looked for, up to `head`. */
function range(w: Watched, seen: bigint, head: bigint): [bigint, bigint] {
  if (w.block !== undefined) {
    const to = head < w.block + SPAN ? head : w.block + SPAN;
    return [w.block, to < w.block ? w.block : to];
  }
  return [seen > BACK ? seen - BACK : 0n, head];
}

/**
 * The payment is in a block: its transaction is listed as a send, and the signature's row no longer counts apart. Nor
 * does that of another signature for the same number, shop and amount that is still waited for (audit A4-I88): only one
 * of them could be used, and its own watch may not come to say so (the app closed). One already over stays counted (H3).
 * It is also a finished row of the 履歴 screen, which reads the list of transactions (audit A4-I86: it said
 * 「終わったトランザクションは、まだありません」 to a customer asked by the shop to look there). That one counts nothing.
 *
 * Both are written with the time of the signature, and the send in its place (audit A4-L84): one found days later is
 * neither a payment of today in the lists, nor counted toward today's 24 hours. What the history keeps goes by the 24
 * hours up to now, as with any send (J15).
 */
function recordPaid(w: Watched, hash: Hex): void {
  const signed = rowOf(w.digest);
  const when = signed ? { at: signed.at, ...(signed.stamp ? { stamp: signed.stamp } : null) } : sentAt();
  try {
    const spent = new Set([keyOf(w.digest), ...twinsOf(w).flatMap(([key]) => (open(states.get(key)) ? [key] : []))]);
    const paid: SendRecord = { hash, network: w.token.network, tokenId: w.token.id, from: w.from, to: w.order.shop, amount: w.order.amount.toString(), ...when, status: 'confirmed', ...(signed?.doubt ? { doubt: true as const } : null), ...keptName(w.token) };
    getHistoryStore().update((l) => {
      const at = l.findIndex((x) => x.kind === 'signed' && keyOf(x.hash) === keyOf(w.digest));
      const listed = l.some((x) => x.hash === hash) ? l : at < 0 ? addSend(l, paid) : keepNewest([...l.slice(0, at), paid, ...l.slice(at)], sentAt());
      return listed.map((x) => (spent.has(keyOf(x.hash)) ? { ...x, status: 'replaced' as const } : x));
    });
  } catch {
    // The payment stands without its record.
  }
  try {
    const { shop, name } = w.order;
    getActivityStore().update((l) => addShopPaid(l, { network: w.token.network, from: w.from, hash, at: when.at, fn: msg('お店への支払い'), shop: { to: shop, ...(name ? { name } : null) } }));
  } catch {
    // As above.
  }
}

/**
 * The signature can no longer be used (run out, or its number used without a deposit found): marked so, still counted.
 * `unsettled`: nobody can say that the shop was not paid.
 */
function recordOver(digest: Hex, unsettled = false): void {
  try {
    getHistoryStore().update((l) => setStatus(l, digest, 'failed').map((x) => (unsettled && x.hash === digest ? { ...x, unsettled } : x)));
  } catch {
    // Kept as it was: counted either way.
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Watches whose signature was late when they began go one after another: often from days ago, and nobody waits for them. */
let lateOnes: Promise<void> = Promise.resolve();

/** Starts watching `w` (once per signature). Never throws. */
export function watchSigned(w: Watched): void {
  const key = keyOf(w.digest);
  if (running.has(key)) return;
  const network = findNetwork(w.token.network);
  if (!network) return;
  running.add(key);
  watched.set(key, w);
  const mine = generation;
  const isLate = late(w.digest);
  if (isLate) set(w.digest, { kind: 'checking' });
  else if (!states.has(key)) set(w.digest, WAITING);
  else emit();
  const run = async () => {
    try {
      await watchLoop(network, w, mine, isLate ? LATE_LOOKS : GIVE_UP_LOOKS);
    } finally {
      if (mine === generation) running.delete(key);
    }
  };
  if (isLate) lateOnes = lateOnes.then(run).catch(() => undefined);
  else void run();
}

/**
 * Looks until it is known what came of the signature. Given up only when the chain cannot be read for a long time: the
 * row stays as signed (counted), and is looked at again at the next unlock. What could not be read is never "there is
 * no payment" (audit A4-L84): it is looked at again.
 */
async function watchLoop(network: Network, w: Watched, mine: number, looks: number): Promise<void> {
  /** Where the number was first seen moved, and how many looks since found no deposit. */
  let seen: bigint | null = null;
  let none = 0;
  /** How many looks nobody else could say what came of it. */
  let unsaid = 0;
  /** The public RPC that says the number has moved, when the usual endpoint does not (audit A4 C367): asked from then on. */
  let witness: ChainClient | null = null;
  /** The usual endpoint has said that the number moved: never said to be unused after that (audit A4-L140). */
  let moved = false;
  const over = (s: WatchState) => {
    // Used up, and no payment found: that counts as one that nobody can settle.
    recordOver(w.digest, s.kind === 'gone' || (s.kind === 'expired' && !!s.unsettled));
    set(w.digest, s);
  };
  for (let n = 0; n < looks; n++) {
    await pause(WATCH_MS);
    if (mine !== generation) return;
    if (watchState(w.digest).kind === 'waiting' && late(w.digest)) set(w.digest, { kind: 'checking' });
    try {
      const client: ChainClient = witness ?? getClient(network.id);
      const u = await used(client, w.from, w.seq);
      moved ||= !!u.used;
      let end: WatchState | null = u.used || witness ? { kind: 'gone' } : null;
      if (!end && u.at > w.deadline) {
        // A block past the deadline is in, and the signature was not used by it: it never can be now. Not on the usual
        // endpoint's word alone: until something else says the same, it is waited for as before.
        const others = await askOthers(network, w);
        if (others === 'expired') end = { kind: moved ? 'gone' : 'expired' };
        else if (others === 'unsettled') end = { kind: 'expired', unsettled: true };
        else if (others) witness = others;
      }
      if (!end) continue;
      seen ??= u.block;
      // Looked for a few times when the number has moved (an endpoint a block behind; D156), and once before it is
      // said not to have reached the shop (audit A4-I32).
      let hash: Hex | 'unused' | null = await findPayment(client, w, range(w, seen, u.block > seen ? u.block : seen), witness ? LOG_STEP : undefined);
      if (!hash && end.kind === 'gone' && !witness && none >= DEPOSIT_LOOKS) hash = await askUsed(network, w);
      if (mine !== generation) return;
      if (hash === 'unused') {
        none = 0;
        continue;
      }
      if (hash) {
        // Another watch has just listed this one as its own: the next look leaves it out.
        if (safeList().some((x) => x.hash === hash) && foundByTwin(w) !== hash) continue;
        recordPaid(w, hash);
        return set(w.digest, { kind: 'done', hash });
      }
      if (end.kind === 'gone' && none++ < DEPOSIT_LOOKS) continue;
      if (end.kind === 'expired' && end.unsettled && unsaid++ < UNSETTLED_LOOKS) continue;
      return over(end);
    } catch {
      // Not read: looked at again. Not for ever when only a public RPC has said that the number moved.
      if (witness && mine === generation && none++ >= DEPOSIT_LOOKS) return over({ kind: 'gone' });
    }
  }
}

/**
 * At every unlock: takes up the watch of every 「手数料はお店」 signature in the send history that is not known to be used
 * or run out, however old it is (audit A4-L84: past two hours it was left, and a payment the shop had sent while the
 * app was closed was then in no list). Never throws.
 */
export function resumeSponsoredWatches(list: SendRecord[] = safeList()): void {
  for (const r of list) {
    if (r.kind !== 'signed' || !r.sponsored || r.status === 'failed' || r.status === 'replaced') continue;
    const token = findAnyToken(r.tokenId);
    const network = token ? findNetwork(token.network) : null;
    if (!token?.address || !network) continue;
    watchSigned({
      order: { chainId: network.chain.id, token: token.address, amount: BigInt(r.amount), shop: r.to, ...(r.sponsored.name ? { name: r.sponsored.name } : null) },
      token,
      from: r.from,
      digest: r.hash,
      seq: BigInt(r.sponsored.seq),
      deadline: BigInt(r.sponsored.deadline),
      ...(r.sponsored.block ? { block: BigInt(r.sponsored.block) } : null),
    });
  }
}

function safeList(): SendRecord[] {
  try {
    return getHistoryStore().get();
  } catch {
    return [];
  }
}

/** For tests: forgets every watch, and stops their loops at their next look. */
export function resetSponsoredWatches(): void {
  generation++;
  states.clear();
  running.clear();
  watched.clear();
  answers.clear();
  lateOnes = Promise.resolve();
  emit();
}
