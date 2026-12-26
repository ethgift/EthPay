import { getAddress, type Address } from 'viem';

/**
 * The line between EthPay and the chain for hash-based keys.
 *
 * The standard leanSPHINCS wallet contract, EIP-8141 and EIP-8298 were
 * unpublished or drafts when this was written (2026-12-04), and EthPay does
 * not write a wallet contract of its own. So everything that touches the
 * chain is behind these two calls, and only a stand-in implements them for
 * now (memoryKeyRegistry below). The real one is added when the standard
 * wallet exists; nothing above this line should have to change then.
 *
 * Nothing in the app calls this yet: only tests do. The work was paused on
 * 2026-12-04 until the standard is settled, and the development screen for
 * picking and registering a key, with the stand-in registry it saved on
 * the phone, is set aside on the branch claude/pq-key-screen.
 */

/** A hash-based public key as an address's wallet names it. */
export type RegisteredKey = { keyType: string; publicKey: string };

export interface KeyRegistry {
  /** A name to show to people, e.g. 「開発用の仮の登録先」. */
  readonly label: string;
  /** True for anything that is not a real chain. */
  readonly standIn: boolean;
  /**
   * The hash-based key registered at this address now, or null while the
   * address still runs on the key it was born with.
   */
  readRegisteredKey(address: Address): Promise<RegisteredKey | null>;
  /**
   * Makes `key` the address's authority. Resolves once the registry has
   * taken it; rejects if it could not. The caller reads it back afterwards
   * (core/pq/register) and does not rely on this resolving alone.
   */
  registerKey(address: Address, key: RegisteredKey): Promise<void>;
}

export const sameKey = (a: RegisteredKey | null, b: RegisteredKey | null): boolean =>
  a === b || (!!a && !!b && a.keyType === b.keyType && a.publicKey.toLowerCase() === b.publicKey.toLowerCase());

export type MemoryKeyRegistry = KeyRegistry & {
  /** Puts a key at an address as if some wallet had registered it (null takes it away). */
  plant(address: Address, key: RegisteredKey | null): void;
  entries(): { address: Address; key: RegisteredKey }[];
};

/** A registry that lives in memory. `onChange` lets a caller keep a copy, for example to save it. */
export function memoryKeyRegistry(
  initial: { address: string; key: RegisteredKey }[] = [],
  onChange?: (entries: { address: Address; key: RegisteredKey }[]) => void,
): MemoryKeyRegistry {
  const map = new Map<Address, RegisteredKey>();
  for (const e of initial) map.set(getAddress(e.address), { ...e.key });
  const entries = () => [...map].map(([address, key]) => ({ address, key: { ...key } }));
  const set = (address: Address, key: RegisteredKey | null) => {
    if (key) map.set(getAddress(address), { keyType: key.keyType, publicKey: key.publicKey.toLowerCase() });
    else map.delete(getAddress(address));
    onChange?.(entries());
  };
  return {
    label: 'memory',
    standIn: true,
    async readRegisteredKey(address) {
      const k = map.get(getAddress(address));
      return k ? { ...k } : null;
    },
    async registerKey(address, key) {
      set(address, key);
    },
    plant: set,
    entries,
  };
}
