import type { Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { noReceipt } from '@/core/chain/sendErrors';

export type Receipt = Awaited<ReturnType<ChainClient['getTransactionReceipt']>>;

/**
 * The receipt of any of the transactions signed for one number, asked of every RPC given (one that is a step behind
 * must not make a transaction that is in a block look as if it were not). One that says it went through comes before
 * one that says it was turned back (as audit H3; audit A4-L18). `unknown`: no receipt was found, and at least one RPC
 * could not be asked, which is not the same as there being none.
 */
export async function landed(clients: ChainClient[], hashes: Hex[]): Promise<Receipt | null | 'unknown'> {
  let unknown = false;
  const looks = await Promise.all(
    clients.flatMap((c) =>
      hashes.map((hash) =>
        Promise.resolve()
          .then(() => c.getTransactionReceipt({ hash }))
          .then(
          (r) => r,
          (e) => {
            if (!noReceipt(e)) unknown = true;
            return null;
          },
        ),
      ),
    ),
  );
  return looks.find((r) => r?.status === 'success') ?? looks.find((r) => !!r) ?? (unknown ? 'unknown' : null);
}

/** Which of a record's hashes one RPC has a receipt for, and how it went. */
export type Seen = { hash: Hex; status: Receipt['status'] };

/**
 * Asks one RPC for the receipts of all of `hashes` at once, and gives the one it has (of the transactions signed for
 * one number, one at most can be in a block). Null: it has none of them. Undefined: it has none, and could not be
 * asked about one of them (an error other than "no receipt"), which is not the same as none (audit A2-L42).
 */
export async function seenBy(client: ChainClient, hashes: Hex[]): Promise<Seen | null | undefined> {
  const said = await Promise.all(
    hashes.map((hash) =>
      Promise.resolve()
        .then(() => client.getTransactionReceipt({ hash }))
        .then(
          (r): Seen | null => (r ? { hash, status: r.status } : null),
          (e: unknown) => (noReceipt(e) ? null : undefined),
        ),
    ),
  );
  return said.find((x): x is Seen => !!x) ?? (said.includes(undefined) ? undefined : null);
}

/**
 * What several RPCs' looks at one record's hashes agree on (the watcher's look before a strike, audit A2-L42, and its
 * look at a cancel's receipt, audit A2-L25: both decide alike): the hash that at least two of them show, and more of
 * them than show any other. Null when there is none (one look alone, or a tie): not to be believed yet. Gone through
 * when any look at that hash says so (as audit H3 believes one public RPC's 'success').
 */
export function mostSeen(looks: (Seen | null | undefined)[]): Seen | null {
  const by = new Map<Hex, Seen[]>();
  for (const x of looks) if (x) by.set(x.hash, [...(by.get(x.hash) ?? []), x]);
  const [top, next] = [...by.values()].sort((a, b) => b.length - a.length);
  if (!top || top.length < 2 || (next && next.length >= top.length)) return null;
  return { hash: top[0].hash, status: top.some((x) => x.status === 'success') ? 'success' : 'reverted' };
}
