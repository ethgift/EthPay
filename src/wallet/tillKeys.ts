import { Platform } from 'react-native';
import type { Address, Hex } from 'viem';

import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { tillAddress } from '@/core/shop/contract/ticket';
import { secureStorage } from '@/core/vault/secureStorage';
import { memoryStorage } from '@/core/vault/storage';

/**
 * 署名だけの鍵 (docs/SHOP_CONTRACT.md 会計の票): the key a phone signs a
 * shop's tickets with. One per shop on this phone, made here from the OS
 * random source. It never holds money and is not derived from the wallet's
 * secret words: losing it loses nothing, and whoever takes it can only
 * make tickets that pay the shop.
 *
 * It is kept in the Keychain / Keystore, for this device only, and without
 * Face ID: the register signs a ticket for every order, with staff at the
 * counter. It is not in any backup; a phone that is set up again is let in
 * again as a new till.
 *
 * The key is read for one signature and not kept in memory between orders.
 */
const secrets = Platform.OS === 'web' ? memoryStorage() : secureStorage;

// SecureStore keys take letters, digits, ".", "-" and "_".
const name = (id: string) => `shopTill.${id}`;
/** The key a phone shows before it has been let in to a shop. */
export const PENDING_TILL = 'pending';
/** The key made for a shop its owner is about to put on the chain, or to add to this phone, until the shop is saved. */
export const OPENING_TILL = 'opening';

const KEY = /^0x[0-9a-f]{64}$/;

/**
 * The shops this phone has made a till key for, kept in the Keychain beside the keys: it cannot list its items, and
 * a new install erases them all (audit A2-L50). The waiting names are always erased and are not listed.
 */
const INDEX = 'shopTills.v1';
let indexing: Promise<void> = Promise.resolve();

function listed(raw: string | null): string[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(x)) : [];
  } catch {
    return [];
  }
}

/** Changes the list, one change at a time. A list that cannot be written loses nothing but the later erasing. */
function relist(change: (ids: string[]) => string[]): Promise<void> {
  indexing = indexing
    .then(async () => {
      const ids = listed(await secrets.get(INDEX));
      const next = change(ids);
      if (next.length !== ids.length) await secrets.set(INDEX, JSON.stringify(next));
    })
    .catch(() => {});
  return indexing;
}

/** Puts a shop on the list before its key is written. */
function list(id: string): Promise<void> {
  if (id === PENDING_TILL || id === OPENING_TILL) return Promise.resolve();
  return relist((ids) => (ids.includes(id) ? ids : [...ids, id]));
}

/** Erases every till key of this phone and the list: for the first start of an install (on iOS they outlive the app, audit A2-L50). */
export async function forgetTillKeys(): Promise<void> {
  const ids = listed(await secrets.get(INDEX).catch(() => null));
  for (const id of [PENDING_TILL, OPENING_TILL, ...ids]) await secrets.delete(name(id)).catch(() => {});
  await secrets.delete(INDEX).catch(() => {});
}

async function read(id: string): Promise<Hex | null> {
  const raw = await secrets.get(name(id));
  return raw && KEY.test(raw) ? (raw as Hex) : null;
}

const making = new Map<string, Promise<Address>>();

/**
 * The till key for a shop on this phone, made the first time it is asked
 * for. Returns its address only. Two askers at once get the same key: a
 * second one made meanwhile would overwrite the first, whose address may
 * already be on its way into a contract.
 */
export function ensureTillKey(id: string): Promise<Address> {
  let job = making.get(id);
  if (!job) {
    job = (async () => {
      const have = await read(id);
      if (have) return tillAddress(have);
      const key = `0x${bytesToHex(randomBytes(32))}` as Hex;
      await list(id);
      await secrets.set(name(id), key);
      return tillAddress(key);
    })().finally(() => making.delete(id));
    making.set(id, job);
  }
  return job;
}

/**
 * A new key under a waiting name, in the place of the one there was (audit L23): a staff phone shows a new
 * address each time it asks to join, so that a QR someone photographed earlier is no use to them.
 */
export function replaceTillKey(id: string): Promise<Address> {
  const before = making.get(id) ?? Promise.resolve(null);
  const job = before
    .catch(() => null)
    .then(async () => {
      const key = `0x${bytesToHex(randomBytes(32))}` as Hex;
      await list(id);
      await secrets.set(name(id), key);
      return tillAddress(key);
    });
  making.set(id, job);
  void job.finally(() => {
    if (making.get(id) === job) making.delete(id);
  }).catch(() => {});
  return job;
}

/** The address this phone signs a shop's tickets as, or null when it has no key for it. */
export async function tillAddressOf(id: string): Promise<Address | null> {
  const key = await read(id);
  return key ? tillAddress(key) : null;
}

/** Runs `fn` with a shop's till key, for one signature. Throws when this phone has none. */
export async function withTillKey<T>(id: string, fn: (key: Hex) => Promise<T>): Promise<T> {
  const key = await read(id);
  if (!key) throw new Error('No till key on this phone.');
  return fn(key);
}

/** Moves a key kept under a waiting name (`PENDING_TILL`, `OPENING_TILL`) to the shop it now belongs to. */
export async function adoptTillKey(from: string, id: string): Promise<Address> {
  const key = await read(from);
  if (!key) throw new Error('No till key on this phone.');
  await list(id);
  await secrets.set(name(id), key);
  await secrets.delete(name(from));
  return tillAddress(key);
}

export async function deleteTillKey(id: string): Promise<void> {
  await secrets.delete(name(id));
  // Off the list too: it is there only so that a new install can erase the key, and the key is gone (audit A2-L50).
  await relist((ids) => ids.filter((x) => x !== id));
}
