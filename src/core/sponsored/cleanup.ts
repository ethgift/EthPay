import { decodeFunctionData, encodeFunctionData, getAddress, isAddressEqual, type Address, type Hex } from 'viem';

import { caliburAbi, caliburSelfExecuteAbi, ENTRY_POINT_V08 } from './calibur';
import { BatchRefused, MAX_CLEANUP, type Call, type Cleanup } from './payment';

/**
 * 「残った鍵を消す」 (audit A3B-M2, the owner's decision D153 of 2026-12-14): keys, ETH allowances and an entry point
 * left in the account's storage by an earlier use of Calibur (another wallet, or v1.1.0) are removed by a transaction
 * the account sends itself, never in a payment the register sends.
 *
 * Why not in the payment: the delegation in a 「手数料はお店」 answer is signed for the account's current number and can
 * be put in any transaction by anyone. The holder of a leftover key could take it from the answer, put Calibur on the
 * account in a transaction of their own and, in that same transaction, move everything with the old key, before the
 * register's payment (with its removals) is in a block. An account with leftovers is therefore never paid from with
 * 「手数料はお店」 (it pays with the ordinary QR).
 *
 * Why this way is safe: sent by the account itself, the delegation is signed for the number after the transaction's own
 * (the sender's number goes up before authorizations are looked at), so it can only be used once that transaction's
 * number is used, that is, in this very transaction, where the removals run right after it. Nothing else can come
 * between. It must never be replaced by a cancel (D160): with the transaction gone, the delegation would be good for
 * the next number, and public.
 *
 * What it removes is only what was read from the chain just before (and checked by other endpoints): one `revoke` for
 * each key, `approveNative(spender, 0)` for each leftover allowance, the entry point put back to v0.8. Never a key or an
 * allowance added, nothing else. The batch turns back whole on any failure (`revertOnFailure`).
 */

/** The calls that remove `c` from `account`, in the order checkBatch and checkCleanupData take them. */
export function cleanupCalls(account: Address, c: Cleanup): Call[] {
  const self = getAddress(account);
  return [
    ...c.keys.map((h) => ({ to: self, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'revoke', args: [h] }) })),
    ...c.spenders.map((s) => ({ to: self, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'approveNative', args: [s, 0n] }) })),
    ...(c.resetEntryPoint ? [{ to: self, value: 0n, data: encodeFunctionData({ abi: caliburAbi, functionName: 'updateEntryPoint', args: [ENTRY_POINT_V08] }) }] : []),
  ];
}

/** The data of the account's transaction to itself that removes `c`. Checked (checkCleanupData) before it is returned. */
export function cleanupData(account: Address, c: Cleanup): Hex {
  const data = encodeFunctionData({ abi: caliburSelfExecuteAbi, functionName: 'execute', args: [{ calls: cleanupCalls(account, c), revertOnFailure: true }] });
  checkCleanupData(account, data);
  return data;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** How many removals checked cleanup `data` makes (checkCleanupData first: throws when it is not one). */
export function cleanupCallCount(account: Address, data: Hex): number {
  checkCleanupData(account, data);
  return decodeFunctionData({ abi: caliburSelfExecuteAbi, data }).args[0].calls.length;
}

/**
 * The least gas 「残った鍵を消す」 is sent with, whatever the endpoints estimate (reviewed 2026-12-14): an estimate that
 * clears the transaction's own cost but not the removals' (an endpoint that lies low, or that drops the code put in its
 * place and estimates a call to an account with no code) would turn the removals back in their block with the
 * delegation on. 21,000 + one authorization (52,006 after Glamsterdam) + the batch's own cost, and for each removal more
 * than a revoke takes: about 27,000 now, about 105,000 after Glamsterdam (audit A4, C299). Gas not used is not paid for.
 */
export function cleanupGasFloor(account: Address, data: Hex): bigint {
  return 21_000n + 52_006n + 40_000n + 115_000n * BigInt(cleanupCallCount(account, data));
}

/**
 * Throws (BatchRefused) unless `data` is exactly execute(BatchedCall) of removals on `account` itself: at least one,
 * each key revoked at most once, then each allowance put back to 0 at most once, then at most the entry point put back
 * to v0.8; nothing else, no value, `revertOnFailure` on. Run where the transaction is signed (signWithNonce), whatever
 * built it.
 */
export function checkCleanupData(account: Address, data: Hex): void {
  const refuse = (why: string): never => {
    throw new BatchRefused(why);
  };
  let outer: ReturnType<typeof decodeFunctionData<typeof caliburSelfExecuteAbi>>;
  try {
    outer = decodeFunctionData({ abi: caliburSelfExecuteAbi, data });
  } catch {
    return refuse('cleanup-call');
  }
  const [batch] = outer.args;
  if (!same(encodeFunctionData({ abi: caliburSelfExecuteAbi, functionName: 'execute', args: [batch] }), data)) refuse('cleanup-call');
  if (!batch.revertOnFailure) refuse('revertOnFailure');
  const calls = batch.calls;
  if (!calls.length || calls.length > 2 * MAX_CLEANUP + 1) refuse('cleanup');
  let stage = 0;
  const keys = new Set<string>();
  const spenders = new Set<string>();
  for (const c of calls) {
    if (!isAddressEqual(c.to, account) || c.value !== 0n) refuse('self-call');
    let d: ReturnType<typeof decodeFunctionData<typeof caliburAbi>>;
    try {
      d = decodeFunctionData({ abi: caliburAbi, data: c.data });
    } catch {
      return refuse('self-call');
    }
    if (!same(encodeFunctionData({ abi: caliburAbi, functionName: d.functionName, args: d.args } as Parameters<typeof encodeFunctionData>[0]), c.data)) refuse('self-call');
    if (d.functionName === 'revoke') {
      const h = (d.args[0] as Hex).toLowerCase();
      if (stage > 0 || keys.has(h)) refuse('revoke');
      keys.add(h);
    } else if (d.functionName === 'approveNative') {
      const [spender, amount] = d.args as readonly [Address, bigint];
      const s = spender.toLowerCase();
      if (stage > 1 || amount !== 0n || spenders.has(s)) refuse('approveNative');
      stage = 1;
      spenders.add(s);
    } else if (d.functionName === 'updateEntryPoint') {
      if (stage > 1 || !isAddressEqual(d.args[0] as Address, ENTRY_POINT_V08)) refuse('updateEntryPoint');
      stage = 2;
    } else refuse('self-call');
  }
  if (keys.size > MAX_CLEANUP || spenders.size > MAX_CLEANUP) refuse('cleanup');
}
