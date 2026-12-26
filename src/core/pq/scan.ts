import type { Address } from 'viem';

import type { KnownKey, UsedBy, UsedMark } from './keyBook';
import type { KeyRegistry, RegisteredKey } from './registry';

/**
 * Which numbers of a phrase are already used, as far as the phone can tell.
 *
 * Three sources are put together:
 *
 * - the chain: the key registered now at each address of the phrase's old
 *   list (m/44'/60'/0'/0/n), compared with the keys derived here;
 * - this phone: numbers it registered itself, and numbers the addresses in
 *   the wallet answer to;
 * - the person: numbers they marked as used elsewhere.
 *
 * This cannot be complete. A key an address has since replaced, a key
 * registered at an address outside the list that was read, and a key not
 * derived here yet (so there is nothing to compare with) are not seen. That
 * is why the result is only a recommendation and the person picks the number.
 */

export type Found = { address: Address; key: RegisteredKey };

/** Reads, in order, the key registered at each address. Addresses still on their old key are left out. */
export async function readRegistered(registry: KeyRegistry, addresses: readonly Address[]): Promise<Found[]> {
  const out: Found[] = [];
  for (const address of addresses) {
    const key = await registry.readRegisteredKey(address);
    if (key) out.push({ address, key });
  }
  return out;
}

export type UsedInfo = {
  /** Every source that says so, strongest first: chain, device, user. */
  by: UsedBy[];
  /** Where it is registered, when a source knows. */
  address?: Address;
};

export type UsedView = {
  used: Map<number, UsedInfo>;
  /**
   * Keys found on the chain that match none of the keys derived so far: a
   * number not looked at yet, another key type, or a key from somewhere else.
   */
  unmatched: Found[];
};

const ORDER: readonly UsedBy[] = ['chain', 'device', 'user'];

export function usedView(input: {
  keyType: string;
  /** Public keys derived so far, of this key type. */
  keys: readonly KnownKey[];
  marks: readonly UsedMark[];
  found: readonly Found[];
  /** Numbers that addresses in this wallet answer to (accounts' own notes). */
  inUseHere?: readonly { number: number; address: Address }[];
}): UsedView {
  const used = new Map<number, UsedInfo>();
  const add = (number: number, by: UsedBy, address?: Address) => {
    const cur = used.get(number) ?? { by: [] };
    const sources = cur.by.includes(by) ? cur.by : [...cur.by, by].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    used.set(number, { by: sources, address: cur.address ?? address });
  };

  const byKey = new Map(input.keys.filter((k) => k.keyType === input.keyType).map((k) => [k.publicKey.toLowerCase(), k.number]));
  const unmatched: Found[] = [];
  for (const f of input.found) {
    const number = f.key.keyType === input.keyType ? byKey.get(f.key.publicKey.toLowerCase()) : undefined;
    if (number === undefined) unmatched.push(f);
    else add(number, 'chain', f.address);
  }
  for (const m of input.marks) if (m.keyType === input.keyType) add(m.number, m.by, m.address);
  for (const u of input.inUseHere ?? []) add(u.number, 'device', u.address);
  return { used, unmatched };
}

/** The smallest number from `from` on that nothing says is used: the one to recommend. */
export function firstUnused(used: ReadonlyMap<number, unknown>, from = 0): number {
  let n = from;
  while (used.has(n)) n++;
  return n;
}

/**
 * The next number whose public key has to be derived before a
 * recommendation can be made: going up from 0, numbers already marked as
 * used need no key, and the first other number without a key is it. Null
 * once the recommended number has its key (and so was compared with the chain).
 */
export function nextToDerive(used: ReadonlyMap<number, unknown>, keys: readonly KnownKey[], keyType: string): number | null {
  const have = new Set(keys.filter((k) => k.keyType === keyType).map((k) => k.number));
  const n = firstUnused(used);
  return have.has(n) ? null : n;
}
