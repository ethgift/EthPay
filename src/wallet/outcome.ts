import type { Address, Hex } from 'viem';

import type { Network } from '@/core/chain/networks';
import { noReceipt } from '@/core/chain/sendErrors';
import { waitForOutcome, type SendOutcome } from '@/core/tokens/transfer';

import { getClient } from './chainState';
import type { Receipt } from './landed';
import { opinions, publicOpinions } from './opinions';
import { rpcUrlFor } from './rpcKeys';
import { noteRpcDisagreement } from './rpcTrust';

/**
 * What became of a send (audit H3, auth-gates-rpc.md §3). One endpoint saying "turned back" was enough to show
 * 「送れませんでした」; if it lied, the owner sent again and paid twice.
 *
 * - confirmed: in, and it went through.
 * - failed: turned back, said by the usual endpoint and by a public one.
 * - unsure: the usual endpoint says turned back; no public one could say (or there is none): not to be sent again.
 * - pending: not in yet.
 */
export type SettledOutcome = SendOutcome | 'unsure';

const TRIES = 6;
const GAP_MS = 5_000;
let pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** For tests: how the pause between tries is made. */
export function setOutcomePause(p: ((ms: number) => Promise<void>) | null): void {
  pause = p ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
}

/**
 * What the public RPCs say of a transaction the usual one says was turned back: the receipt of one that says it went
 * through (believed, and the owner's own endpoint is marked as having disagreed); 'reverted' when one says turned back
 * and none says otherwise; 'unsure' when there is no answer for about 30 seconds; 'nobody' when there is no public RPC
 * to ask (a network the owner added).
 */
export async function askReverted(network: Network, hash: Hex, tries = TRIES): Promise<Receipt | 'reverted' | 'unsure' | 'nobody'> {
  const others = publicOpinions(network);
  if (!others.length) return 'nobody';
  for (let i = 0; i < tries; i++) {
    const got = await Promise.allSettled(others.map((c) => c.getTransactionReceipt({ hash })));
    const said = got.flatMap((g) => (g.status === 'fulfilled' && g.value ? [g.value] : []));
    const through = said.find((r) => r.status === 'success');
    if (through) {
      if (rpcUrlFor(network.id)) noteRpcDisagreement(network.id);
      return through;
    }
    if (said.length) return 'reverted';
    if (i + 1 < tries) await pause(GAP_MS);
  }
  return 'unsure';
}

/**
 * Whether a transaction that the usual RPC says went through without the payment (`pays`) brought it all the same, as
 * the public RPCs have it (audit A4-L139): true when one shows the payment in its receipt; false when none does and one
 * shows the receipt, or when they only fail, or there is nobody else to ask; null when one says that it is in no block
 * yet, and none shows it for about 30 seconds. `waits`: told once that this is being waited for.
 */
export async function askPaid(network: Network, hash: Hex, pays: (r: Receipt) => boolean, waits: () => void): Promise<boolean | null> {
  const others = publicOpinions(network);
  for (let i = 0; i < TRIES; i++) {
    if (i) await pause(GAP_MS);
    const said = await Promise.all(
      others.map((c) =>
        Promise.resolve()
          .then(() => c.getTransactionReceipt({ hash }))
          .then(
            (r) => r ?? 'none',
            (e) => (noReceipt(e) ? 'none' : null),
          ),
      ),
    );
    const seen = said.flatMap((r) => (r && r !== 'none' && r.transactionHash.toLowerCase() === hash.toLowerCase() ? [r] : []));
    if (seen.some((r) => r.status === 'success' && pays(r))) return true;
    if (seen.length || (!i && !said.includes('none'))) return false;
    if (!i) waits();
  }
  return null;
}

/**
 * Whether the payment came with one of those (one transaction, by each hash it was signed under), asked of every RPC of
 * the network side by side, so that none of them hides what another shows (audit A4-J97). True when one shows it in its
 * receipt; false when nobody does and two of them (all, where there are fewer) say so: a single one may be behind (audit
 * A4-J126). Each is asked by itself, not by the usual client: that one answers from the next RPC when its first is down,
 * and the word of the only one left was counted twice (audit A4-J163). While one does not answer, asked again for about
 * 30 seconds. Null when too few say.
 *
 * `number`: its account and number, while it may still get in. "No receipt" does not say then that it will not: one that
 * waits in a pool has none either (audit A4-J165). An RPC's "no receipt" counts then only when the same RPC had just
 * counted the number as used in a block, by whatever used it. In this order, and of the same RPC: the payment itself may
 * get in between the two questions, or an RPC that is a block behind may not have it yet (audit A4-J187).
 */
export async function askCame(network: Network, hashes: Hex[], pays: (r: Receipt) => boolean, number?: { from: Address; nonce: number }, tries = TRIES): Promise<boolean | null> {
  const everyone = opinions(network);
  // 'yet': no receipt, and its number is not used there.
  let said: (boolean | 'yet' | null)[] = [];
  for (let i = 0; i < tries; i++) {
    if (i) await pause(GAP_MS);
    said = await Promise.all(
      everyone.map(async (c) => {
        const count = number
          ? await Promise.resolve()
              .then(() => c.getTransactionCount({ address: number.from, blockTag: 'latest' }))
              .catch(() => null)
          : Infinity;
        if (count === null) return null;
        const each = await Promise.all(
          hashes.map((hash) =>
            Promise.resolve()
              .then(() => c.getTransactionReceipt({ hash }))
              .then(
                (r) => !!r && r.transactionHash.toLowerCase() === hash.toLowerCase() && r.status === 'success' && pays(r),
                (e) => (noReceipt(e) ? false : null),
              ),
          ),
        );
        return each.includes(true) || (each.includes(null) ? null : count > (number?.nonce ?? 0) ? false : 'yet');
      }),
    );
    if (said.includes(true)) return true;
    if (!said.includes(null)) break;
  }
  return said.filter((s) => s === false).length >= Math.min(2, everyone.length) ? false : null;
}

/** Asks the public RPCs again, only when the usual one said "turned back" (askReverted). */
export async function settleOutcome(network: Network, hash: Hex, first: SendOutcome, tries = TRIES): Promise<SettledOutcome> {
  if (first !== 'failed') return first;
  const said = await askReverted(network, hash, tries);
  return said === 'reverted' ? 'failed' : said === 'unsure' || said === 'nobody' ? 'unsure' : 'confirmed';
}

/** Waits for the receipt on the usual client, then settles a "turned back" as above. */
export async function waitAndSettle(network: Network, hash: Hex, timeoutMs?: number): Promise<SettledOutcome> {
  const first = await waitForOutcome(getClient(network.id), hash, timeoutMs);
  return settleOutcome(network, hash, first);
}
