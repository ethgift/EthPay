import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, hashTypedData, isAddressEqual, zeroAddress, zeroHash, type Address, type Hex, type TypedDataDomain } from 'viem';

import { CALIBUR, caliburAbi, ENTRY_POINT_V08, isSponsoredChain, SIGNED_BATCH_TYPES } from './calibur';

/**
 * The payment signature (docs/EIP7702.md §8): what the customer's wallet signs for one payment at a register that pays
 * the fee. It is built here from the register's QR and what was read from the chain, and from nothing else, and it is
 * checked against release condition 4 before it is signed:
 *
 * - one call that matters: the token's `transfer(shop, amount)`, last;
 * - before it, only when the customer chose 「消して払う」: one `revoke` for each key read from the chain, one
 *   `approveNative(spender, 0)` for each leftover allowance read from the chain, and the entry point put back to
 *   Calibur's own (v0.8) when it was changed. Never an allowance of more than 0, never a key added, nothing else;
 * - a call to the zero address is never made (Calibur reads it as "this account");
 * - the deadline and the sender (the register's address) are always there: 0 would mean "never" and "anyone";
 * - a failed call turns the whole batch back (`revertOnFailure`), so that "in a block" never means "half done";
 * - signed with the account's own key (keyHash 0), on Calibur's nonce line 0.
 */

/** How long a payment signature can be used: ten minutes from the chain's latest block (the owner's decision). */
export const DEADLINE_S = 600;
/**
 * How long after it was signed a transaction for an order may still bring the money: the customer's signature lives
 * ten minutes from the chain's clock when it was made, and one that would live longer is not taken (prepareSponsored).
 */
export const MAY_ARRIVE_MS = (DEADLINE_S + 120) * 1000;

/**
 * How far ahead of the phone's clock the chain's latest block may be taken at its word (audit A3B-L2): an hour. A phone
 * whose clock is a few minutes slow is common, and such a customer must still sign the ordinary ten minutes (a tighter
 * bound shortened their deadline below what the register takes: review of the fixes, 2026-12-14). An hour still keeps
 * one endpoint that says its newest block is a year ahead from making a signature live for a year.
 */
export const CLOCK_LEAD_S = 3600;

/**
 * The deadline the customer signs: the chain's latest block + ten minutes, with that block's time taken as no later
 * than the phone's clock + an hour (audit A3B-L2). Honest blocks are a few seconds behind the phone, and phones are
 * rarely an hour slow, so nothing changes for honest customers; a lying endpoint gains at most an hour.
 */
export function signDeadline(blockTime: bigint, phoneMs: number): bigint {
  const lead = BigInt(Math.floor(phoneMs / 1000)) + BigInt(CLOCK_LEAD_S);
  return (blockTime < lead ? blockTime : lead) + BigInt(DEADLINE_S);
}

/** The most leftover keys, and allowances, one payment removes: the QR must stay readable. More: the ordinary QR. */
export const MAX_CLEANUP = 8;

export type Call = { to: Address; value: bigint; data: Hex };
export type SignedBatch = {
  batchedCall: { calls: Call[]; revertOnFailure: boolean };
  nonce: bigint;
  keyHash: Hex;
  executor: Address;
  deadline: bigint;
};

/** What the register's QR asks to be paid. */
export type Order = { chainId: number; token: Address; amount: bigint; shop: Address };

/** What 「消して払う」 removes, as read from the chain just before signing. */
export type Cleanup = { keys: Hex[]; spenders: Address[]; resetEntryPoint: boolean };

export const NO_CLEANUP: Cleanup = { keys: [], spenders: [], resetEntryPoint: false };

/** The account's EIP-712 domain under Calibur v1.0.0, as read from the chain (the salt can be changed by the account). */
export type CaliburDomain = { name: string; version: string; chainId: number; verifyingContract: Address; salt: Hex };

export class BatchRefused extends Error {
  constructor(public readonly why: string) {
    super(`Payment signature refused: ${why}`);
  }
}

const transferData = (shop: Address, amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [shop, amount] });

/** The batch for one payment. `cleanup` only when the customer chose 「消して払う」. Checked (checkBatch) before it is returned. */
export function paymentBatch(p: { account: Address; order: Order; seq: bigint; deadline: bigint; cleanup?: Cleanup }): SignedBatch {
  const cleanup = p.cleanup ?? NO_CLEANUP;
  const self = getAddress(p.account);
  const calls: Call[] = [
    ...cleanup.keys.map((h) => ({ to: self, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'revoke', args: [h] }) })),
    ...cleanup.spenders.map((s) => ({ to: self, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'approveNative', args: [s, 0n] }) })),
    ...(cleanup.resetEntryPoint ? [{ to: self, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'updateEntryPoint', args: [ENTRY_POINT_V08] }) }] : []),
    { to: getAddress(p.order.token), value: 0n, data: transferData(p.order.shop, p.order.amount) },
  ];
  const batch: SignedBatch = { batchedCall: { calls, revertOnFailure: true }, nonce: p.seq, keyHash: zeroHash, executor: getAddress(p.order.shop), deadline: p.deadline };
  checkBatch(batch, { account: self, order: p.order, read: cleanup });
  return batch;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Release condition 4, as one rule: throws (BatchRefused) unless `b` is exactly a payment of `order` from `account`,
 * with nothing before it but the removals of what `read` lists, each at most once, in order. Run on every batch before
 * it is signed, and by the register before it sends one.
 */
export function checkBatch(b: SignedBatch, p: { account: Address; order: Order; read: Cleanup }): void {
  const { account, order, read } = p;
  const refuse = (why: string): never => {
    throw new BatchRefused(why);
  };
  if (!isSponsoredChain(order.chainId)) refuse('chain');
  if (!(order.amount > 0n)) refuse('amount');
  for (const a of [order.token, order.shop]) if (isAddressEqual(a, zeroAddress) || isAddressEqual(a, account)) refuse('address');
  if (isAddressEqual(order.token, order.shop)) refuse('address');
  if (!b.batchedCall.revertOnFailure) refuse('revertOnFailure');
  if (b.keyHash !== zeroHash) refuse('keyHash');
  if (isAddressEqual(b.executor, zeroAddress) || !isAddressEqual(b.executor, order.shop)) refuse('executor');
  if (!(b.deadline > 0n)) refuse('deadline');
  if (b.nonce < 0n || b.nonce >= 2n ** 64n) refuse('nonce');
  if (read.keys.length > MAX_CLEANUP || read.spenders.length > MAX_CLEANUP) refuse('cleanup');

  const calls = b.batchedCall.calls;
  if (!calls.length) refuse('calls');
  const last = calls[calls.length - 1];
  if (!isAddressEqual(last.to, order.token) || last.value !== 0n || !same(last.data, transferData(order.shop, order.amount))) refuse('transfer');

  // What may come before it: in this order, each at most once, and only what was read.
  const keys = read.keys.map((h) => h.toLowerCase());
  const spenders = read.spenders.map((s) => s.toLowerCase());
  let stage = 0;
  const seenKeys = new Set<string>();
  const seenSpenders = new Set<string>();
  for (const c of calls.slice(0, -1)) {
    if (!isAddressEqual(c.to, account) || c.value !== 0n) refuse('self-call');
    let d: ReturnType<typeof decodeFunctionData<typeof caliburAbi>>;
    try {
      d = decodeFunctionData({ abi: caliburAbi, data: c.data });
    } catch {
      return refuse('self-call');
    }
    // A call's data must be exactly what encoding its arguments gives (no extra bytes after them).
    if (!same(encodeFunctionData({ abi: caliburAbi, functionName: d.functionName, args: d.args } as Parameters<typeof encodeFunctionData>[0]), c.data)) refuse('self-call');
    if (d.functionName === 'revoke') {
      const h = (d.args[0] as Hex).toLowerCase();
      if (stage > 0 || !keys.includes(h) || seenKeys.has(h)) refuse('revoke');
      seenKeys.add(h);
    } else if (d.functionName === 'approveNative') {
      const [spender, amount] = d.args as readonly [Address, bigint];
      const s = spender.toLowerCase();
      if (stage > 1 || amount !== 0n || !spenders.includes(s) || seenSpenders.has(s)) refuse('approveNative');
      stage = 1;
      seenSpenders.add(s);
    } else if (d.functionName === 'updateEntryPoint') {
      if (stage > 1 || !read.resetEntryPoint || !isAddressEqual(d.args[0] as Address, ENTRY_POINT_V08)) refuse('updateEntryPoint');
      stage = 2;
    } else refuse('self-call');
  }
  // 「消して払う」 removes all that was read, or nothing: a batch that leaves some out is not one this wallet makes.
  const cleaning = calls.length > 1;
  if (cleaning && (seenKeys.size !== keys.length || seenSpenders.size !== spenders.length || (stage === 2) !== read.resetEntryPoint)) refuse('cleanup');
}

/** The account's domain, checked: Calibur v1.0.0's name and version, the chain `chainId` (one of sponsoredChains), the account itself. */
export function checkDomain(d: CaliburDomain, account: Address, chainId: number): CaliburDomain {
  if (d.name !== CALIBUR.name || d.version !== CALIBUR.version || !isSponsoredChain(chainId) || d.chainId !== chainId || !isAddressEqual(d.verifyingContract, account) || !/^0x[0-9a-fA-F]{64}$/.test(d.salt)) {
    throw new BatchRefused('domain');
  }
  return { ...d, verifyingContract: getAddress(d.verifyingContract) };
}

/** The typed data the customer's key signs. */
export function batchTypedData(domain: CaliburDomain, b: SignedBatch) {
  return {
    domain: { name: domain.name, version: domain.version, chainId: domain.chainId, verifyingContract: domain.verifyingContract, salt: domain.salt } satisfies TypedDataDomain,
    types: SIGNED_BATCH_TYPES,
    primaryType: 'SignedBatchedCall' as const,
    message: b,
  };
}

/** The digest of the payment signature: what the wallet's records keep it under (it is not a transaction). */
export const batchDigest = (domain: CaliburDomain, b: SignedBatch): Hex => hashTypedData(batchTypedData(domain, b));

/** Calibur's wrapped signature: abi.encode(signature, hookData), with no hook data (the account's own key has no hook). */
export const wrapSignature = (signature: Hex): Hex => encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [signature, '0x']);

/** The register's call: execute(signedBatchedCall, wrappedSignature) on the customer's account. */
export function executeData(b: SignedBatch, signature: Hex): Hex {
  return encodeFunctionData({ abi: caliburAbi, functionName: 'execute', args: [b, wrapSignature(signature)] });
}

/** What such a call pays `shop`: the token and the amount of its last call. Null for any other call. */
export function paymentIn(data: Hex | undefined, shop: Address): { token: Address; amount: bigint } | null {
  try {
    const run = decodeFunctionData({ abi: caliburAbi, data: data ?? '0x' });
    if (run.functionName !== 'execute') return null;
    const last = run.args[0].batchedCall.calls.at(-1)!;
    const pay = decodeFunctionData({ abi: erc20Abi, data: last.data });
    return pay.functionName === 'transfer' && isAddressEqual(pay.args[0], shop) ? { token: getAddress(last.to), amount: pay.args[1] } : null;
  } catch {
    return null;
  }
}
