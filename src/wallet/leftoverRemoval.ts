import { useCallback, useEffect, useRef, useState } from 'react';
import type { Address, Hex } from 'viem';

import type { Network } from '@/core/chain/networks';
import { cleanupWouldPass, confirmAccount, readAccount, type AccountRead } from '@/core/sponsored/account';
import { cleanupData } from '@/core/sponsored/cleanup';
import type { Cleanup } from '@/core/sponsored/payment';
import { msg, t } from '@/i18n';

import { getActivityStore } from './activityStore';
import { getClient } from './chainState';
import { opinions } from './opinions';
import { settleOutcome } from './outcome';
import { useShopTx } from './shopTx';

/**
 * 「残った鍵を消す」 (audit A3B-M2, the owner's decision D153 of 2026-12-14), from the payment screen of a register's
 * 「手数料はお店」 QR when the account has keys, ETH allowances or an entry point left by an earlier use of Calibur: the
 * account sends itself one transaction that puts Calibur v1.0.0 on and removes them (src/core/sponsored/cleanup.ts).
 * The account pays the fee; Face ID or the PIN is asked. What is removed is only what was read from the chain just
 * before, checked by other endpoints (confirmAccount), and the very call is run on them first (cleanupWouldPass): it
 * must never fail in its block, which would leave the delegation on and the keys alive. Done when the chain, read
 * again, has nothing left, and the other endpoints say the same (audit A4-I195).
 */
export type LeftoverPhase =
  | { kind: 'idle' }
  | { kind: 'working' }
  /**
   * Sent, and not yet seen in a block (the register's slow answer): its receipt is watched while the screen is open, so
   * that one turned back in its block still says to take the delegation off at once (reviewed 2026-12-14). It can be
   * neither cancelled nor sped up (D160).
   */
  | { kind: 'pending'; hash: Hex }
  | { kind: 'done' }
  | {
      kind: 'failed';
      /**
       * `fee`: not enough ETH for the fee, or the chain would refuse it. `send`: not sent (or its block not seen).
       * `offline`: the chain could not be read, or other endpoints did not say the same. `too-many`: more than one
       * transaction removes. `still`: in a block, but something is left. `unread`: in a block, but the chain could not be
       * read after it (audit A4, C257), or the others do not say that nothing is left (A4-I195). `reverted`: in a block and turned back there:
       * the delegation may be on with the keys alive. `turn` (D161): kept, and goes after the account's earlier transaction.
       * `unknown`: no RPC answered, so it may be out (audit A4 C286); tried again, the same bytes go.
       */
      reason: 'fee' | 'send' | 'offline' | 'too-many' | 'still' | 'unread' | 'reverted' | 'turn' | 'unknown';
    };

/** Everything that was read and left over: removed, put back to 0 or reset. */
export const cleanupOf = (r: AccountRead): Cleanup => ({ keys: r.keys, spenders: r.spenders ?? [], resetEntryPoint: r.entryPointChanged });

/** Nothing left on the account, as read: no key, no allowance found, Calibur's own entry point. */
const clean = (r: AccountRead) => r.keys.length === 0 && !r.entryPointChanged && (r.spenders?.length ?? 0) === 0 && !r.tooMany;

/** How often, and how long, a sent one's receipt is asked for while the screen is open. */
const RECEIPT_MS = 4_000;
const RECEIPT_FOR_MS = 30 * 60_000;

const NAME = msg('残った鍵の削除');

/** The hash of the account's one that is out, whichever screen sent it. */
const outHash = (network: Network, address: Address): Hex | undefined =>
  getActivityStore()
    .get()
    .find((x) => x.fn === NAME && x.state === 'sent' && x.network === network.id && x.from.toLowerCase() === address.toLowerCase())
    ?.hashes.at(-1);

export function useLeftoverRemoval(network: Network | null, account: { id: string; address: Address } | null | undefined) {
  const tx = useShopTx(network, account, NAME);
  const [phase, setPhase] = useState<LeftoverPhase>({ kind: 'idle' });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const remove = useCallback(async () => {
    if (!network || !account) return;
    setPhase({ kind: 'working' });
    const fail = (reason: Extract<LeftoverPhase, { kind: 'failed' }>['reason']) => setPhase({ kind: 'failed', reason });
    const client = getClient(network.id);
    const others = opinions(network);
    let read: AccountRead;
    try {
      read = await readAccount(client, account.address, { logClients: others });
    } catch {
      // A contract, Calibur's code not the checked one, or the chain not read: nothing is sent.
      return fail('offline');
    }
    if (read.tooMany) return fail('too-many');
    // No endpoint would search the account's events: its ETH allowances are not known, and the delegation this puts on
    // would make any of them live. Not sent (reviewed 2026-12-14).
    if (read.spenders === null) return fail('offline');
    // Nothing left to remove: done. Asked for, this removes keys on v1.0.0 too: after one turned back in its block, the
    // delegation is on with the old keys alive, and leftovers (which takes v1.0.0's keys for the account's own) would
    // say there is nothing to remove (reviewed 2026-12-14).
    if (clean(read)) return setPhase({ kind: 'done' });
    const chainId = read.domain.chainId;
    let data: ReturnType<typeof cleanupData>;
    try {
      data = cleanupData(account.address, cleanupOf(read));
    } catch {
      return fail('too-many');
    }
    // Other endpoints must say the same of the account, and the call must go through on them.
    if (!(await confirmAccount(others, account.address, read)) || !(await cleanupWouldPass(others, account.address, chainId, data))) return fail('offline');
    const ask = t('{network} で、このアドレスに前にほかのアプリで足された鍵や許しを消します。手数料は、このアドレスから払います。', { network: network.name });
    let r = await tx.run({ from: account.address, to: account.address, value: 0n, data, cleanLeftovers: true }, ask, network);
    if (!r.ok && r.reason === 'busy') {
      // Another screen is at it (this one closed and opened again): waited for here too, never a press that says nothing
      // (audit A4, C311).
      const hash = outHash(network, account.address);
      if (hash) r = { ok: false, reason: 'slow', hash };
    }
    if (!r.ok) {
      if (r.reason === 'busy' || r.reason === 'cancelled') return setPhase({ kind: 'idle' });
      if (r.reason === 'reverted') return fail('reverted');
      if (r.reason === 'send' && r.turn) return fail('turn');
      if (r.reason === 'slow' && r.hash) {
        setPhase({ kind: 'pending', hash: r.hash });
        const until = Date.now() + RECEIPT_FOR_MS;
        while (alive.current && Date.now() < until) {
          await new Promise((ok) => setTimeout(ok, RECEIPT_MS));
          const receipt = await client.getTransactionReceipt({ hash: r.hash }).catch(() => null);
          if (!receipt) continue;
          // One of the public RPCs saying it went through is believed (audit A4-L18). When none can say, it is said as
          // turned back: that is the safe side here, the delegation may be on with the keys alive.
          if (receipt.status !== 'success' && (await settleOutcome(network, r.hash, 'failed')) !== 'confirmed') return fail('reverted');
          break;
        }
        // Still out when the screen closes or after half an hour: left as sent (the list of transactions shows it).
        if (!alive.current || Date.now() >= until) return;
      } else return fail(r.reason === 'fee' || r.reason === 'unknown' ? r.reason : 'send');
    }
    // Read again; an RPC a block behind may not have the transaction's block yet, so a few times (a block of 12 s).
    let left = false;
    for (let i = 0; i < 5; i++) {
      try {
        const after = await readAccount(client, account.address, { logClients: others });
        left = !clean(after);
        if (!left && (await confirmAccount(others, account.address, after))) return setPhase({ kind: 'done' });
      } catch {
        // Read again after the pause.
      }
      await new Promise((ok) => setTimeout(ok, 3_000));
    }
    fail(left ? 'still' : 'unread');
  }, [account, network, tx]);

  return { phase, remove };
}
