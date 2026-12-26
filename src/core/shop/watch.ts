import { getAddress, maxUint256, parseAbiItem, parseEventLogs, type Address, type Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { isCaliburAccount, isSponsoredChain } from '@/core/sponsored/calibur';
import { chainFee, readCoinBalance } from '@/core/tokens/balances';

import { confirmationsOf } from './confirmations';

/**
 * お店のレジ: finding the customer's payment on the chain. The register
 * shows a QR for an exact amount of one token to the shop's own address,
 * then looks at each new block for a transfer of exactly that amount to
 * that address. Reading only: nothing here signs or sends.
 *
 * A transfer of the amount is only a candidate (audit H4, L12). It is the
 * payment once
 *   - its receipt says it went through, as two RPCs say alike where the
 *     network has two (the same block, the same block hash);
 *   - for a token, the receipt has the token's own Transfer of the amount
 *     to the shop; for the coin, it is not an OP-stack deposit, its block has
 *     it sending the amount to the shop, and the shop's balance rose in that
 *     block by at least the amount (what the shop itself spent in it added
 *     back; not asked for where too few RPCs still have the balance of so old
 *     a block: audit A4-I84). The receipts and the blocks are read of two RPCs
 *     where the network has two, not in one RPC's copy alone (audit A2-L64,
 *     A4-I84: one RPC could show a stranger's 1 wei as the payment);
 *   - it is in `need` blocks, counted from the least advanced RPC's newest;
 *   - its receipt is in a block after the one the watch began after, and is
 *     not the receipt an earlier order was paid by, the same transaction in
 *     the same block (audit A2-L60).
 * After that it is looked at for a while longer, and `gone` is set when
 * the RPCs no longer have its receipt where it was.
 *
 * The watch begins after the newest block that enough RPCs have (two where
 * the network has two or more), so that one which lags or answers low does
 * not bring back a payment made before the order (audit A2-L60), and one
 * that answers far too high does not put the start beyond the chain, where
 * nothing is read again (audit A3-L13). Where only as many RPCs answer as
 * are needed, the watch begins after the higher one, as before: when they
 * are close, so that one answering a little low does not bring back a
 * payment of the blocks just before the order (review R-A2-1); when they are
 * far apart, as which one is wrong cannot be told, it goes back towards the
 * lower one if every RPC later says a block well before the start, alike,
 * but no further than START_SPREAD before what they then say, so that a low
 * answer at the start is never gone back to whole (review R-A2-2). The ordinary
 * QR waits for the start (audit A4-L82), so one RPC that is silent is not
 * waited for until its time-out there: once enough have answered, and close,
 * the others get START_GRACE_MS more, and then count as having failed (audit
 * A4-J203).
 *
 * Blocks are read no further than the least advanced RPC has (one far behind
 * the others is not counted where more answer than are needed: audit A4-I84,
 * no payment was seen until it caught up), and the last
 * ones again at each look (two for the coin, LOG_OVERLAP for a token), so that
 * an RPC which answered "nothing" before it had a block does not make a
 * payment be missed (audit L12). A log for a
 * block outside those asked for is not read (audit A2-L64).
 *
 * The coin is not taken at an address with code (a contract, or an account
 * delegated by EIP-7702): what its code does with the coin cannot be told
 * from the transaction (`CoinNotCheckable`).
 *
 * Transfers to the shop of any other amount are reported beside it, so the
 * person at the register can see that something else came in.
 *
 * What one RPC's record says (a log, or a block's transaction) only names
 * the transactions to look at (audit A4-L19). How much came, and from whom,
 * is what two RPCs say alike where the network has two: in the receipts for a
 * token, in the block for the coin. So a record with the amount
 * or the payer changed, once, neither shows an amount that did not come nor
 * keeps the real payment out.
 */

/**
 * What is being waited for. `token: null` is the network's own coin. `need`: blocks it must be in (confirmations.ts).
 * `taken`: transactions already taken as the payment of an earlier order, each with the block hash of its receipt
 * then, both in lower case (audit A2-L60). `notMine`: transactions the register itself sent for other orders, in lower
 * case: whatever they bring is `earlier`, never this order's payment (audit A4 C276). `counted`: this order's own
 * payments, not to be found once more (lookForMore). `own`: what the register itself sent for this order, each looked
 * at by its receipt: an RPC whose record of logs leaves the payment out does not hide it then (audit A4-J97).
 */
export type WatchTarget = { token: Address | null; to: Address; amount: bigint; need?: number; taken?: ReadonlyMap<Hex, Hex>; notMine?: ReadonlySet<Hex>; counted?: ReadonlySet<Hex>; own?: readonly Hex[] };

/** One incoming transfer. `payer` and `hash` are null when the coin arrived from inside another contract's call. */
export type Incoming = { hash: Hex | null; payer: Address | null; block: bigint; amount: bigint };

export type WatchState = {
  /** The block the watch began after. */
  start: bigint;
  /** The last block that has been looked at. */
  scanned: bigint;
  /**
   * The start is not yet agreed: only as many RPCs as are needed answered, far apart, and the watch began after the
   * higher. The lower answer then, the furthest it goes back to if every RPC later says a block before the start,
   * alike (audit A3-L13, review R-A2-2).
   */
  low?: bigint;
  /** The network's own coin only: the shop's balance at `start`, as the RPCs agreed. */
  startBalance?: bigint;
  /** The coin only: some transaction sent the shop the coin since the watch began. */
  sawIncoming?: boolean;
  /** Transfers of the amount that are not yet the payment: still being checked, or not under enough blocks. */
  candidates: Incoming[];
  /**
   * For a candidate (or one of `odd`), by its hash in lower case: the looks in a row at which the RPCs did not say alike that it went
   * through (audit A3-L14). Absent: none.
   */
  unseen?: Readonly<Record<string, number>>;
  /** Transactions that turned out not to be a payment (failed, or no Transfer of the amount to the shop). */
  refused: Hex[];
  found: Incoming | null;
  /** A candidate went through but is not yet under enough blocks. */
  confirmations: { have: number; need: number } | null;
  /** When `found` was found (ms), for looking at it a while longer. */
  foundAt?: number;
  /** The block hash of the receipt `found` was taken by, as the RPCs agreed: what it is remembered by (audit A2-L60). */
  foundBlockHash?: Hex;
  /** The payment that was found went away (the RPCs no longer have its receipt where it was). */
  gone: boolean;
  /** Transfers to the shop of a different amount, as enough RPCs say alike (audit A4-L19), newest last. */
  others: Incoming[];
  /** What the register's own transactions for other orders brought since the watch began (`notMine`), newest last. */
  earlier?: Incoming[];
  /** After `found`: further payments of the same amount (audit A4 C277). They are this order's too. */
  again?: (Incoming & { blockHash?: Hex })[];
  /** `others` by one RPC's record only: transactions still to be looked at before they are said (audit A4-L19). */
  odd?: Incoming[];
  /**
   * A token: the logs already read in the blocks that are read again (seenKey), so that one is taken in once. One let
   * go (A3-L14), turned away, or pushed out by the caps is not brought back by the next look at the same blocks
   * (review of LOG_OVERLAP, 2026-12-15). Those before the blocks read again are let go; at most MAX_SEEN.
   */
  seen?: string[];
};

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

/** Blocks read in one look. Token transfers are found by their logs; the coin needs each block's transactions. */
export const LOG_SPAN = 500n;
export const BLOCK_SPAN = 30n;
/** Blocks read again at each look, for an RPC that answered "nothing" before it had them (audit L12). */
export const OVERLAP = 2n;
/**
 * For a token, the blocks read again at each look: one call for the logs of all of them. A public RPC behind a load
 * balancer can name a block as its newest from one server and answer the logs from another that has not got that far,
 * with "nothing" rather than an error; two blocks again were not enough when that lasted longer than two blocks, and
 * the payment's log was then never read (2026-12-15, question 3 of the emulator check). About 13 minutes on Ethereum.
 */
export const LOG_OVERLAP = 64n;
/** How long a found payment is looked at again (audit L20, for the simple register too). */
export const KEEP_WATCH_MS = 120_000;
/** How long after a payment was found a second one of the same amount is looked for (audit A4 C277). */
export const READ_ON_MS = 10 * 60_000;
const MAX_OTHERS = 5;
const MAX_CANDIDATES = 4;
/**
 * Looks in a row (one each LOOK_EVERY_MS, 4 s, in the register: two minutes) after which a candidate that enough RPCs
 * say they have no receipt for is let go (audit A3-L14). Should it be real after all, as after a reorganisation, its
 * log is read again in the block it then goes into.
 */
export const DROP_UNSEEN_AFTER = 30;
const MAX_REFUSED = 16;
/** The most logs kept in `seen`: far more than a shop is paid in LOG_OVERLAP blocks. Past it, the oldest go first. */
export const MAX_SEEN = 256;

/**
 * A log, as `seen` keeps it: its block first (to let it go once it is behind the blocks read again). With what it
 * says: the same log told otherwise at a later look is another one (audit A4-L19; one with the amount changed, read
 * once, kept the real payment from ever being read).
 */
const seenKey = (block: bigint, hash: Hex | null, blockHash: Hex | null | undefined, index: number | null | undefined, payer: Address, amount: bigint) =>
  `${block}:${(hash ?? '').toLowerCase()}:${(blockHash ?? '').toLowerCase()}:${index ?? ''}:${payer.toLowerCase()}:${amount}`;
const seenBlock = (key: string) => BigInt(key.slice(0, key.indexOf(':')));

export type Reader = Pick<ChainClient, 'getBlockNumber' | 'getLogs' | 'getBlock' | 'getBalance' | 'getTransactionReceipt' | 'getCode'>;

/** The chain could not be asked well enough to go on: too few RPCs answered, or they did not agree. Looking goes on. */
export class TooFewAnswers extends Error {
  constructor() {
    super('Too few RPCs answered alike.');
  }
}

/** The shop's address has code: a payment in the coin cannot be checked there. */
export class CoinNotCheckable extends Error {
  constructor() {
    super('The address has code.');
  }
}

const needed = (clients: Reader[]) => Math.min(2, clients.length);

/**
 * How many blocks apart the newest blocks of the RPCs may be, when only as many answer as are needed, to be taken as
 * saying alike (audit A3-L13). Honest RPCs are a block or two apart. Also how far before what the RPCs say a start
 * that was not agreed may go back (review R-A2-2).
 */
export const START_SPREAD = 8n;
/**
 * How many blocks before a start that was not agreed the RPCs must all be to go back from it (audit A3-L13): an honest
 * RPC behind a load balancer can answer a block or two before what it answered before; one that lies low must not
 * bring the start back by it (A2-L60).
 */
const BACK_SLACK = 2n;

/** How much longer the other RPCs are waited for at the start, once enough of them have answered (audit A4-J203). */
export const START_GRACE_MS = 1_500;

/**
 * What each RPC answers, null for one that fails. One still silent START_GRACE_MS after the answers so far were
 * `enough` counts as having failed.
 */
function answers<T>(clients: Reader[], ask: (c: Reader) => Promise<T>, enough: (got: T[]) => boolean): Promise<(T | null)[]> {
  return new Promise((ok) => {
    const got: (T | null)[] = clients.map(() => null);
    let left = clients.length;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(grace);
      ok([...got]);
    };
    if (!left) done();
    const said = (i: number, x: T | null) => {
      got[i] = x;
      left -= 1;
      if (!left) done();
      else if (grace === undefined && enough(got.filter((y): y is T => y !== null))) grace = setTimeout(done, START_GRACE_MS);
    };
    clients.forEach((c, i) => void ask(c).then((x) => said(i, x), () => said(i, null)));
  });
}

/** Whether enough of these newest blocks are close to each other. */
const closeEnough = (n: number) => (blocks: bigint[]) => {
  const high = [...blocks].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  return high.some((h, i) => i + n <= high.length && h - high[i + n - 1] <= START_SPREAD);
};

/**
 * The newest block of the least advanced RPC that answered, and that RPC (one more than START_SPREAD behind what enough
 * others have alike is not counted, where more answered than are needed: audit A4-I84); the newest block any of them
 * has; and the newest block that enough of them have alike (`agreed`, audit A2-L60, A3-L13): the highest that `needed` of them
 * have, where more answered than are needed, so that one far ahead or far behind is outvoted; where only as many
 * answered as are needed, the highest when they are close (one a little low does not bring the start back, review
 * R-A2-1), and null when they are far apart (which one is wrong cannot be told). Throws when too few answer.
 * `starting`: one that is silent is not waited for once enough others are close (audit A4-J203).
 */
async function heads(clients: Reader[], starting = false): Promise<{ head: bigint; primary: Reader; newest: bigint; agreed: bigint | null }> {
  // Asked each time (audit A4-I87): viem keeps the number for 4 s by the phone's clock, and gave the same one for as long
  // as that clock had been moved back, while no payment was seen.
  const ask = (c: Reader) => c.getBlockNumber({ cacheTime: 0 });
  const n = needed(clients);
  const got = await (starting ? answers(clients, ask, closeEnough(n)) : Promise.all(clients.map((c) => ask(c).catch(() => null))));
  const answered = got.flatMap((h, i) => (h === null ? [] : [{ h, c: clients[i] }]));
  if (!clients.length || answered.length < n) throw new TooFewAnswers();
  const high = answered.map((a) => a.h).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  const agreed = answered.length > n ? high[n - 1] : high[0] - high[n - 1] > START_SPREAD ? null : high[0];
  const counted = agreed !== null && answered.length > n ? answered.filter((a) => a.h + START_SPREAD >= agreed) : answered;
  const least = counted.reduce((a, b) => (b.h < a.h ? b : a));
  return { head: least.h, primary: least.c, newest: high[0], agreed };
}

/** The shop's balance at a block, as enough RPCs say alike; null when they say different things. */
async function balanceAt(clients: Reader[], address: Address, blockNumber: bigint): Promise<bigint | null> {
  // A balance no chain can hold is no answer, as when the read throws (audit A2-L18).
  const got = (await Promise.all(clients.map((c) => readCoinBalance(c, { address, blockNumber }).catch(() => null)))).filter((b): b is bigint => b !== null);
  if (got.length < needed(clients)) throw new TooFewAnswers();
  return got.every((b) => b === got[0]) ? got[0] : null;
}

/** A balance that too few RPCs could give is not known, as when they say different things: null. */
const unknownIfTooFew = (e: unknown): null => {
  if (e instanceof TooFewAnswers) return null;
  throw e;
};

/**
 * Where the watch begins: payments are looked for in the blocks after the newest one enough RPCs have now, so that an
 * RPC that lags or answers low does not bring back a payment made before the order (audit A2-L60, review R-A2-1), and
 * one that answers far too high does not hide the payment (audit A3-L13). Where that cannot be told yet, after the
 * newest one any RPC has, with the lower answer kept (`low`). For the coin, the shop's balance at that block is read
 * at a later look, once every RPC that answers has the block.
 */
export async function startWatch(clients: Reader[], target: WatchTarget): Promise<WatchState> {
  const n = needed(clients);
  // Side by side: one that is silent costs START_GRACE_MS once, not twice.
  const [told, codes] = await Promise.all([heads(clients, true), target.token ? null : answers(clients, (c) => c.getCode({ address: target.to }), (got) => got.length >= n)]);
  const start = told.agreed ?? told.newest;
  if (codes) {
    // A shop delegated to Calibur v1.0.0 on a chain of 「手数料はお店」 (as a customer of it somewhere) is a plain
    // address for the coin: that code only takes ETH in, and moves it only for the shop's own key (docs/EIP7702.md §6).
    const sponsored = isSponsoredChain((clients[0] as { chain?: { id: number } } | undefined)?.chain?.id);
    if (codes.some((code) => code && code !== '0x' && !(sponsored && isCaliburAccount(code)))) throw new CoinNotCheckable();
    if (codes.filter((code) => code !== null).length < n) throw new TooFewAnswers();
  }
  return { start, scanned: start, ...(told.agreed === null ? { low: told.head } : null), ...(target.token ? null : { sawIncoming: false }), candidates: [], refused: [], found: null, confirmations: null, gone: false, others: [] };
}

const notIn = (list: Incoming[], more: Incoming[]) => {
  const known = new Set(list.map((o) => o.hash));
  return more.filter((x) => !x.hash || !known.has(x.hash));
};

const unseenKey = (c: Incoming) => (c.hash ?? '').toLowerCase();

/**
 * The candidates kept when there are more than `max`: those the RPCs did not say went through for the most
 * looks in a row go first, so that logs of transactions no RPC has a receipt for cannot keep every place from a payment
 * that comes later (audit A3-L14); among the rest, the older are kept, as before, so that new logs cannot push out a
 * payment that is being counted. The order is kept. `newest`: among the rest the newer are kept, as for transfers of
 * another amount (`odd`, `others`).
 */
function keepRoom(list: Incoming[], unseen: Readonly<Record<string, number>>, max = MAX_CANDIDATES, newest = false): Incoming[] {
  if (list.length <= max) return list;
  const kept = new Set(
    list
      .map((c, i) => ({ i, u: unseen[unseenKey(c)] ?? 0 }))
      .sort((a, b) => a.u - b.u || (newest ? b.i - a.i : a.i - b.i))
      .slice(0, max)
      .map((x) => x.i),
  );
  return list.filter((_, i) => kept.has(i));
}

async function readToken(client: Reader, target: WatchTarget & { token: Address }, from: bigint, to: bigint): Promise<(Incoming & { key: string })[]> {
  const logs = await client.getLogs({ address: target.token, event: TRANSFER, args: { to: target.to }, fromBlock: from, toBlock: to });
  const incoming: (Incoming & { key: string })[] = [];
  for (const log of logs) {
    const { from: payer, value } = log.args;
    // A log still waiting for its block has no number; it is seen again once it is in one. One outside the blocks
    // asked for is not read (audit A2-L64).
    if (payer === undefined || value === undefined || log.blockNumber === null || log.blockNumber < from || log.blockNumber > to || value === 0n) continue;
    incoming.push({ hash: log.transactionHash, payer: getAddress(payer), block: log.blockNumber, amount: value, key: seenKey(log.blockNumber, log.transactionHash, log.blockHash, log.logIndex, payer, value) });
  }
  return incoming;
}

/** A transaction's value from a block, or a throw when no chain can carry it (below 0 or above a uint256; audit A2-L18). */
function chainValue(value: bigint): bigint {
  if (typeof value !== 'bigint' || value < 0n || value > maxUint256) throw new Error('No chain can carry this value.');
  return value;
}

const isDeposit = (tx: { type?: unknown; typeHex?: unknown }) => tx.type === 'deposit' || tx.typeHex === '0x7e';

async function readCoin(client: Reader, target: WatchTarget, from: bigint, to: bigint): Promise<Incoming[]> {
  const incoming: Incoming[] = [];
  for (let n = from; n <= to; n += 1n) {
    const block = await client.getBlock({ blockNumber: n, includeTransactions: true });
    for (const tx of block.transactions) {
      // A value no chain can carry (below 0, above a uint256) is no answer, as a block that cannot be read: viem takes
      // the node's number as it is (audit A2-L18).
      chainValue(tx.value);
      if (!tx.to || getAddress(tx.to) !== getAddress(target.to) || tx.value === 0n) continue;
      // An OP-stack deposit is made on another chain: its value is not the coin arriving (audit H4).
      if (isDeposit(tx)) continue;
      incoming.push({ hash: tx.hash, payer: getAddress(tx.from), block: n, amount: tx.value });
    }
  }
  return incoming;
}

type Receipt = Awaited<ReturnType<Reader['getTransactionReceipt']>>;
/** `alike`: every RPC's copy of the receipt that says what `receipt` says (the same block and block hash), one each. */
type Said = { receipt: Receipt | null; alike: Receipt[]; failed: boolean; none: boolean };

const notFound = (e: unknown) => e instanceof Error && e.name === 'TransactionReceiptNotFoundError';

/**
 * What enough RPCs say alike about a transaction: the receipt of it having gone through (the same block and block
 * hash), that it failed, or that they have no receipt for it. Null and false while they do not agree.
 */
async function agreedReceipt(clients: Reader[], hash: Hex): Promise<Said> {
  const got = await Promise.all(clients.map((c) => c.getTransactionReceipt({ hash }).then((r) => r ?? ('none' as const), (e: unknown) => (notFound(e) ? ('none' as const) : null))));
  const answered = got.filter((r): r is Receipt | 'none' => r !== null);
  const n = needed(clients);
  if (answered.length < n) throw new TooFewAnswers();
  const none = answered.filter((r) => r === 'none').length >= n;
  const receipts = answered.filter((r): r is Receipt => r !== 'none');
  const failed = receipts.filter((r) => r.status !== 'success' || isDeposit(r)).length >= n;
  const ok = receipts.filter((r) => r.status === 'success' && !isDeposit(r));
  const receipt = ok.find((r) => ok.filter((x) => x.blockNumber === r.blockNumber && x.blockHash === r.blockHash).length >= n) ?? null;
  const alike = receipt ? ok.filter((x) => x.blockNumber === receipt.blockNumber && x.blockHash === receipt.blockHash) : [];
  return { receipt, alike, failed, none };
}

type Block = Awaited<ReturnType<typeof blockAt>>;
const blockAt = (client: Reader, blockNumber: bigint) => client.getBlock({ blockNumber, includeTransactions: true });

/** What the shop itself spent in a block (what it sent, and its fees), to be added back to the change of its balance. */
async function spentBy(client: Reader, shop: Address, block: Block): Promise<bigint> {
  let spent = 0n;
  for (const tx of block.transactions) {
    if (getAddress(tx.from) !== getAddress(shop)) continue;
    const r = await client.getTransactionReceipt({ hash: tx.hash });
    // A value, gas or gas price no chain can hold is no answer, as when the receipt cannot be read (audit A2-L18).
    spent += (r.status === 'success' ? chainValue(tx.value) : 0n) + chainFee(r.gasUsed) * chainFee(r.effectiveGasPrice);
  }
  return spent;
}

/** One transfer to the shop inside a transaction. */
type Brought = { payer: Address; amount: bigint };

/** The token's own Transfers to the shop in one RPC's copy of a receipt. A copy that cannot be read says none. */
function tokenIn(r: Receipt, token: Address, shop: Address): Brought[] {
  try {
    return parseEventLogs({ abi: [TRANSFER], logs: r.logs, strict: true })
      .filter((l) => getAddress(l.address) === getAddress(token) && getAddress(l.args.to) === getAddress(shop) && l.args.value > 0n)
      .map((l) => ({ payer: getAddress(l.args.from), amount: l.args.value }));
  } catch {
    return [];
  }
}

/** What the transaction sent the shop in the coin, by one RPC's block; null when what it says there cannot be read. */
function coinIn(block: Block, shop: Address, hash: Hex): Brought[] | null {
  try {
    return block.transactions
      .filter((tx) => tx.hash.toLowerCase() === hash.toLowerCase() && !!tx.to && getAddress(tx.to) === getAddress(shop) && chainValue(tx.value) > 0n)
      .map((tx) => ({ payer: getAddress(tx.from), amount: tx.value }));
  } catch {
    return null;
  }
}

/** The transfers that at least `n` of the copies have (one that a copy has twice counts as two). */
function inCopies(copies: Brought[][], n: number): Brought[] {
  const by = new Map<string, { b: Brought; n: number }>();
  for (const copy of copies) {
    const times = new Map<string, number>();
    for (const b of copy) {
      const same = `${b.payer}:${b.amount}`;
      const nth = (times.get(same) ?? 0) + 1;
      times.set(same, nth);
      const was = by.get(`${same}:${nth}`);
      by.set(`${same}:${nth}`, { b, n: (was?.n ?? 0) + 1 });
    }
  }
  return [...by.values()].filter((x) => x.n >= n).map((x) => x.b);
}

/** What enough RPCs say of a transaction. `payer`: who paid the amount, as they say. `others`: other amounts it brought. */
type Verdict = { is: 'yes' | 'no' | 'unsure'; payer?: Address; others?: Brought[] };

/**
 * What the copies say (audit A4-L19): the amount is among the transfers that enough of them have ('yes', with its
 * payer: the one the record named, if it is one of them), or enough of them do not have it ('no', with the other
 * amounts they say alike).
 */
function readCopies(clients: Reader[], target: WatchTarget, c: Incoming, copies: Brought[][]): Verdict {
  const n = needed(clients);
  const alike = inCopies(copies, n);
  const exact = alike.filter((b) => b.amount === target.amount);
  if (exact.length) return { is: 'yes', payer: (exact.find((b) => b.payer === c.payer) ?? exact[0]).payer };
  if (copies.filter((copy) => !copy.some((b) => b.amount === target.amount)).length < n) return { is: 'unsure' };
  return { is: 'no', others: alike };
}

/**
 * Whether a transaction that went through is the payment, and who paid (audit A4-L19): for a token, its receipt has the
 * token's own Transfer of the amount to the shop; for the coin, its block has it sending the amount to the shop, whose
 * balance rose there by at least that. Read in the copies of enough RPCs (two where the network has two), not in one
 * RPC's alone (audit A2-L64, A4-I84). 'unsure' while they do not agree.
 */
async function proves(clients: Reader[], target: WatchTarget, c: Incoming, r: Receipt, alike: Receipt[]): Promise<Verdict> {
  const { token, to } = target;
  if (token) return readCopies(clients, target, c, alike.map((x) => tokenIn(x, token, to)));
  const n = needed(clients);
  const read = await Promise.all(
    clients.map(async (client) => {
      const block = await blockAt(client, r.blockNumber).catch(() => null);
      // Another block of that number than the receipt's (a reorganisation in between) says nothing of the transaction.
      if (!block || (block.hash && r.blockHash && block.hash.toLowerCase() !== r.blockHash.toLowerCase())) return null;
      const copy = coinIn(block, to, c.hash!);
      return copy && { client, block, copy };
    }),
  );
  const got = read.filter((x) => x !== null);
  if (got.length < n) throw new TooFewAnswers();
  const sent = readCopies(clients, target, c, got.map((x) => x.copy));
  if (sent.is !== 'yes') return sent;
  // An RPC that is not an archive lets the state of a block go after some 128 blocks: a payment looked at only then (one
  // RPC had been far behind) goes by the blocks alone, instead of never being taken (audit A4-I84).
  const balances = await Promise.all([balanceAt(clients, to, r.blockNumber), balanceAt(clients, to, r.blockNumber - 1n)]).catch(unknownIfTooFew);
  if (!balances) return sent;
  const [after, before] = balances;
  if (after === null || before === null) return { is: 'unsure' };
  // The least the RPCs say the shop spent: one RPC cannot make a payment that did not arrive look as if it did.
  const spent = (await Promise.all(got.slice(0, n).map((x) => spentBy(x.client, to, x.block)))).reduce((a, b) => (b < a ? b : a));
  return after + spent - before >= target.amount ? sent : { is: 'no' };
}

const withoutUnseen = ({ unseen: _, ...rest }: WatchState): WatchState => rest;
const withoutOdd = ({ odd: _, ...rest }: WatchState): WatchState => rest;
const withEarlier = (state: WatchState, more: Incoming[]) => (more.length ? { earlier: [...(state.earlier ?? []), ...notIn(state.earlier ?? [], more)].slice(-MAX_OTHERS) } : null);
const withOdd = (odd: Incoming[]) => (odd.length ? { odd } : null);

/**
 * A start that was not agreed (audit A3-L13): kept once enough RPCs have it alike; gone back from once every RPC says
 * a block before it, alike, and enough of them well before it (the higher one was wrong; a lower one that lies again
 * while the other still has the start does not bring the start back, A2-L60). It goes back to the lower answer at the
 * start, but no further than START_SPREAD before what the RPCs then say: that lower answer may be the lie, and an
 * honest RPC that steps back a few blocks once must not bring the start back to it (review R-A2-2). While neither,
 * nothing is read: the least advanced RPC is before the start. One that keeps naming a block far ahead keeps it so for
 * as long as it does; once it stops, the watch goes back, and a payment from then on is found (one made while it
 * still lied, if it stopped within START_SPREAD blocks of the order).
 */
function settledStart(state: WatchState, told: { newest: bigint; agreed: bigint | null }): WatchState {
  if (state.low === undefined || told.agreed === null) return state;
  const { low, ...rest } = state;
  if (told.agreed >= state.start) return rest;
  if (told.newest >= state.start || told.agreed + BACK_SLACK >= state.start) return state;
  const back = low > told.agreed - START_SPREAD ? low : told.agreed - START_SPREAD;
  return { ...rest, start: back, scanned: back };
}

/**
 * One look at the chain: the blocks since the last look (and the last two again), up to a span, no further than
 * the least advanced RPC has; then each candidate by its receipt. Once a payment is found, it is looked at again
 * for KEEP_WATCH_MS. Throws `TooFewAnswers` when the chain cannot be asked well enough.
 */
export async function lookAgain(clients: Reader[], target: WatchTarget, was: WatchState, now = Date.now()): Promise<WatchState> {
  const need = target.need ?? 1;
  if (was.found) {
    if (was.gone || !was.found.hash || now - (was.foundAt ?? now) > KEEP_WATCH_MS) return was;
    const said = await agreedReceipt(clients, was.found.hash);
    const moved = said.receipt !== null && said.receipt.blockNumber !== was.found.block;
    return said.none || said.failed || moved ? { ...was, gone: true } : was;
  }
  const told = await heads(clients);
  const { head, primary } = told;
  const state = settledStart(was, told);
  let next: WatchState = state;
  // The coin: the shop's balance where the watch began, once every RPC that answers has that block (audit A2-L60).
  // While they say different things, or too few can say (one got there only after the others let that block's state
  // go), it is left unread and asked again next time: it is only for the coin from inside a contract's call.
  if (!target.token && next.startBalance === undefined && head >= state.start) {
    const balance = await balanceAt(clients, target.to, state.start).catch(unknownIfTooFew);
    if (balance !== null) next = { ...next, startBalance: balance };
  }
  const span = target.token ? LOG_SPAN : BLOCK_SPAN;
  const again = target.token ? LOG_OVERLAP : OVERLAP;
  const from = state.scanned - again + 1n > state.start + 1n ? state.scanned - again + 1n : state.start + 1n;
  const to = head - state.scanned > span ? state.scanned + span : head;
  if (to >= from) {
    // The coin: blocks are read only when the balance is not the same over them, as the RPCs say. When they say
    // different things, or too few can say, the blocks are read: what is in them is still proved one by one below.
    let changed = true;
    if (!target.token) {
      const [a, b] = await Promise.all([balanceAt(clients, target.to, from - 1n).catch(unknownIfTooFew), balanceAt(clients, target.to, to).catch(unknownIfTooFew)]);
      changed = a === null || b === null || a !== b;
    }
    if (changed) {
      let incoming: Incoming[];
      if (target.token) {
        // A log read at an earlier look is not taken in again (`seen`): what became of it then stands.
        const read = await readToken(primary, { ...target, token: target.token }, from, to);
        const seen = new Set(state.seen ?? []);
        incoming = read.filter((x) => !seen.has(x.key)).map(({ key: _, ...x }) => x);
        const kept = [...(state.seen ?? []).filter((k) => seenBlock(k) >= from), ...read.map((x) => x.key).filter((k) => !seen.has(k))];
        next = { ...next, seen: kept.slice(-MAX_SEEN) };
      } else incoming = await readCoin(primary, target, from, to);
      const refused = new Set(state.refused);
      const open = incoming.filter((x) => !(x.hash && (refused.has(x.hash) || target.counted?.has(x.hash.toLowerCase() as Hex))));
      const candidates = keepRoom([...state.candidates, ...notIn(state.candidates, open.filter((x) => x.amount === target.amount))], state.unseen ?? {});
      // Of another amount, by this one record: looked at below before it is said, or taken as the payment it was.
      // One entry for a transaction, however many amounts it brought: its receipt is what says them all (A4-L19).
      const others = open.filter((x, i) => x.amount !== target.amount && open.findIndex((y) => y.hash === x.hash && y.amount !== target.amount) === i);
      const odd = [...(state.odd ?? []), ...notIn([...(state.odd ?? []), ...state.others], others)];
      next = {
        ...withoutOdd(next),
        candidates,
        ...withOdd(keepRoom(notIn(candidates, odd), state.unseen ?? {}, MAX_OTHERS, true)),
        ...(target.token ? null : { sawIncoming: state.sawIncoming || incoming.length > 0 }),
      };
    }
    if (to > state.scanned) next = { ...next, scanned: to };
  }
  // The coin from inside a contract's call: no transaction to name, only exactly the amount more than when the watch
  // began, with no transaction sending the shop the coin meanwhile, at a block already under enough of them.
  if (!target.token && next.startBalance !== undefined && !next.sawIncoming && !next.candidates.length) {
    const settled = head - BigInt(need) + 1n;
    if (settled > state.start && settled <= next.scanned) {
      const balance = await balanceAt(clients, target.to, settled);
      if (balance !== null && balance - next.startBalance === target.amount) {
        return { ...next, found: { hash: null, payer: null, block: settled, amount: target.amount }, foundAt: now, confirmations: null };
      }
    }
  }
  // In a block at or before the one the watch began after, or the receipt an earlier order was paid by (the same
  // transaction in the same block): not this order's payment (audit A2-L60).
  const isEarlier = (hash: Hex, receipt: Receipt) => {
    const takenIn = target.taken?.get(hash.toLowerCase() as Hex);
    return receipt.blockNumber <= state.start || (!!takenIn && takenIn === receipt.blockHash?.toLowerCase());
  };
  // Sent by the register itself for another order: what it brought is said as that (audit A4 C276).
  const notMine = (hash: Hex | null) => !!hash && !!target.notMine?.has(hash.toLowerCase() as Hex);
  const ofOthers: Incoming[] = [];
  const refused: Hex[] = [];
  const unseen: Record<string, number> = {};
  // Transfers of another amount, by one RPC's record: said once enough RPCs say them alike, or taken as a candidate
  // when they say it was the amount (audit A4-L19). While they cannot say, looked at again, for DROP_UNSEEN_AFTER looks.
  if (next.odd?.length) {
    const looked = await Promise.all(
      next.odd.map(async (c) => {
        const said = await agreedReceipt(clients, c.hash!).catch(unknownIfTooFew);
        if (!said) return { c, is: 'unsure' as const, none: false };
        if (said.failed || (said.receipt && isEarlier(c.hash!, said.receipt))) return { c, is: 'no' as const };
        if (!said.receipt) return { c, is: 'unsure' as const, none: said.none };
        return { c: { ...c, block: said.receipt.blockNumber }, ...((await proves(clients, target, c, said.receipt, said.alike).catch(() => null)) ?? { is: 'unsure' as const }) };
      }),
    );
    const still: Incoming[] = [];
    const told: Incoming[] = [];
    const exact: Incoming[] = [];
    for (const v of looked) {
      if (v.is === 'yes') exact.push({ ...v.c, amount: target.amount, payer: ('payer' in v ? v.payer : undefined) ?? v.c.payer });
      else if (v.is === 'no') {
        const others = ('others' in v ? v.others : undefined) ?? [];
        // Nothing for the shop in it after all (or it failed, or is an earlier order's): not looked at again.
        if (!others.length) refused.push(v.c.hash!);
        for (const o of others) (notMine(v.c.hash) ? ofOthers : told).push({ hash: v.c.hash, payer: o.payer, block: v.c.block, amount: o.amount });
      } else {
        const looks = (next.unseen?.[unseenKey(v.c)] ?? 0) + 1;
        // As a candidate (A3-L14): let go only once enough RPCs say they have no receipt for it.
        if ('none' in v && v.none && looks >= DROP_UNSEEN_AFTER) continue;
        unseen[unseenKey(v.c)] = looks;
        still.push(v.c);
      }
    }
    next = {
      ...withoutOdd(next),
      ...withOdd(still),
      candidates: keepRoom([...next.candidates, ...notIn(next.candidates, exact)], next.unseen ?? {}),
      others: [...next.others, ...told].slice(-MAX_OTHERS),
    };
  }
  // What the register sent for this order is a candidate as soon as enough RPCs have it in a block (audit A4-J97).
  if (target.own?.length) {
    const known = new Set([...next.candidates.map((c) => c.hash), ...next.refused, ...(target.counted ?? [])].map((h) => h?.toLowerCase()));
    const own = await Promise.all(
      target.own
        .filter((h) => !known.has(h.toLowerCase()))
        .map(async (hash) => {
          const said = await agreedReceipt(clients, hash).catch(unknownIfTooFew);
          return said?.receipt ? [{ hash, payer: null, block: said.receipt.blockNumber, amount: target.amount }] : [];
        }),
    );
    if (own.flat().length) next = { ...next, candidates: keepRoom([...own.flat(), ...next.candidates], next.unseen ?? {}) };
  }
  // Each candidate, by its receipt (audit H4), as the RPCs agree on it (audit L12), under enough blocks.
  let confirmations: WatchState['confirmations'] = null;
  const left: Incoming[] = [];
  for (const c of next.candidates) {
    const said = await agreedReceipt(clients, c.hash!);
    // Not said alike to have gone through (audit A3-L14): counted; let go once enough RPCs have said for long enough
    // that they have no receipt for it. Not refused: should it go into a block later, it is taken in again.
    if (!said.receipt && !said.failed) {
      const looks = (next.unseen?.[unseenKey(c)] ?? 0) + 1;
      if (said.none && looks >= DROP_UNSEEN_AFTER) continue;
      unseen[unseenKey(c)] = looks;
    }
    const earlier = !!said.receipt && isEarlier(c.hash!, said.receipt);
    const verdict: Verdict = said.failed || earlier ? { is: 'no' } : said.receipt ? await proves(clients, target, c, said.receipt, said.alike) : { is: 'unsure' };
    if (verdict.is === 'no') {
      refused.push(c.hash!);
      // One RPC's record had the amount, and it was another one: said as that (audit A4-L19).
      const block = said.receipt?.blockNumber ?? c.block;
      const brought = (verdict.others ?? []).map((o) => ({ hash: c.hash, payer: o.payer, block, amount: o.amount }));
      if (notMine(c.hash)) ofOthers.push(...brought);
      else next = { ...next, others: [...next.others, ...notIn(next.others, brought)].slice(-MAX_OTHERS) };
      continue;
    }
    if (verdict.is === 'yes' && said.receipt && notMine(c.hash)) {
      refused.push(c.hash!);
      ofOthers.push({ ...c, payer: verdict.payer ?? c.payer, block: said.receipt.blockNumber });
      continue;
    }
    left.push(c);
    if (verdict.is !== 'yes' || !said.receipt) continue;
    const have = confirmationsOf(said.receipt.blockNumber, head);
    // The other candidates of this look are kept: another payment of the amount is said too (audit A4 C277).
    if (have >= need) return { ...withoutUnseen(next), ...withEarlier(next, ofOthers), candidates: next.candidates.filter((x) => x !== c && !refused.includes(x.hash!)), found: { ...c, payer: verdict.payer ?? c.payer, block: said.receipt.blockNumber }, foundAt: now, foundBlockHash: said.receipt.blockHash, confirmations: null, refused: [...next.refused, ...refused].slice(-MAX_REFUSED) };
    if (!confirmations || have > confirmations.have) confirmations = { have, need };
  }
  return { ...withoutUnseen(next), ...withEarlier(next, ofOthers), candidates: left, ...(Object.keys(unseen).length ? { unseen } : null), confirmations, refused: [...next.refused, ...refused].slice(-MAX_REFUSED) };
}

/**
 * What a transaction of the register's own brought `to`, in any of `tokens`, as enough RPCs say alike (audit A4 J23):
 * empty when it brought nothing, 'none' when it is in no block. Null while they do not say, or say different things.
 */
export async function broughtBy(clients: Reader[], hash: Hex, tokens: Address[], to: Address): Promise<{ token: Address; amount: bigint }[] | 'none' | null> {
  const said = await agreedReceipt(clients, hash);
  if (said.failed) return [];
  if (!said.receipt) return said.none ? 'none' : null;
  const out: { token: Address; amount: bigint }[] = [];
  for (const token of tokens) {
    const copies = said.alike.map((r) => tokenIn(r, token, to));
    const alike = inCopies(copies, needed(clients));
    if (alike.length !== inCopies(copies, 1).length) return null;
    out.push(...alike.map((b) => ({ token, amount: b.amount })));
  }
  return out;
}

/**
 * After the payment was found: one more look for payments of the same amount, for READ_ON_MS (audit A4 C277). A
 * customer whose wallet sent twice, or a second one who read the same QR, was not told of, and the second payment could
 * be taken for the next order's. They are looked for and proved as the first was, and go to `again`.
 */
export async function lookForMore(clients: Reader[], target: WatchTarget, was: WatchState, now = Date.now()): Promise<WatchState> {
  if (!was.found?.hash || was.gone || now - (was.foundAt ?? now) > READ_ON_MS) return was;
  const again = was.again ?? [];
  const counted = new Set([was.found, ...again].flatMap((x) => (x.hash ? [x.hash.toLowerCase() as Hex] : [])));
  const next = await lookAgain(clients, { ...target, counted }, { ...was, found: null, confirmations: null }, now);
  const more = next.found ? { again: [...again, { ...next.found, blockHash: next.foundBlockHash }] } : null;
  return { ...next, found: was.found, foundAt: was.foundAt, foundBlockHash: was.foundBlockHash, confirmations: null, ...more };
}
