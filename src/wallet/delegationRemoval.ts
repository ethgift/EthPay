import { useCallback, useEffect, useRef, useState } from 'react';
import type { Address } from 'viem';

import type { Network } from '@/core/chain/networks';
import { msg, t } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';

import { getActivityStore } from './activityStore';
import { getClient } from './chainState';
import { isDelegation } from './delegation';
import { opinions } from './opinions';
import { useShopTx } from './shopTx';

/**
 * 「委任を取り消す」 in the address's settings (docs/EIP7702.md §8, release condition 5): the account sends nothing to
 * itself with an authorization to the zero address, which takes its EIP-7702 delegation off on `network` (whatever it
 * is delegated to: Calibur by the register's 「手数料はお店」, or anything another wallet put on). The account pays
 * the fee. Asked with Face ID or the PIN. Done when the chain says the account's code is gone, not when the
 * transaction went through (an authorization with a number that did not match is skipped by the chain, quietly).
 * The removal itself is signed in signWithNonce, which knows the number (src/core/sponsored/sign.ts, signRemoval).
 */
/**
 * `sent` (audit A4, C257, C311): a removal is out and in no block yet, whichever screen sent it, now or earlier;
 * `unsure`: no RPC has said it has it (audit A4, C286: tried again, the same bytes go). `turn` (D161): geth holds one transaction at a time for a delegated account; this
 * one is kept and goes after it. `unread`: it is in its block, but the account's code could not be read, or a second RPC
 * says that it is still delegated. `send`: it did not go out.
 */
export type RemovalPhase = { kind: 'idle' } | { kind: 'working' } | { kind: 'done' } | { kind: 'sent'; unsure?: true } | { kind: 'failed'; reason: 'fee' | 'send' | 'still' | 'turn' | 'unread' };

/** What a phase that is neither done nor a failure of the removal says, in grey; null for the others. */
export function removalNote(phase: RemovalPhase): string | null {
  if (phase.kind === 'sent') return phase.unsure ? t('送れたか、まだ確かめられません。') : t('送りました。ブロックに入るのを待っています');
  if (phase.kind !== 'failed') return null;
  if (phase.reason === 'turn') return t('前の取引が入るのを待っています');
  if (phase.reason === 'unread') return t('取引は通りました。消えたかどうかは、まだ確かめられません。');
  return null;
}

const NAME = msg('委任の取り消し');
const IDLE: RemovalPhase = { kind: 'idle' };
/** How often, and how far apart, the code is read before it is said that it cannot be. */
const READS = 3;
const READ_AGAIN_MS = 2_000;
const pause = () => new Promise((ok) => setTimeout(ok, READ_AGAIN_MS));

/**
 * Whether the account is delegated now. Never "no" on one RPC's word (one a block behind, or one that lies, would leave
 * a bad delegation on): the usual client and a second RPC must both say so, where the network has two. Null when that
 * could not be told.
 */
async function delegatedNow(network: Network, address: Address): Promise<boolean | null> {
  const second = opinions(network)[1];
  const said = await Promise.all([getClient(network.id), ...(second ? [second] : [])].map((c) => c.getCode({ address }).then(isDelegation, () => null)));
  return said.includes(true) ? true : said.includes(null) ? null : false;
}

export function useDelegationRemoval(network: Network, account: { id: string; address: Address } | null) {
  const tx = useShopTx(network, account, NAME);
  // By network and account: in the settings one hook stands for whichever address its sheet is open for.
  const [phases, setPhases] = useState<Readonly<Record<string, RemovalPhase>>>({});
  const address = account?.address;
  const of = address ? `${network.id}:${address}` : '';
  const phase = phases[of] ?? IDLE;
  const setPhase = useCallback((at: string, p: RemovalPhase) => setPhases((was) => ({ ...was, [at]: p })), []);
  const busy = Object.values(phases).some((p) => p.kind === 'working');
  // Closed: the next time it is as the list of transactions and the chain have it, not as it was left.
  if (!account && Object.values(phases).some((p) => p.kind !== 'working')) setPhases(Object.fromEntries(Object.entries(phases).filter(([, p]) => p.kind === 'working')));
  // The account's newest removal in the list of transactions: also one sent before this screen was opened (C311).
  const last = useJsonStore(getActivityStore()).find((r) => r.fn === NAME && r.network === network.id && r.from.toLowerCase() === address?.toLowerCase());
  const out = last?.state === 'sent';
  if (out && (phase.kind === 'idle' || (phase.kind === 'failed' && (phase.reason === 'send' || phase.reason === 'fee')))) setPhase(of, { kind: 'sent' });
  /** What a removal is known to be in a block for (as `of`), since this screen was opened. */
  const landed = useRef<string | null>(null);
  useEffect(() => {
    if (!of) landed.current = null;
  }, [of]);

  // The one that was out has come to its end: what became of the delegation is read.
  const waiting = phase.kind === 'sent' || (phase.kind === 'failed' && phase.reason === 'turn');
  const inBlock = last?.state === 'done';
  useEffect(() => {
    if (!waiting || out || !address) return;
    let live = true;
    void (async () => {
      let delegated: boolean | null = null;
      for (let i = 0; i < READS && live; i++) {
        if (i) await pause();
        delegated = await delegatedNow(network, address);
        if (delegated === false) break;
      }
      if (!live) return;
      if (inBlock) landed.current = of;
      setPhase(of, delegated === false ? { kind: 'done' } : { kind: 'failed', reason: !inBlock ? 'send' : delegated ? 'still' : 'unread' });
    })();
    return () => {
      live = false;
    };
  }, [waiting, out, inBlock, address, network, of, setPhase]);

  const remove = useCallback(async () => {
    if (!account) return;
    const at = `${network.id}:${account.address}`;
    const say = (p: RemovalPhase) => setPhase(at, p);
    say({ kind: 'working' });
    // One is in its block already, only its outcome could not be read: nothing is sent, and no second fee paid, when the
    // delegation is gone now (audit A4, C257). Never asked otherwise: right after 「残った鍵を消す」 was turned back in its
    // block, an RPC a block behind would say there is none, and the removal must go.
    if (landed.current === at && (await delegatedNow(network, account.address)) === false) return say({ kind: 'done' });
    const ask = t('{network} で、このアドレスの委任を取り消します。手数料は、このアドレスから払います。', { network: network.name });
    // At most twice. A removal kept from an earlier try that is in a block by now (shopTx's `earlier`: nothing was
    // sent) says nothing of the account today: it may have been delegated again since (audit A3B-L9). Its code is then
    // read as it is now, and while it is still delegated a new removal is sent (signed anew, with Face ID or the PIN as
    // any removal: shopTx forgot the earlier one when it found it in its block).
    for (let i = 0; i < 2; i++) {
      const r = await tx.run({ from: account.address, to: account.address, value: 0n, removeDelegation: true }, ask, network);
      if (!r.ok) {
        // (Busy: another screen is at it; idle turns to `sent` once it is out.)
        if (r.reason === 'busy' || r.reason === 'cancelled') return say({ kind: 'idle' });
        if (r.reason === 'slow' || r.reason === 'unknown') return say({ kind: 'sent' });
        if (r.reason === 'send' && r.turn) return say({ kind: 'failed', reason: 'turn' });
        return say({ kind: 'failed', reason: r.reason === 'fee' ? 'fee' : 'send' });
      }
      landed.current = at;
      // One sent now: at its own block (an RPC a block behind may not have it as latest yet). One from before: now.
      let delegated: boolean | null = null;
      for (let i = 0; i < READS && delegated === null; i++) {
        if (i) await pause();
        delegated = r.earlier ? await delegatedNow(network, account.address) : await getClient(network.id).getCode({ address: account.address, blockNumber: r.blockNumber }).then(isDelegation, () => null);
      }
      if (delegated === null) return say({ kind: 'failed', reason: 'unread' });
      if (!delegated) {
        // Not on one RPC's word, as in delegatedNow (audit A4-I195): a second one is asked at the same block. Only its
        // "still there" counts: one that is a block behind cannot say, and that is no reason to doubt.
        const second = r.earlier ? undefined : opinions(network)[1];
        const there = second ? await second.getCode({ address: account.address, blockNumber: r.blockNumber }).then(isDelegation, () => false) : false;
        return say(there ? { kind: 'failed', reason: 'unread' } : { kind: 'done' });
      }
      if (!r.earlier) return say({ kind: 'failed', reason: 'still' });
    }
    // Not reached in practice: the second run is never an earlier one.
    say({ kind: 'failed', reason: 'still' });
  }, [account, network, tx, setPhase]);

  return {
    phase: phase.kind === 'sent' && last?.delivery === 'unknown' ? { kind: 'sent' as const, unsure: true as const } : phase,
    /** One is being taken off now, this one's or another's: one at a time. */
    busy,
    remove,
    /** Face ID or the PIN is being asked for now. On an iPhone no sheet comes up over another (audit A4 C262). */
    asking: tx.phase.kind === 'preparing' && !!tx.phase.asking,
  };
}
