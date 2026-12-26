import { keccak256, maxUint256, parseTransaction, toFunctionSelector, type Address, type Hex } from 'viem';

import type { NetworkId } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { MAY_ARRIVE_MS, paymentIn } from '@/core/sponsored/payment';
import { sponsorName } from '@/core/sponsored/qr';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken, tokensFor } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';

/**
 * Where a transaction stands.
 *
 * - `waiting` 発信待ち: approved, and held in the app until the one before it is done. Not sent to anyone yet.
 * - `sent` 発信済: sent to the network, not in a block yet.
 * - `done` 完了 / `failed` 失敗: in a block, and it did or did not do what it said.
 * - `cancelled` 取り消し: taken back, either before it was sent or by a cancel that got into a block in its place.
 * - `lost` 送れず: never got into a block as far as the app can tell (it could not be sent, the app was closed while
 *   it waited, or something else took its number).
 */
export type TxState = 'waiting' | 'sent' | 'done' | 'failed' | 'cancelled' | 'lost';

/** The call itself, kept only while it may still have to be sent, or sent again with a higher fee. */
export type TxCall = { to: Address; value: string; data?: Hex };
/** The fee it was last sent with (decimal strings: JSON has no bigint). */
export type TxFee = { gas: string; maxFeePerGas: string; maxPriorityFeePerGas: string };

/** Which way it was asked for: the send screen, a site, a coupon, a contract shop, or a step of an extension (AI拡張). */
export type TxKind = 'send' | 'site' | 'coupon' | 'shop' | 'ext';
const KINDS: TxKind[] = ['send', 'site', 'coupon', 'shop', 'ext'];

/**
 * Whether any RPC is known to have taken it (docs/security/fixes/clock-send.md §4). `unknown`: written down and
 * signed, but no RPC said it had it (the answer was lost, timed out, or said nothing either way): it may be out, so
 * it is watched for and the same bytes are sent again; nothing new is ever signed in its place. Of the bytes sent
 * last: also `unknown` for a cancel, or one made faster, that no RPC said it had (audit C255).
 */
export type TxDelivery = 'accepted' | 'unknown';

/** One transaction this wallet was asked to send, from the approval on. */
export type TxRecord = {
  id: string;
  network: NetworkId;
  from: Address;
  /** The function called, as far as the app can name it (see `functionName`). */
  fn: string;
  /** The site that asked (its host); null for a send made in the app itself. */
  site: string | null;
  /** When it was approved. */
  at: number;
  state: TxState;
  /** The account's transaction number it was sent with. A waiting one has none yet. */
  nonce?: number;
  /** Every transaction sent for that number, oldest first: the first, then any sent again with a higher fee, or a cancel. */
  hashes: Hex[];
  /** The one of `hashes` that is a cancel (a transfer of nothing to oneself, for the same number): the newest one. */
  cancelHash?: Hex;
  /**
   * Every cancel of `hashes`, oldest first (「もう一度キャンセルを送る」 sends another): any of them may be the one that
   * gets into a block, not only the newest (audit A2-L63). A record saved before these were kept has `cancelHash` only.
   */
  cancels?: Hex[];
  /** The one of `hashes` that got into a block. */
  mined?: Hex;
  call?: TxCall;
  /**
   * The HMAC (integrity key) made when it was sent, of the call with its number, account and network. The list is
   * not signed: the call is signed again for 「手数料を上げて速くする」 only while this holds (audit L30).
   */
  callMac?: string;
  fee?: TxFee;
  kind?: TxKind;
  /** Only while it is out (see TxDelivery). A record from before 2026-12-11 has none: as 'accepted'. */
  delivery?: TxDelivery;
  /**
   * The signed bytes of each of `hashes` this app signed, by hash, kept only while it is out, so that the same bytes
   * can be sent again. They are a signed transaction, public once sent; no key is in them.
   */
  raws?: Record<Hex, Hex>;
  /**
   * Its added network was removed while it was out: the mark of the endpoint the network had (endpointMark). Added again
   * with another endpoint, it may be another chain with the same number: its bytes are not sent there by themselves
   * (audit C335).
   */
  leftAt?: Hex;
  /**
   * The transaction carries the account's own EIP-7702 authorization (carriesOwnAuthorization in
   * src/core/chain/fees.ts): it is never cancelled, nor signed again faster without it (D160, audit A3B-L11). See
   * holdsAuthorization.
   */
  authorization?: true;
  /**
   * With `lost`: sent by the owner's earlier iPhone (the list came with its backup), and its number is used. That phone
   * may have made it faster since, which this list knows nothing of: not called 送れず (audit C308).
   */
  oldPhone?: true;
  /**
   * With `cancelled`: only the usual endpoint showed the cancel's receipt, over several looks (audit A4 C368). Said as
   * cancelled, but the first may have got in: it still counts for the notice about paying twice (useTwin).
   */
  oneSaid?: true;
  /**
   * A 「手数料はお店」 payment the shop sent (audit A4-I86): not this account's own transaction, so it has no number, and
   * is put in the list only once its deposit is found (`done`). The shop's address, and its name as its QR gave it.
   */
  shop?: { to: Address; name?: string };
  /**
   * A register's 「手数料はお店」 payment that this account sent: what it pays the shop, and who pays (audit A4-J185). One
   * that carries the customer's authorization, as each customer's first does, keeps no `call`, and the register could
   * not say of it that it may still come. Kept while it is out, when the list gave it up by what one RPC may have made
   * up or hidden, and for a while once it went through (endTx). To be told of only: nothing is signed or sent from it.
   */
  pays?: { payer: Address; token: Address; amount: string };
};

/** What a transaction's state is called, in the lists and in the notices. */
export function stateLabel(r: Pick<TxRecord, 'state' | 'cancelHash' | 'delivery' | 'oldPhone'>): string {
  // Out, but no RPC said it has it (audit M10), nor a cancel sent for it (audit C255): it may be on its way. Never
  // "not sent".
  if (r.state === 'sent') return r.delivery === 'unknown' ? tl('確認中') : r.cancelHash ? tl('取り消し中') : tl('発信済');
  if (r.state === 'lost' && r.oldPhone) return tl('確認できず');
  const names: Record<Exclude<TxState, 'sent'>, string> = { waiting: tl('発信待ち'), done: tl('完了'), failed: tl('失敗'), cancelled: tl('取り消し'), lost: tl('送れず') };
  return names[r.state];
}

/**
 * Whether a record's transaction carries the account's OWN EIP-7702 authorization (carriesOwnAuthorization in
 * src/core/chain/fees.ts: 「委任を取り消す」, 「残った鍵を消す」; D160, audit A3B-L11, D153): marked so when it was sent,
 * or, for one sent before the mark was kept (or whose mark was lost), any of its kept bytes is a type-4 transaction
 * with an authorization for the number after its own (what a sender signs for itself). Such a one is never cancelled:
 * a cancel would use up its number and leave the authorization, public once sent, good for the next number. A
 * register's 「手数料はお店」 (the customer's authorization) can still be cancelled.
 */
export function holdsAuthorization(r: Pick<TxRecord, 'authorization' | 'raws'>): boolean {
  if (r.authorization) return true;
  return Object.values(r.raws ?? {}).some((raw) => {
    if (!/^0x04/i.test(raw)) return false;
    try {
      const tx = parseTransaction(raw);
      return tx.nonce !== undefined && (tx.authorizationList ?? []).some((a) => a.nonce === tx.nonce! + 1);
    } catch {
      // Bytes that cannot be read: as one that carries it (the safe side).
      return true;
    }
  });
}

/** The record's cancels, oldest first, `cancelHash` (the newest) last. */
export function cancelsOf(r: Pick<TxRecord, 'cancelHash' | 'cancels'>): Hex[] {
  return [...(r.cancels ?? []).filter((h) => h !== r.cancelHash), ...(r.cancelHash ? [r.cancelHash] : [])];
}

/** Whether `hash` is a cancel of the record: the newest, or one sent before it (audit A2-L63). */
export const isCancel = (r: Pick<TxRecord, 'cancelHash' | 'cancels'>, hash: Hex) => cancelsOf(r).includes(hash);

/**
 * Whether `hash` is one of a record's own transactions (not one of its cancels) and that record was cancelled: a
 * cancel got in for its number, so it never ran. The home list says 取り消し for such a send (device check 2026-12-13:
 * it said 送りました, the wait for its receipt having taken the cancel's for its own).
 */
export const cancelledIn = (list: readonly TxRecord[], hash: Hex) =>
  list.some((x) => x.state === 'cancelled' && x.hashes.includes(hash) && !isCancel(x, hash));

/**
 * Whether the transaction of `hash` never got in as far as the app can tell (送れず in 2-5 履歴): turned away by every
 * RPC, or something else took its number. The home list says the same of such a send (audit A4-I123).
 */
export const lostIn = (list: readonly TxRecord[], hash: Hex) => list.some((x) => x.state === 'lost' && x.hashes.includes(hash) && !isCancel(x, hash));

/** How many finished transactions are kept; ones still in progress are never dropped. */
export const MAX_FINISHED = 200;

export const inProgressState = (s: TxState) => s === 'waiting' || s === 'sent';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Oldest first. The list is kept newest first, so two approved in the same millisecond still come out in the order they came in. */
const oldestFirst = (list: TxRecord[]) => [...list].reverse().sort((a, b) => a.at - b.at);
const of = (r: TxRecord, from: Address, network: NetworkId) => r.network === network && same(r.from, from);

export function addTx(list: TxRecord[], r: TxRecord): TxRecord[] {
  const next = [r, ...list.filter((x) => x.id !== r.id).map(letPayerGo)];
  let finished = 0;
  return next.filter((x) => inProgressState(x.state) || ++finished <= MAX_FINISHED);
}

/**
 * A 「手数料はお店」 payment found in a block (audit A4-I86): it is over, and has no number of the account's, so nothing
 * that counts numbers, sends again or cancels looks at it. Once for each transaction.
 */
export function addShopPaid(list: TxRecord[], p: { network: NetworkId; from: Address; hash: Hex; at: number; fn: string; shop: { to: Address; name?: string } }): TxRecord[] {
  if (list.some((x) => x.hashes.includes(p.hash))) return list;
  return addTx(list, { id: `shop-${p.hash}`, network: p.network, from: p.from, fn: p.fn, site: null, at: p.at, state: 'done', hashes: [p.hash], mined: p.hash, shop: p.shop });
}

export function patchTx(list: TxRecord[], id: string, patch: Partial<TxRecord>): TxRecord[] {
  return list.map((x) => (x.id === id ? { ...x, ...patch } : x));
}

/**
 * What a register's payment pays the shop, and who pays: as it was kept when it was sent, or, on a record from before
 * that was kept, as its call has it (audit A4-J185). Null for any other transaction.
 */
export function paymentOf(r: Pick<TxRecord, 'pays' | 'call' | 'from'>): { payer: Address; token: Address; amount: bigint } | null {
  if (r.pays) return { ...r.pays, amount: BigInt(r.pays.amount) };
  const pay = r.call ? paymentIn(r.call.data, r.from) : null;
  return pay && { payer: r.call!.to, ...pay };
}

/** Whether a payment sent at `at` can bring nothing new any more, by the phone's clock. */
const longPast = (at: number) => Math.abs(Date.now() - at) > MAY_ARRIVE_MS;

/** Of a register's payment that went through, who paid is let go once nothing of it can come any more (audit A4-J218). */
function letPayerGo(x: TxRecord): TxRecord {
  if (!x.pays || x.state !== 'done' || !longPast(x.at)) return x;
  const { pays: _pays, ...rest } = x;
  void _pays;
  return rest;
}

/**
 * Once a transaction is over, what was kept to send it again is dropped, and what a register's payment pays too, unless
 * its money may still come: the list gave it up, or one RPC alone says that its cancel is in (audit A4-J185, A4-J186).
 * Of one that went through it is kept for as long as it could have come: the next order has not seen its money yet
 * (audit A4-J218). Let go with the next transaction, or the next start of the app, after that (letPayerGo).
 */
export function endTx(list: TxRecord[], id: string, state: Exclude<TxState, 'waiting' | 'sent'>, mined?: Hex): TxRecord[] {
  return list.map((x) => {
    if (x.id !== id) return letPayerGo(x);
    const { call: _call, callMac: _mac, fee: _fee, raws: _raws, delivery: _delivery, pays, ...rest } = x;
    void _call;
    void _mac;
    void _fee;
    void _raws;
    void _delivery;
    const open = state === 'lost' || state === 'done' || (state === 'cancelled' && x.oneSaid);
    return { ...rest, ...(pays && open ? { pays } : null), state, ...(mined ? { mined } : null) };
  });
}

/**
 * One account's unfinished transactions on one network, in the order they
 * go out: the ones already sent (by their number), then the ones waiting
 * (oldest first).
 */
export function inProgress(list: TxRecord[], from: Address, network: NetworkId): TxRecord[] {
  const mine = list.filter((x) => of(x, from, network));
  const sent = mine.filter((x) => x.state === 'sent').sort((a, b) => (a.nonce ?? 0) - (b.nonce ?? 0) || a.at - b.at);
  const waiting = oldestFirst(mine.filter((x) => x.state === 'waiting'));
  return [...sent, ...waiting];
}

/** One account's finished transactions on one network, newest first. */
export function finished(list: TxRecord[], from: Address, network: NetworkId): TxRecord[] {
  return list.filter((x) => of(x, from, network) && !inProgressState(x.state)).sort((a, b) => b.at - a.at);
}

/**
 * The waiting transactions whose turn it is: for each account on each
 * network, the oldest one waiting, and only while nothing that account
 * sent there is still on its way.
 */
export function nextToSend(list: TxRecord[]): TxRecord[] {
  const out: TxRecord[] = [];
  const seen = new Set<string>();
  for (const r of oldestFirst(list)) {
    if (r.state !== 'waiting') continue;
    const key = `${r.network}:${r.from.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!list.some((x) => x.state === 'sent' && of(x, r.from, r.network))) out.push(r);
  }
  return out;
}

/** `main`, and with it how many waiting transactions of a site were taken back by what the owner just did (audit C287). */
export function withTakenBack(main: string, n: number): string;
export function withTakenBack(main: string | null, n: number): string | null;
export function withTakenBack(main: string | null, n: number): string | null {
  return [main, n ? tl('発信待ちの取引 {n} 件を取り消しました', { n }) : null].filter(Boolean).join('\n') || null;
}

/** One account's transactions on one network that are out (sent, not in a block yet) and hold a number. */
export function outWithNumber(list: TxRecord[], from: Address, network: NetworkId): TxRecord[] {
  return list.filter((x) => x.state === 'sent' && x.nonce !== undefined && of(x, from, network));
}

/**
 * The number for the next new transaction: the first at or after what the chain counts that none of `taken` (the
 * numbers of this app's own transactions still out) holds. A number freed in between (a send every RPC turned away)
 * is filled, so no transaction waits behind a gap.
 */
export function freeNonce(fromChain: number, taken: Iterable<number>): number {
  const held = new Set(taken);
  let n = fromChain;
  while (held.has(n)) n++;
  return n;
}

/**
 * The app was closed and opened again: a transaction that was waiting was
 * held in memory only, so it is gone, and is not sent now by surprise.
 * One already sent is still out there, and is looked for again.
 */
export function afterRestart(list: TxRecord[]): TxRecord[] {
  return list.reduce<TxRecord[]>((l, x) => (x.state === 'waiting' ? endTx(l, x.id, 'lost') : l), list);
}

/**
 * A fee high enough to take the place of a transaction already sent for
 * the same number: the network's price now, and at least an eighth more
 * than before on both parts (nodes refuse a replacement that adds less
 * than a tenth).
 */
export function bumpFee(old: TxFee, now: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }, gas = BigInt(old.gas)): { gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; maxFee: bigint } {
  const up = (v: string) => (BigInt(v) * 1125n + 999n) / 1000n;
  const max = (a: bigint, b: bigint) => (a > b ? a : b);
  const maxPriorityFeePerGas = max(now.maxPriorityFeePerGas, up(old.maxPriorityFeePerGas));
  const maxFeePerGas = max(max(now.maxFeePerGas, up(old.maxFeePerGas)), maxPriorityFeePerGas);
  return { gas, maxFeePerGas, maxPriorityFeePerGas, maxFee: gas * maxFeePerGas };
}

/**
 * Names for calls the wallet does not read the arguments of, by the first
 * four bytes of the call. A short list of common ones, kept in the app:
 * nothing is looked up anywhere. Two functions can share those four bytes,
 * so the name is a label for the list, never a promise of what a call does.
 */
const KNOWN = [
  'transfer(address,uint256)',
  'transferFrom(address,address,uint256)',
  'safeTransferFrom(address,address,uint256)',
  'safeTransferFrom(address,address,uint256,bytes)',
  'safeTransferFrom(address,address,uint256,uint256,bytes)',
  'safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
  'approve(address,uint256)',
  // Permit2's take-backs (D38: named in the list, not red).
  'lockdown((address,address)[])',
  'invalidateNonces(address,address,uint48)',
  'invalidateUnorderedNonces(uint256,uint256)',
  'increaseAllowance(address,uint256)',
  'setApprovalForAll(address,bool)',
  'deposit()',
  'deposit(uint256)',
  'deposit(uint256,address)',
  'withdraw()',
  'withdraw(uint256)',
  'withdraw(uint256,address,address)',
  'stake(uint256)',
  'unstake(uint256)',
  'claim()',
  'claim(uint256)',
  'claimRewards()',
  'getReward()',
  'exit()',
  'mint()',
  'mint(uint256)',
  'mint(address,uint256)',
  'burn(uint256)',
  'redeem(uint256)',
  'delegate(address)',
  'setPayout(address)',
  'acceptPayout()',
  'transferOwnership(address)',
  'acceptOwnership()',
  'renounceOwnership()',
  'multicall(bytes[])',
  'multicall(uint256,bytes[])',
  'execute(bytes,bytes[])',
  'execute(bytes,bytes[],uint256)',
  'swapExactTokensForTokens(uint256,uint256,address[],address,uint256)',
  'swapExactETHForTokens(uint256,address[],address,uint256)',
  'swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
  'addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)',
  'removeLiquidity(address,address,uint256,uint256,uint256,address,uint256)',
] as const;

let names: Map<string, string> | null = null;
function knownName(selector: string): string | undefined {
  if (!names) names = new Map(KNOWN.map((sig) => [toFunctionSelector(sig), sig.slice(0, sig.indexOf('('))]));
  return names.get(selector.toLowerCase());
}

/**
 * What a transaction is called in the list: the function's name where the
 * app can tell it, else the first four bytes of the call as they are. A
 * send, move or allowance by another standard form (DAI's push, transferAndCall,
 * approveAndCall…) is named by its own four bytes, as before it was read (audit A2-M8).
 */
export function functionName(d: Decoded | undefined): string {
  switch (d?.kind) {
    case 'send-native':
      return tl('送金');
    case 'send-token':
      if (d.selector) return knownName(d.selector) ?? d.selector;
      return 'transfer';
    case 'approve':
      if (d.selector) return knownName(d.selector) ?? d.selector;
      return d.via === 'permit2' ? tl('approve（Permit2）') : d.increase ? 'increaseAllowance' : 'approve';
    case 'move':
      if (d.selector) return knownName(d.selector) ?? d.selector;
      return d.shape === 'transferFrom' ? 'transferFrom' : d.items.length > 1 ? 'safeBatchTransferFrom' : 'safeTransferFrom';
    case 'batch':
      return tl('multicall（{n}）', { n: d.calls.length });
    case 'approve-all':
      if (d.selector) return knownName(d.selector) ?? d.selector;
      return 'setApprovalForAll';
    case 'contract-call':
      return knownName(d.selector) ?? d.selector;
    case 'deploy':
      return 'deploy';
    default:
      return tl('不明');
  }
}

/**
 * What a kept call does, for the card that signs it again with a higher fee (audit L30): `what` in a few words,
 * `to` whom (shown whole). Only the listed tokens are named; one added by hand only claims its name.
 */
export function callWhat(call: TxCall, network: NetworkId): { what: string; to: Address } {
  const d = decodeTransaction({ to: call.to, value: call.value, data: call.data });
  const coin = nativeToken(network);
  const coins = (v: bigint) => `${formatAmount(v, coin.decimals, 6)} ${coin.symbol}`;
  const listed = (a: Address) => tokensFor(network).find((t) => t.address !== null && same(t.address, a));
  const token = (a: Address) => listed(a)?.symbol ?? tl('トークン（{start}…{end}）', { start: a.slice(0, 6), end: a.slice(-4) });
  switch (d.kind) {
    case 'send-native':
      return { what: tl('{amount} を送る', { amount: coins(d.value) }), to: d.to };
    case 'send-token': {
      const t = listed(d.token);
      return { what: t ? tl('{amount} {symbol} を送る', { amount: formatAmount(d.amount, t.decimals, 6), symbol: t.symbol }) : tl('{token} を送る', { token: token(d.token) }), to: d.to };
    }
    case 'approve':
      return { what: tl('{token} を使ってよいとする', { token: token(d.token) }), to: d.spender };
    default: {
      const value = 'value' in d && typeof d.value === 'bigint' && d.value > 0n ? coins(d.value) : null;
      return {
        what: value
          ? tl('{amount} を付けて、コントラクトを呼ぶ（{name}）', { amount: value, name: functionName(d) })
          : tl('コントラクトを呼ぶ（{name}）', { name: functionName(d) }),
        to: call.to,
      };
    }
  }
}

const HEX = /^0x[0-9a-fA-F]*$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const NUMBER = /^\d+$/;
/** An amount a token can move, above 0 (a uint256 has 78 digits at most). */
const isAmount = (v: unknown): v is string => typeof v === 'string' && /^\d{1,78}$/.test(v) && BigInt(v) > 0n && BigInt(v) <= maxUint256;
/** The longest signed transaction kept (a contract with its code is the largest kind; 128 KiB of bytes). */
const MAX_RAW = 2 + 2 * 131_072;
const STATES: TxState[] = ['waiting', 'sent', 'done', 'failed', 'cancelled', 'lost'];

function parseRecord(x: unknown): TxRecord | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.network !== 'string' || typeof r.from !== 'string' || !ADDRESS.test(r.from)) return null;
  if (typeof r.fn !== 'string' || !(r.site === null || typeof r.site === 'string') || typeof r.at !== 'number') return null;
  if (!STATES.includes(r.state as TxState)) return null;
  if (!Array.isArray(r.hashes) || !r.hashes.every((h) => typeof h === 'string' && HASH.test(h))) return null;
  const out: TxRecord = { id: r.id, network: r.network as NetworkId, from: r.from as Address, fn: r.fn.slice(0, 80), site: r.site as string | null, at: r.at, state: r.state as TxState, hashes: r.hashes as Hex[] };
  if (typeof r.nonce === 'number' && Number.isInteger(r.nonce) && r.nonce >= 0) out.nonce = r.nonce;
  if (typeof r.cancelHash === 'string' && out.hashes.includes(r.cancelHash as Hex)) out.cancelHash = r.cancelHash as Hex;
  if (Array.isArray(r.cancels)) {
    const cancels = out.hashes.filter((h) => (r.cancels as unknown[]).includes(h));
    if (cancels.length) out.cancels = cancels;
  }
  if (typeof r.mined === 'string' && out.hashes.includes(r.mined as Hex)) out.mined = r.mined as Hex;
  const c = r.call as Record<string, unknown> | undefined;
  if (c && typeof c === 'object' && typeof c.to === 'string' && ADDRESS.test(c.to) && typeof c.value === 'string' && NUMBER.test(c.value) && (c.data === undefined || (typeof c.data === 'string' && HEX.test(c.data)))) {
    out.call = { to: c.to as Address, value: c.value, ...(c.data ? { data: c.data as Hex } : null) };
    if (typeof r.callMac === 'string' && /^[0-9a-f]{64}$/.test(r.callMac)) out.callMac = r.callMac;
  }
  const f = r.fee as Record<string, unknown> | undefined;
  if (f && typeof f === 'object' && [f.gas, f.maxFeePerGas, f.maxPriorityFeePerGas].every((v) => typeof v === 'string' && NUMBER.test(v))) {
    out.fee = { gas: f.gas as string, maxFeePerGas: f.maxFeePerGas as string, maxPriorityFeePerGas: f.maxPriorityFeePerGas as string };
  }
  if (KINDS.includes(r.kind as TxKind)) out.kind = r.kind as TxKind;
  if (r.authorization === true) out.authorization = true;
  if (out.state === 'lost' && r.oldPhone === true) out.oldPhone = true;
  if (out.state === 'cancelled' && r.oneSaid === true) out.oneSaid = true;
  if (typeof r.leftAt === 'string' && HASH.test(r.leftAt)) out.leftAt = r.leftAt as Hex;
  const shop = r.shop as Record<string, unknown> | undefined;
  if (shop && typeof shop === 'object' && typeof shop.to === 'string' && ADDRESS.test(shop.to)) {
    out.shop = { to: shop.to as Address, ...(typeof shop.name === 'string' && sponsorName(shop.name) === shop.name ? { name: shop.name } : null) };
  }
  const pays = r.pays as Record<string, unknown> | undefined;
  if (out.kind === 'shop' && !(out.state === 'done' && longPast(out.at)) && pays && typeof pays === 'object' && [pays.payer, pays.token].every((a) => typeof a === 'string' && ADDRESS.test(a)) && isAmount(pays.amount)) {
    out.pays = { payer: pays.payer as Address, token: pays.token as Address, amount: pays.amount };
  }
  if (out.state === 'sent' && (r.delivery === 'accepted' || r.delivery === 'unknown')) out.delivery = r.delivery;
  // Bytes are kept only for a hash of the record, and only when they are the bytes of that hash.
  const w = r.raws as Record<string, unknown> | undefined;
  if (out.state === 'sent' && w && typeof w === 'object' && !Array.isArray(w)) {
    const raws: Record<Hex, Hex> = {};
    for (const h of out.hashes) {
      const raw = w[h];
      if (typeof raw === 'string' && raw.length <= MAX_RAW && HEX.test(raw) && raw.length % 2 === 0 && raw.length > 2 && keccak256(raw as Hex) === h) raws[h] = raw as Hex;
    }
    if (Object.keys(raws).length) out.raws = raws;
  }
  // One that was sent is only worth looking for with its number and at least one hash.
  if (out.state === 'sent' && (out.nonce === undefined || !out.hashes.length)) return null;
  return out;
}

/** Reads the saved list; anything malformed is dropped rather than trusted. */
export function parseActivity(raw: string | null): TxRecord[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.map(parseRecord).filter((x): x is TxRecord => x !== null);
  } catch {
    return [];
  }
}
