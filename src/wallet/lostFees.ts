import { Platform } from 'react-native';
import type { Address } from 'viem';

import { clockNowOrWall } from '@/core/guard/clock';
import { lostInWindow, parseLost, UNREADABLE_WEI, unreadable, withLost } from '@/core/sponsored/lostFees';
import { secureStorage } from '@/core/vault/secureStorage';
import { memoryStorage } from '@/core/vault/storage';

/**
 * The register's record of fees lost on 「手数料はお店」 sends (D159, audit A3B-L7; the arithmetic is
 * core/sponsored/lostFees.ts), one per chain and paying account. Kept in the Keychain / Keystore for this device
 * only, as the PIN's wrong tries are: closing the app or setting the phone's clock does not clear it, and on iOS it
 * outlives the app (it is not erased at a new install: it holds no secret, and only ever makes the register ask).
 */
const secrets = Platform.OS === 'web' ? memoryStorage() : secureStorage;

// SecureStore keys take letters, digits, ".", "-" and "_".
const name = (chainId: number, shop: Address) => `sponsoredLost.v1.${chainId}.${shop.toLowerCase()}`;

/** One reading or change at a time: a fee recorded is never lost to a reading in between. */
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(f: () => Promise<T>): Promise<T> {
  const p = line.then(f, f);
  line = p.catch(() => {});
  return p;
}

/**
 * The fees lost in the last 24 hours, in wei; null when the record could not be read (the register then asks). A
 * record that is not one is written over with UNREADABLE_WEI from now, so that it asks for a day and then clears.
 */
export function lostToday(chainId: number, shop: Address): Promise<bigint | null> {
  return inLine(async () => {
    let raw: string | null;
    try {
      raw = await secrets.get(name(chainId, shop));
    } catch {
      return null;
    }
    const now = clockNowOrWall();
    const list = parseLost(raw);
    if (list) return lostInWindow(list, now);
    await secrets.set(name(chainId, shop), JSON.stringify(unreadable(now))).catch(() => {});
    return UNREADABLE_WEI;
  });
}

/** Counts `wei` paid for transaction `tx`, which brought no money. A failure to write is not the sale's to carry. */
export function recordLost(chainId: number, shop: Address, tx: string, wei: bigint): Promise<void> {
  return inLine(async () => {
    const key = name(chainId, shop);
    const now = clockNowOrWall();
    // Never written over with this one fee alone: a record that could not be read counts as more than any cap.
    const raw = await secrets.get(key).then(
      (r) => ({ r }),
      () => null,
    );
    const list = (raw ? parseLost(raw.r) : null) ?? unreadable(now);
    await secrets.set(key, JSON.stringify(withLost(list, { tx, wei }, now)));
  }).catch(() => {});
}
