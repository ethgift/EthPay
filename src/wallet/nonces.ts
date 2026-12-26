import type { Address } from 'viem';

import { freeNonce, outWithNumber } from '@/core/activity/activity';
import { txNetwork, type NetworkId } from '@/core/chain/networks';

import { getActivityStore, ownRecord } from './activityStore';
import { getClient } from './chainState';
import { opinions, publicOpinions } from './opinions';

/**
 * The one place a transaction number (nonce) is handed out, per account and network
 * (docs/security/fixes/clock-send.md §4; audit M10, R2-L19). Every way the wallet sends a new transaction (the send
 * screen, a site's, a coupon, a contract shop's, a step of an extension) takes its number here, one at a time, and
 * writes the transaction in the activity list with its number and hash before the next number is handed out: so no
 * two of them ever get the same number, whatever the RPC's count says in between.
 */
const lines = new Map<string, Promise<void>>();

/**
 * By account and network, the number after the highest that a transaction this app sent was seen using in a block
 * (audit A2-L42). In memory only, never read from storage.
 */
const usedUpTo = new Map<string, number>();

/**
 * How long a public RPC's counts are waited for before the number is given without them (audit A2-L42). The watcher
 * waits as long for their receipts and counts in its look before a strike, and for their receipts in its vote on a
 * cancel's receipt (txActivity; audit A2-L25).
 */
export const COUNT_WAIT_MS = 1_500;

/**
 * How long the usual client is waited for (audit A4-L71): past two endpoints that never answer (10 s each) with some
 * time for the third. Without this a send could wait a minute, and go out long after its screen was left. Past it no
 * number is given, and nothing is signed or sent.
 */
export const NUMBER_WAIT_MS = 25_000;

/** `p`, or null when it fails or has not settled within `ms` (a copy of feeQuote's: tests stand in for that module). */
export const within = <T,>(ms: number, p: Promise<T>): Promise<T | null> =>
  new Promise((resolve) => {
    const id = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      () => {
        clearTimeout(id);
        resolve(null);
      },
    );
  });

/** `p`, or its error; an error of its own when it has not settled within NUMBER_WAIT_MS. */
const inTime = <T,>(p: Promise<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('The transaction number timed out.')), NUMBER_WAIT_MS);
    p.then(resolve, reject).finally(() => clearTimeout(id));
  });

/**
 * A transaction this app sent is in a block with `nonce` (txActivity's watcher, before it ends the record): no number at
 * or below it is handed out again, also while the public RPCs are a block behind and do not count it yet (audit A2-L42).
 */
export function nonceUsed(networkId: NetworkId, from: Address, nonce: number): void {
  const key = `${networkId}:${from.toLowerCase()}`;
  usedUpTo.set(key, Math.max(usedUpTo.get(key) ?? 0, nonce + 1));
}

/**
 * Hands a number to `fn`, one caller at a time for the same account and network. `fn` must have written its
 * transaction in the activity list (with the number) before it returns: the next caller counts it as taken.
 */
export async function withNonce<T>(networkId: NetworkId, from: Address, fn: (nonce: number) => Promise<T>): Promise<T> {
  const key = `${networkId}:${from.toLowerCase()}`;
  const before = lines.get(key) ?? Promise.resolve();
  let done!: () => void;
  const mine = new Promise<void>((r) => (done = r));
  const tail = before.then(() => mine);
  lines.set(key, tail);
  await before;
  try {
    return await fn(await nextNonce(networkId, from));
  } finally {
    done();
    if (lines.get(key) === tail) lines.delete(key);
  }
}

/**
 * The next number: the RPC's count of the account's transactions (those waiting in its pool included), past every
 * number this app's own transactions still out hold. One server's counts are not taken alone (audit A2-L42): the public
 * RPCs (rpcs[1] and rpcs[2], A2-L3) are asked side by side, each waited for COUNT_WAIT_MS at most, and the number is
 * never above what two servers count: the lower middle of the pending counts (the lower of two, the middle of three),
 * not below the lower middle of the counts in blocks, nor below a number this app saw used in a block (nonceUsed). A
 * number too high is never carried out until the gap is filled, and everything after it waits. With no public answer, as
 * before: a pending count far ahead of what is in blocks, with nothing of this app's to explain it, may be an RPC
 * making it up: one more RPC is asked then, and the lower count used. Throws when the usual client's count cannot be
 * had (in NUMBER_WAIT_MS), or the network is gone (never another chain's count in its place, audit A2-M6): nothing is signed then.
 *
 * As the public RPCs answered when probed on 2026-12-12, only rpcs[1] (drpc) gave counts on Ethereum and Polygon
 * (cloudflare-eth.com answered errors, polygon-rpc.com wanted a key): there the number was never above the lower of
 * the usual client's count and drpc's, so drpc alone could make it too low. Such a transaction reaches no pool, waits
 * at 確認中 while drpc says so, and ends 送れず once drpc counts as the others: no money moves, and nothing is carried
 * out later by surprise (the approved trade-off, pinned in nonceCounts.regression). Since D130 (2026-12-13) those two
 * are Tenderly's public gateway, which gave counts when checked read-only that day: two public RPCs answer on
 * Ethereum and Polygon, as on Base, and one of them alone no longer makes the number too low. On Sepolia, a test
 * network, the public RPCs are rpcs[0] and rpcs[1] (opinions.ts); rpcs[1] was sepolia.drpc.org (refusing free use),
 * so the number was rpcs[0]'s count alone, and since D130 it is Tenderly's gateway there too.
 */
async function nextNonce(networkId: NetworkId, from: Address): Promise<number> {
  const network = txNetwork(networkId);
  const client = getClient(networkId);
  const [pending, latest, ...views] = await Promise.all([
    inTime(client.getTransactionCount({ address: from, blockTag: 'pending' })),
    inTime(client.getTransactionCount({ address: from, blockTag: 'latest' })).catch(() => null),
    ...publicOpinions(network).map((c) =>
      within(
        COUNT_WAIT_MS,
        Promise.resolve().then(() => Promise.all([c.getTransactionCount({ address: from, blockTag: 'pending' }), c.getTransactionCount({ address: from, blockTag: 'latest' })])),
      ),
    ),
  ]);
  const out = outWithNumber(getActivityStore().get(), from, networkId);
  // Only records this app sent itself hold a number (one put into the list by hand would make every send wait behind it).
  const taken: number[] = [];
  // One with the account's own authorization (「委任を取り消す」, 「残った鍵を消す」) uses two: the authorization in it is
  // signed for the next (audit A4, C288). By the mark set when it was sent, never by holdsAuthorization: a register's
  // payment with a customer's authorization uses one, and counting two would leave a gap.
  for (const r of out) if (await ownRecord(r)) taken.push(r.nonce as number, ...(r.authorization ? [(r.nonce as number) + 1] : []));
  let fromChain = pending;
  const seen = views.filter((v): v is [number, number] => v !== null);
  if (seen.length) {
    // (audit A2-L42) The usual client's counts and the public ones' [pending, latest], each taken at its lower middle.
    const lowMid = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];
    fromChain = Math.max(lowMid([...(latest !== null ? [latest] : []), ...seen.map((v) => v[1])]), lowMid([pending, ...seen.map((v) => v[0])]));
  } else if (latest !== null && pending - latest >= taken.length + 2) {
    const second = opinions(network)[1];
    const other = second ? await second.getTransactionCount({ address: from, blockTag: 'pending' }).catch(() => null) : null;
    if (other !== null) fromChain = Math.max(latest, Math.min(pending, other));
  }
  const key = `${networkId}:${from.toLowerCase()}`;
  // The local dev chain can start again from nothing (anvil restarted while the app runs): its count is then below a
  // number seen used before, which is forgotten. A real chain never goes back, so there it stands (review of A2-L42).
  if (networkId === 'local' && latest !== null && latest < (usedUpTo.get(key) ?? 0)) usedUpTo.delete(key);
  return freeNonce(Math.max(fromChain, usedUpTo.get(key) ?? 0), taken);
}

/** An added network was removed: the numbers seen used there may not be those of the next chain of that number (audit C335). */
export function forgetUsed(networkId: NetworkId): void {
  for (const key of [...usedUpTo.keys()]) if (key.startsWith(`${networkId}:`)) usedUpTo.delete(key);
}

/** For tests: forgets every caller still in line, and the numbers seen used. */
export function resetNonces(): void {
  lines.clear();
  usedUpTo.clear();
}
