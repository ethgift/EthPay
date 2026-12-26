import { isAddress, isAddressEqual, type Address, type Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { refused } from '@/core/chain/sendErrors';

import { APPROVE_NATIVE_EVENT, CALIBUR, CALIBUR_DESIGNATION, caliburFromBlock, caliburAbi, delegationOf, ENTRY_POINT_V08, isPinnedCode, isSponsoredChain, keyHashOf, NATIVE_ALLOWANCE_UPDATED_EVENT, type Delegation } from './calibur';
import { checkDomain, MAX_CLEANUP, type CaliburDomain } from './payment';

/**
 * What the customer's wallet reads from the chain before it signs a payment whose fee the shop pays
 * (docs/EIP7702.md §8). Reads only: nothing is sent.
 *
 * An account that is not on Calibur v1.0.0 yet is read as it will be once it is: through Calibur's code, put at the
 * address for the read only (eth_call's state override; release condition 12). That is how keys or settings left by an
 * earlier use of Calibur (in another wallet, or under v1.1.0) are found: they stay in the account's storage whatever
 * its delegation is now, and v1.0.0 would read them as its own.
 */
export type AccountRead = {
  delegation: Delegation;
  /** Calibur's sequence number on nonce line 0: the payment signature's nonce. */
  seq: bigint;
  domain: CaliburDomain;
  /** Keys added under Calibur, by hash (keyAt, KeyLib.hash). */
  keys: Hex[];
  /** The account's entry point is not Calibur's own (EntryPoint v0.8). */
  entryPointChanged: boolean;
  /**
   * Leftover native-ETH allowances (approveNative) whose amount is not 0 now, found from the account's events.
   * Null when no RPC would search the account's events that far back: then only the keys and the entry point.
   */
  spenders: Address[] | null;
  /**
   * Everyone the account's events name as let draw ETH, whatever the amount now: other endpoints read each again
   * (confirmAccount), so that one endpoint saying 0 of a live allowance does not hide it (reviewed 2026-12-14).
   */
  candidates?: Address[];
  /** More keys or allowances than one payment can remove (MAX_CLEANUP). */
  tooMany: boolean;
};

export class NotPayable extends Error {
  constructor(public readonly reason: 'contract' | 'delegate-code' | 'read') {
    super(`Cannot pay with the shop paying the fee: ${reason}.`);
  }
}

/** Whether the code at Calibur's address is the code that was checked (release condition 3). Throws when it cannot be read. */
export async function delegateCodeHolds(client: ChainClient): Promise<boolean> {
  return isPinnedCode(await client.getCode({ address: CALIBUR.address }));
}

/**
 * Reads the account. Throws NotPayable('contract') for a contract, ('delegate-code') when the code at Calibur's address
 * is not the pinned one, and ('read') when the chain could not be read: in every such case the customer pays the
 * ordinary way, and nothing about delegation is signed (the owner's small points of 2026-12-13).
 */
export async function readAccount(client: ChainClient, account: Address, opts: { logClients?: ChainClient[] } = {}): Promise<AccountRead> {
  const chainId = client.chain?.id;
  if (!isSponsoredChain(chainId)) throw new NotPayable('read');
  let code: Hex | undefined;
  let pinned: boolean;
  try {
    [code, pinned] = await Promise.all([client.getCode({ address: account }), delegateCodeHolds(client)]);
  } catch {
    throw new NotPayable('read');
  }
  if (!pinned) throw new NotPayable('delegate-code');
  const delegation = delegationOf(code);
  if (delegation.kind === 'contract') throw new NotPayable('contract');
  // Read as under v1.0.0, whatever the account's code is now.
  const stateOverride = delegation.kind === 'calibur' ? undefined : [{ address: account, code: CALIBUR_DESIGNATION }];
  const read = <T>(functionName: 'getSeq' | 'keyCount' | 'ENTRY_POINT' | 'eip712Domain' | 'keyAt' | 'nativeAllowance', args: readonly unknown[] = []) =>
    client.readContract({ address: account, abi: caliburAbi, functionName, args, stateOverride } as Parameters<typeof client.readContract>[0]) as Promise<T>;
  try {
    const [seq, count, entryPoint, d] = await Promise.all([
      read<bigint>('getSeq', [0n]),
      read<bigint>('keyCount'),
      read<Address>('ENTRY_POINT'),
      read<readonly [Hex, string, string, bigint, Address, Hex, readonly bigint[]]>('eip712Domain'),
    ]);
    const domain = checkDomain({ name: d[1], version: d[2], chainId: Number(d[3]), verifyingContract: d[4], salt: d[5] }, account, chainId);
    const tooManyKeys = count > BigInt(MAX_CLEANUP);
    const keys: Hex[] = [];
    if (!tooManyKeys) {
      const got = await Promise.all(Array.from({ length: Number(count) }, (_, i) => read<{ keyType: number; publicKey: Hex }>('keyAt', [BigInt(i)])));
      for (const k of got) keys.push(keyHashOf(k));
    }
    let spenders: Address[] | null = null;
    const found = await allowanceSpenders(opts.logClients ?? [client], account, chainId);
    if (found) {
      const amounts = await Promise.all(found.map((s) => read<bigint>('nativeAllowance', [s])));
      spenders = found.filter((_, i) => amounts[i] > 0n);
    }
    return {
      delegation,
      seq,
      domain,
      keys,
      entryPointChanged: !isAddressEqual(entryPoint, ENTRY_POINT_V08),
      spenders,
      ...(found ? { candidates: found } : null),
      tooMany: tooManyKeys || (spenders?.length ?? 0) > MAX_CLEANUP,
    };
  } catch (e) {
    if (e instanceof NotPayable) throw e;
    throw new NotPayable('read');
  }
}

/** How many other endpoints must answer, and agree, before a delegation is signed (audit A3B-L3). */
export const MIN_OPINIONS = 2;

const sameDelegation = (a: Delegation, b: Delegation) => a.kind === b.kind && (a.kind !== 'other' || (b.kind === 'other' && isAddressEqual(a.delegate, b.delegate)));

/**
 * Before a delegation to Calibur v1.0.0 is signed (the account is not on it yet): the account's code, its number of
 * keys and its entry point, read again from each of `clients` (other endpoints, one each: opinions()), must be what
 * `read` says (audit A3B-L3). One endpoint that says "no keys" of an account that has one would otherwise have the
 * customer bring the old key back to life without being asked. False when any of them says otherwise, or fewer than
 * MIN_OPINIONS answer: then nothing is signed, as when the chain cannot be read. Never throws.
 */
export async function confirmAccount(clients: ChainClient[], account: Address, read: AccountRead): Promise<boolean> {
  // The chain the account was read on (its domain is checked for it).
  const chainId = read.domain.chainId;
  const answers = await Promise.all(
    clients.map(async (c): Promise<boolean | null> => {
      // Only an endpoint of the same chain: another's word is not about this account.
      if (c.chain?.id !== chainId || !isSponsoredChain(chainId)) return null;
      try {
        const code = await c.getCode({ address: account });
        const delegation = delegationOf(code);
        if (!sameDelegation(delegation, read.delegation)) return false;
        const stateOverride = delegation.kind === 'calibur' ? undefined : [{ address: account, code: CALIBUR_DESIGNATION }];
        const call = <T>(functionName: 'keyCount' | 'ENTRY_POINT' | 'nativeAllowance', args: readonly unknown[] = []) =>
          c.readContract({ address: account, abi: caliburAbi, functionName, args, stateOverride } as Parameters<typeof c.readContract>[0]) as Promise<T>;
        const candidates = read.candidates ?? [];
        const [count, entryPoint, ...amounts] = await Promise.all([call<bigint>('keyCount'), call<Address>('ENTRY_POINT'), ...candidates.map((s) => call<bigint>('nativeAllowance', [s]))]);
        // Each allowance the account's events name: live here exactly when it is live in `read` (reviewed 2026-12-14).
        const allowancesAgree = candidates.every((s, i) => (amounts[i] as bigint) > 0n === (read.spenders ?? []).some((x) => isAddressEqual(x, s)));
        return count === BigInt(read.keys.length) && !isAddressEqual(entryPoint as Address, ENTRY_POINT_V08) === read.entryPointChanged && allowancesAgree;
      } catch {
        return null;
      }
    }),
  );
  if (answers.some((a) => a === false)) return false;
  return answers.filter((a) => a === true).length >= MIN_OPINIONS;
}

/**
 * Whether something was left by an earlier use of Calibur, on an account not on v1.0.0 yet: such an account is not paid
 * from with 「手数料はお店」 (audit A3B-M2, D153; also an entry point that was moved, A3B-L1, D154). It is offered
 * 「残った鍵を消す」 instead (cleanup.ts). On v1.0.0 already, its keys, its allowances and its entry point are live anyway
 * and this payment signs no new delegation, so none of them counts (audit A4-I91).
 */
export function leftovers(r: AccountRead): boolean {
  return r.delegation.kind !== 'calibur' && (r.keys.length > 0 || r.entryPointChanged || (r.spenders?.length ?? 0) > 0);
}

/**
 * Everyone the account has ever let draw native ETH through Calibur (its ApproveNative and NativeAllowanceUpdated
 * events since Pectra), or null when none of `clients` would search that far back. All of them are asked side by side
 * and every spender any of them names is taken (D153): one endpoint that leaves a spender out no longer hides it, as
 * long as another names it. Whether any of them still may is read afterwards (nativeAllowance).
 */
export async function allowanceSpenders(clients: ChainClient[], account: Address, chainId: number): Promise<Address[] | null> {
  const answers = await Promise.all(
    clients.map(async (c): Promise<Address[] | null> => {
      try {
        // Only an RPC of the same chain: another's record is not this account's.
        if (c.chain?.id !== chainId) return null;
        const logs = await c.getLogs({ address: account, events: [APPROVE_NATIVE_EVENT, NATIVE_ALLOWANCE_UPDATED_EVENT], fromBlock: caliburFromBlock(chainId), toBlock: 'latest' });
        // ApproveNative's owner is the account itself (it is emitted by the account's own code).
        return logs.map((l) => (l.args as { spender?: Address }).spender).filter((x): x is Address => !!x);
      } catch {
        // This RPC will not search that far (or failed).
        return null;
      }
    }),
  );
  const whole = answers.filter((a): a is Address[] => a !== null);
  if (!whole.length) return null;
  const out: Address[] = [];
  for (const spender of whole.flat()) if (!out.some((x) => isAddressEqual(x, spender))) out.push(spender);
  return out;
}

/**
 * Before 「残った鍵を消す」 is sent (D153): the very call, run on each of `clients` (other endpoints, opinions()) as if
 * the account were on Calibur v1.0.0, must go through on every one that answers, and at least MIN_OPINIONS must answer.
 * A removal that would fail in its block is the one thing that must not happen: the delegation would stay and the
 * keys it was to remove would come alive (an endpoint that named a key the account does not have, say). Never throws.
 */
export async function cleanupWouldPass(clients: ChainClient[], account: Address, chainId: number, data: Hex): Promise<boolean> {
  const answers = await Promise.all(
    clients.map(async (c): Promise<boolean | null> => {
      if (c.chain?.id !== chainId || !isSponsoredChain(chainId)) return null;
      const stateOverride = [{ address: account, code: CALIBUR_DESIGNATION }];
      try {
        // An endpoint that drops the code put in place would run the call on an account with no code, which always
        // goes through: its yes is not counted unless Calibur answers through the same override (reviewed 2026-12-14).
        const entryPoint = (await c.readContract({ address: account, abi: caliburAbi, functionName: 'ENTRY_POINT', stateOverride } as Parameters<typeof c.readContract>[0])) as Address;
        if (!isAddress(entryPoint)) return null;
      } catch {
        return null;
      }
      try {
        await c.call({ account, to: account, data, stateOverride });
        return true;
      } catch (e) {
        // Turned back by the code, or no answer: only a turn-back is a no.
        return refused(e) ? false : null;
      }
    }),
  );
  if (answers.some((a) => a === false)) return false;
  return answers.filter((a) => a === true).length >= MIN_OPINIONS;
}
