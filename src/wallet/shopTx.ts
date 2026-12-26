// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Address, Hex, Log } from 'viem';

import { quoteOld, stillEnough, type QuotedAt } from '@/core/chain/feeGuard';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { feeTooLow, numberGone, outbid, refused, turnedAway, waitsTurn } from '@/core/chain/sendErrors';
import { monotonicNow } from '@/core/guard/clock';

import { appDriver } from './appDriver';
import { useAuthorize } from './AuthProvider';
import { mustAuthorize, type ConfirmProof } from './humanCheck';
import { getClient } from './chainState';
import { guardedQuote } from './feeQuote';
import { landed, type Receipt } from './landed';
import { opinions } from './opinions';
import { askReverted } from './outcome';
import { signedAs } from './signedAs';
import { broadcastAgain, sendForNumber, sendNow, type Broadcast } from './txActivity';
import { useFeeAgain } from './useFeeAgain';
import { useWallet } from './WalletProvider';

/**
 * One transaction of a contract shop, from the swipe to its block
 * (docs/SHOP_CONTRACT.md): the fee is worked out, Face ID or the PIN is
 * asked for when the caller says so, and it is signed, sent and waited for.
 *
 * It is signed for one transaction number and keeps that number. Asking
 * for the same change again (after a dropped connection, from a sheet that
 * was closed and opened again, or after the app was closed) sends the same
 * bytes, or bytes signed anew for the same number: of everything signed
 * for one number at most one can ever be in a block, so nothing here can
 * happen twice (a coupon kind made twice, a till registered twice).
 *
 * Its first number comes from the account's one line (txActivity, audit
 * R2-L19), and each signing is written in the activity list, and here,
 * before it goes, like every transaction of the wallet.
 */
export type TxPhase =
  | { kind: 'idle' }
  /** Working out the fee, asking for Face ID or the PIN (`asking`), signing. */
  | { kind: 'preparing'; asking?: true }
  | { kind: 'sending' }
  /** Sent; waiting for its block. */
  | { kind: 'waiting'; hash: Hex }
  /** `earlier`: nothing was sent now; what was sent before for this same change turned out to be in a block. */
  | { kind: 'done'; hash: Hex; earlier?: true }
  /** Out, but not in a block after two minutes. */
  | { kind: 'slow'; hash: Hex }
  /**
   * Signed, and no RPC said that it took it, nor every one that it did not (audit A4 C286): it may be out. Never told as
   * not sent (broadcast.ts). Asked for again, the same bytes go.
   */
  | { kind: 'unknown'; hash: Hex }
  /** In a block, and turned back there, by more than the usual RPC's word (audit A4-L18). The fee was still paid. */
  | { kind: 'reverted'; hash: Hex }
  /**
   * It did not go out. `fee`: the chain would refuse it, or there is not enough for the fee. `turn` (with 'send'): not
   * taken yet only because geth holds one transaction at a time for a delegated account; it is kept, and goes in after
   * the account's earlier one (D161, audit A3B-L12): 「前の取引が入るのを待っています」, never 「送れませんでした」.
   */
  | { kind: 'failed'; reason: 'fee' | 'send'; turn?: true };

/**
 * `fee`: what its block says the fee came to (gas used times its price), when its receipt tells. `doubted`: the usual
 * RPC says it was turned back; another says it went through (ok), or none could say (slow). Or it says that it went
 * through without the money, and no other has it in a block yet (slow, audit A4-L139).
 */
export type TxResult =
  | { ok: true; hash: Hex; logs: Log[]; blockNumber: bigint; earlier?: true; fee?: bigint; doubted?: true }
  | { ok: false; reason: 'busy' | 'fee' | 'cancelled' | 'send' | 'reverted' | 'slow' | 'unknown'; hash?: Hex; turn?: true; fee?: bigint; doubted?: true };

/**
 * A transaction that was signed and may be out, by what it does. It is
 * kept outside any screen, and across restarts of the app, until a block
 * has it or the chain says its number went to something else. The bytes
 * are a signed transaction, which is public once sent; no key is kept.
 */
type Kept = {
  raw: Hex;
  hash: Hex;
  nonce: number;
  at: number;
  hashes: Hex[];
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  resign?: true;
  /** Its record in the activity list (none in what was kept before 2026-12-11). */
  line?: string;
};
const STORE_KEY = 'shopTx.v1';
let kept: Map<string, Kept> | null = null;
/** Keys of rows as read from the database, not yet checked against their signed bytes (audit A4-I70). */
let unchecked = new Set<string>();
// A removal of the account's delegation is its own change: never the same as a plain send of nothing to oneself (audit A3B-L9).
// 「残った鍵を消す」 is one change per account whatever it removes (reviewed 2026-12-14): pressed again while one is out,
// with something more found, it goes at the same number (signed again) rather than at the next, where it would be
// turned back once the first is in, with the delegation on.
const keyOf = (networkId: string, tx: TxRequest) =>
  tx.cleanLeftovers ? `${networkId}:${tx.from}:clean`.toLowerCase() : `${networkId}:${tx.from}:${tx.to}:${tx.value}:${tx.data ?? ''}${tx.authorizationList?.length ? `:${tx.authorizationList.map((a) => `${a.nonce}${a.r}${a.s}`).join(',')}` : ''}${tx.removeDelegation ? ':remove' : ''}`.toLowerCase();

/** After this long without a block, the same change is signed again (same number, a higher fee) rather than sent as it was. */
const RESIGN_AFTER_MS = 5 * 60_000;
const FORGET_AFTER_MS = 24 * 60 * 60_000;
const HEX = /^0x[0-9a-f]+$/i;

function load(): Map<string, Kept> {
  if (kept) return kept;
  kept = new Map();
  unchecked = new Set();
  try {
    const raw: unknown = JSON.parse(appDriver().get(STORE_KEY) ?? '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw as Record<string, Partial<Kept>>)) {
        const ok =
          v &&
          typeof v.raw === 'string' &&
          HEX.test(v.raw) &&
          typeof v.hash === 'string' &&
          HEX.test(v.hash) &&
          typeof v.nonce === 'number' &&
          Number.isSafeInteger(v.nonce) &&
          typeof v.at === 'number' &&
          Array.isArray(v.hashes) &&
          v.hashes.every((h) => typeof h === 'string' && HEX.test(h)) &&
          /^\d+$/.test(v.maxFeePerGas ?? '') &&
          /^\d+$/.test(v.maxPriorityFeePerGas ?? '') &&
          (v.line === undefined || (typeof v.line === 'string' && v.line.length <= 64));
        if (ok && Date.now() - v.at! < FORGET_AFTER_MS) {
          kept.set(k, v as Kept);
          unchecked.add(k);
        }
      }
    }
  } catch {
    // Nothing kept that can be read: as after a fresh install.
  }
  return kept;
}

function save(): void {
  try {
    appDriver().set(STORE_KEY, JSON.stringify(Object.fromEntries(load())));
  } catch {
    // Kept for this run of the app only.
  }
}

/** For tests: forgets every kept transaction. */
export function forgetKeptTransactions(): void {
  kept = new Map();
  unchecked = new Set();
  save();
}

/** For tests: as after the app was closed and opened again (what is kept is read from storage anew). */
export function reopenKeptTransactions(): void {
  kept = null;
}

/** Whether this change was signed, and what came of it is not settled yet (`brings` said that nobody can say): asked for again, it is only looked at again. */
export const stillOpen = (networkId: string, tx: TxRequest): boolean => load().has(keyOf(networkId, tx));

/** Changes being sent right now, by key: two screens asking for one change at once are one request. */
const running = new Set<string>();

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bump = (v: bigint) => (v * 1125n) / 1000n + 1n;

/** `fn`: how the transaction is named in the list of transactions (a key of t()); お店 unless said. */
export function useShopTx(network: Network | null, account: { id: string; address: Address } | null | undefined, fn: string = 'お店') {
  const wallet = useWallet();
  const authorize = useAuthorize();
  const [phase, setPhase] = useState<TxPhase>({ kind: 'idle' });
  /**
   * The newest run of this hook, whose phase it shows; null once it is over. While it only `waits` for its block it keeps
   * nothing else out (audit A4 J50): a register that was switched to another address would drop the next customer's
   * answer for up to two minutes. The same change stays out (`running`), and the account's line gives each its number.
   */
  const newest = useRef<{ waits: boolean } | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  /**
   * `ask`: what Face ID or the PIN is asked for with; null when the swipe is enough. Or worked out from the fee quoted
   * just before signing (the register's 「手数料はお店」 asks only when the fee is over the shop's cap).
   * `on`: the network, when the caller learned it after this hook was set up. `signed`: told of each signing (its
   * record in the list of transactions, and its hash) before it goes out. `go`: asked right before each signing, after
   * Face ID or the PIN; no: nothing is signed, as when it is cancelled. What was signed before is then not signed anew,
   * nor asked about: the same bytes are waited for. `brings`: asked of the receipt of one that went through, whether
   * the money that whoever sent it waits for came with it (`fee`: as in TxResult); null: nobody can say yet. Then it is
   * kept as sent, so that asking again sends no second one (audit A4-L139).
   */
  const run = useCallback(
    async (tx: TxRequest, ask: string | null | ((fee: FeeQuote) => Promise<string | null>), on?: Network, proof?: ConfirmProof, signed?: (record: string, hash: Hex) => void, go?: () => boolean, brings?: (r: Receipt, fee?: bigint) => Promise<boolean | null>): Promise<TxResult> => {
      const net = on ?? network;
      if ((newest.current && !newest.current.waits) || !net || !account) return { ok: false, reason: 'busy' };
      const key = keyOf(net.id, tx);
      if (running.has(key)) return { ok: false, reason: 'busy' };
      const own = { waits: false };
      newest.current = own;
      const show = (p: TxPhase) => {
        if (live.current && newest.current === own) setPhase(p);
      };
      running.add(key);
      try {
        const client = getClient(net.id);
        // Receipts are asked of every RPC; the ordinary client first, so that a network with one RPC asks it once.
        const everyone = [client, ...opinions(net).slice(1)];
        const store = load();
        const now = Date.now();
        for (const [k, v] of store) if (now - v.at > FORGET_AFTER_MS) store.delete(k);

        const finish = async (seen: Receipt, earlier: boolean): Promise<TxResult> => {
          const hash = seen.transactionHash;
          let receipt = seen;
          let doubted: { doubted: true } | null = null;
          const paid = typeof seen.gasUsed === 'bigint' && typeof seen.effectiveGasPrice === 'bigint' ? { fee: seen.gasUsed * seen.effectiveGasPrice } : null;
          if (seen.status !== 'success') {
            // Not on one RPC's word (audit A4-L18, as for a send, H3): the register would have the customer pay again.
            const others = await askReverted(net, hash);
            if (others === 'unsure') {
              // Nobody could say: kept as sent, and looked at again when it is asked for again.
              show({ kind: 'slow', hash });
              return { ok: false, reason: 'slow', hash, ...paid, doubted: true };
            }
            if (typeof others === 'object') {
              receipt = others;
              doubted = { doubted: true };
            }
          }
          if (receipt.status === 'success' && brings) {
            // Only waited for: it keeps no other order's out meanwhile.
            own.waits = true;
            if ((await brings(receipt, paid?.fee)) === null) {
              show({ kind: 'slow', hash });
              return { ok: false, reason: 'slow', hash, ...paid, doubted: true };
            }
          }
          // Whatever came of it, the number is used up: the next call is a new transaction.
          store.delete(key);
          save();
          if (receipt.status !== 'success') {
            show({ kind: 'reverted', hash });
            return { ok: false, reason: 'reverted', hash, ...paid };
          }
          show({ kind: 'done', hash, ...(earlier ? { earlier: true as const } : null) });
          return { ok: true, hash, logs: receipt.logs, blockNumber: receipt.blockNumber, ...(earlier ? { earlier: true as const } : null), ...paid, ...doubted };
        };
        const failed = (reason: 'fee' | 'send'): TxResult => {
          show({ kind: 'failed', reason });
          return { ok: false, reason };
        };

        /** Whether it is out cannot be told: no answer came. It is kept, and nothing says that it did not go. */
        const unknown = (hash: Hex): TxResult => {
          show({ kind: 'unknown', hash });
          return { ok: false, reason: 'unknown', hash };
        };

        show({ kind: 'preparing' });
        let have = store.get(key);
        if (have && unchecked.has(key)) {
          // The rows are not signed: the number and the fees are the signed transaction's own, so that a row written over
          // cannot make the next signing pay any fee, and one that is not this change is as if never kept (A4-I70).
          const own = await signedAs(have.raw, have.hash, net.chain.id, tx);
          have = own ? { ...have, nonce: own.nonce, maxFeePerGas: own.maxFeePerGas.toString(), maxPriorityFeePerGas: own.maxPriorityFeePerGas.toString() } : undefined;
          if (have) store.set(key, have);
          else {
            store.delete(key);
            save();
          }
          unchecked.delete(key);
        }
        /** What the sending said, when it was sent in this try. */
        let said: { outcome: Broadcast; errors: unknown[] } | null = null;
        /** Signed in this try for the first time (nothing signed before for this change can be out). */
        let fresh = false;
        if (have) {
          // Kept from an earlier try: it may have reached a block since. If it has, that is said as it is: nothing is
          // sent now, and whoever asked can see that it went through before (and ask once more if they want it again).
          const receipt = await landed(everyone, have.hashes);
          if (receipt === 'unknown') return unknown(have.hash);
          if (receipt) return await finish(receipt, true);
        }

        // (Also when the phone's clock was set back since, audit C336.)
        if (!have || ((have.resign || Math.abs(now - have.at) > RESIGN_AFTER_MS) && (!go || go()))) {
          let fee: FeeQuote;
          let at: QuotedAt;
          const earlier = have;
          /** Signed again for the same number, it has to outbid what was signed before, or the nodes keep the old one. */
          const over = (q: FeeQuote): FeeQuote => {
            if (!earlier) return q;
            const maxFeePerGas = q.maxFeePerGas > bump(BigInt(earlier.maxFeePerGas)) ? q.maxFeePerGas : bump(BigInt(earlier.maxFeePerGas));
            const tip = q.maxPriorityFeePerGas > bump(BigInt(earlier.maxPriorityFeePerGas)) ? q.maxPriorityFeePerGas : bump(BigInt(earlier.maxPriorityFeePerGas));
            return { ...q, maxFeePerGas, maxPriorityFeePerGas: tip > maxFeePerGas ? maxFeePerGas : tip, maxFee: q.gas * maxFeePerGas };
          };
          /** Asks by the fee; false: no, or not wanted any more. */
          const yes = async () => {
            const question = typeof ask === 'function' ? await ask(fee) : ask;
            if (question !== null) show({ kind: 'preparing', asking: true });
            return !((question !== null && mustAuthorize(true, proof) && !(await authorize(question, undefined, { high: true }))) || (go && !go()));
          };
          const no = (): TxResult => {
            show({ kind: 'idle' });
            return { ok: false, reason: 'cancelled' };
          };
          // Only the chain's own no is "it would be refused"; a connection that failed is not.
          const noFee = (e: unknown) => failed(refused(e) ? 'fee' : 'send');
          try {
            // Fails here when the contract would turn the call back, or when the fee cannot be paid.
            fee = over(await guardedQuote(net, tx));
            at = monotonicNow();
          } catch (e) {
            return noFee(e);
          }
          if (!(await yes())) return no();
          // The question left open for more than a minute (audit A4-J195): the same fee goes while it is still enough.
          // Else the one of now, asked about again where the question goes by the fee.
          while (quoteOld(at)) {
            let next: FeeQuote;
            try {
              next = await guardedQuote(net, tx);
              at = monotonicNow();
            } catch (e) {
              return noFee(e);
            }
            if (go && !go()) return no();
            if (stillEnough(fee, next, 1)) break;
            fee = over(next);
            if (typeof ask !== 'function') break;
            if (!(await yes())) return no();
          }
          show({ kind: 'sending' });
          const before = have;
          fresh = !before;
          const p = { signer: wallet, accountId: account.id, from: account.address, networkId: net.id, tx, fee, fn, site: null, kind: 'shop' as const };
          // Kept here before it goes (and before it is in the activity list): a try after the app was closed in between sends these same bytes.
          const keep = (hash: Hex, made: { raw: Hex; nonce: number; id: string }) => {
            have = {
              raw: made.raw,
              hash,
              nonce: made.nonce,
              at: Date.now(),
              hashes: [...(before?.hashes ?? []).filter((h) => h !== hash), hash],
              maxFeePerGas: fee.maxFeePerGas.toString(),
              maxPriorityFeePerGas: fee.maxPriorityFeePerGas.toString(),
              line: made.id,
            };
            store.set(key, have);
            save();
            signed?.(made.id, hash);
          };
          try {
            // A change that was signed before keeps its number, so that only one of its signings can ever count; a
            // new one takes the next number from the account's line.
            said = before ? await sendForNumber({ ...p, nonce: before.nonce, id: before.line, record: keep }) : await sendNow({ ...p, record: keep });
          } catch {
            // Nothing was signed or written: nothing went out.
            return failed('send');
          }
        }

        const mine = have!;
        if (!said) {
          // Signed before and not to be signed again yet: the very same bytes.
          show({ kind: 'sending' });
          said = await broadcastAgain(mine.line, mine.raw, mine.hash, net.id);
        }
        if (said.outcome === 'refused' && fresh) {
          // Signed for the first time and turned away by every RPC: in no pool, and its number is free again in the
          // line. Not kept: the next try is signed anew (asking again), with the number the line gives then.
          store.delete(key);
          save();
          return failed(said.errors.every(refused) ? 'fee' : 'send');
        }
        if (said.outcome !== 'accepted') {
          const errors = said.errors;
          // The answer may have been lost on the way back, or an earlier signing went in: a receipt settles it.
          let receipt = await landed(everyone, mine.hashes);
          let gone = false;
          if (!receipt && errors.some(numberGone)) {
            // An RPC may be a few steps behind with the receipt: looked for a while before these bytes are given up.
            for (let i = 0; i < 3 && !receipt; i++) {
              await pause(3000);
              receipt = await landed(everyone, mine.hashes);
            }
            // Every RPC says there is none: the number went to some other transaction, and this one can never go in.
            if (receipt === null) {
              gone = true;
              store.delete(key);
              save();
            }
          }
          if (receipt && receipt !== 'unknown') return await finish(receipt, false);
          if (errors.some(outbid) && mine.hashes.length > 1) {
            // What was signed before for this number is still waiting its turn: nothing has failed.
            show({ kind: 'slow', hash: mine.hashes[0] });
            return { ok: false, reason: 'slow', hash: mine.hashes[0] };
          }
          if (errors.some(feeTooLow)) {
            store.set(key, { ...mine, resign: true });
            save();
          }
          if (errors.some(waitsTurn) && !errors.some(turnedAway)) {
            // geth's one at a time for a delegated account (D161, audit A3B-L12): kept, and sent again (here, and by
            // the activity list) until the earlier transaction is in. Not said as a failure. Only when no RPC turned
            // it away for what it is: then that is what is said, as before.
            show({ kind: 'failed', reason: 'send', turn: true });
            return { ok: false, reason: 'send', hash: mine.hash, turn: true };
          }
          // Some RPC gave no answer that says it does not have it: it may be out.
          if (said.outcome === 'unknown' && !gone && !errors.every((e) => turnedAway(e) || waitsTurn(e))) return unknown(mine.hash);
          return failed(errors.length > 0 && errors.every(refused) ? 'fee' : 'send');
        }
        show({ kind: 'waiting', hash: mine.hash });
        own.waits = true;
        try {
          const receipt = await client.waitForTransactionReceipt({ hash: mine.hash, timeout: 120_000, pollingInterval: 2_000 });
          if (mine.hashes.includes(receipt.transactionHash)) return await finish(receipt, false);
          // Another transaction took the number (the wallet was used elsewhere meanwhile): this change did not happen.
          store.delete(key);
          save();
          return failed('send');
        } catch {
          show({ kind: 'slow', hash: mine.hash });
          return { ok: false, reason: 'slow', hash: mine.hash };
        }
      } finally {
        running.delete(key);
        if (newest.current === own) newest.current = null;
      }
    },
    [account, authorize, fn, network, wallet],
  );

  const reset = useCallback(() => {
    if (newest.current) return;
    setPhase({ kind: 'idle' });
  }, []);

  return { phase, run, reset };
}

export const txBusy = (p: TxPhase) => p.kind === 'preparing' || p.kind === 'sending' || p.kind === 'waiting';

/**
 * The likely fee of a transaction, for showing before the swipe, worked out anew about once a minute while it is shown
 * (audit A4-J195). `error`: the chain would refuse it as it stands.
 */
export function useFeeQuote(network: Network | null, tx: TxRequest | null): { fee: FeeQuote | null; error: boolean } {
  const key = network && tx ? `${network.id}:${tx.from}:${tx.to}:${tx.value}:${tx.data ?? ''}` : null;
  const [got, setGot] = useState<{ key: string; fee: FeeQuote | null; error: boolean; at: QuotedAt } | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (!key || !network || !tx) return;
    let on = true;
    guardedQuote(network, tx).then(
      (fee) => on && setGot({ key, fee, error: false, at: monotonicNow() }),
      // (One that is shown stays when nothing answered this time.)
      (e) => on && setGot((was) => (was?.key === key && was.fee && !refused(e) ? was : { key, fee: null, error: true, at: monotonicNow() })),
    );
    return () => {
      on = false;
    };
    // `key` stands for the network and the transaction; `asks` for being asked anew.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, asks]);
  useFeeAgain(
    !!key && got?.key === key && !!got.fee,
    () => got?.at,
    () => {
      setAsks((n) => n + 1);
      return true;
    },
  );
  return got && got.key === key ? { fee: got.fee, error: got.error } : { fee: null, error: false };
}
