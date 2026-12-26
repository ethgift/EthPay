import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import type { NetworkId } from '@/core/chain/networks';
import { checkRpcHost } from '@/core/chain/rpcHosts';
import { maskRpcUrl } from '@/core/chain/rpcUrl';
import { secureStorage } from '@/core/vault/secureStorage';
import { memoryStorage } from '@/core/vault/storage';
import { msg, t } from '@/i18n';

import { consume } from './authGate';
import { resetClient } from './chainState';
import { clearRpcDisagreement, noteDroppedRpc } from './rpcTrust';

/**
 * The owner's RPC URLs (they contain API keys): kept in the Keychain /
 * Keystore, loaded into memory at start, put first in each network's
 * fallback list. Never shown in full or logged.
 */
const secrets = Platform.OS === 'web' ? memoryStorage() : secureStorage;
/**
 * The networks that can have an endpoint of the owner's own: every one the paste screen (7-6) takes one for. Sepolia
 * too (development builds): one saved for it was not read back at the next start, and stayed in the Keychain, where
 * a new install's first start did not erase it either (found 2026-12-17). An added network has none: its endpoint is
 * the one given when it was added (`custom` below), and its id (`custom:<chainId>`) is no name the Keychain takes.
 */
const NETWORKS: NetworkId[] = ['ethereum', 'polygon', 'base', 'sepolia'];
const keyName = (n: NetworkId) => `rpc.${n}`;

/** Said on 接続先 and 7-6 for a network that takes none (an added one; a development build's local chain). */
export const OWN_RPC_NOT_HERE = msg('このネットワークでは、自分の接続先は登録できません。追加したネットワークの接続先を変える時は、ネットワークを消して、追加し直してください。');

/** Whether this network can have an endpoint of the owner's own, set on 7-6 (see NETWORKS). */
export function ownRpcAllowed(n: NetworkId): boolean {
  return NETWORKS.includes(n);
}

let urls: Partial<Record<NetworkId, string>> = {};
/**
 * The networks whose own endpoint the phone could not read at this start: an error, not "none" (audit A4, C305). The
 * public ones answer meanwhile; read again a few times (RETRY_MS), and 接続先 says so.
 */
let ownUnread: ReadonlySet<NetworkId> = new Set();
const RETRY_MS = [300, 1000, 2500];

/**
 * Added networks' endpoints (D134, auth-gates-rpc.md §7): one Keychain item each, `rpc.custom.<chainId>`, beside the
 * owner's own endpoints and out of the database, with the list of their chain ids (`rpc.custom.ids`), so that the
 * first start of a new install can erase every one. Not in memory until loadRpcKeys(): no added network gets a client
 * before (networkState).
 */
const CUSTOM_IDS = 'rpc.custom.ids';
const customName = (chainId: number) => `rpc.custom.${chainId}`;
let custom: Record<number, string> = {};
let customLoaded = false;
/**
 * Added networks whose endpoint could not be read at this start (the Keychain answered with an error, not with
 * nothing): not loaded, and not listed as gone either, since following that would remove a real endpoint. Read again
 * at the next start. `all`: the list of ids itself could not be read.
 */
let unread: { all: boolean; ids: ReadonlySet<number> } = { all: false, ids: new Set() };

/** The ids kept; throws when the Keychain answers with an error (unreadable content counts as none). */
async function readCustomIds(): Promise<number[]> {
  const raw = await secrets.get(CUSTOM_IDS);
  try {
    const v: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is number => Number.isSafeInteger(x) && x > 0) : [];
  } catch {
    return [];
  }
}

const customIds = () => readCustomIds().catch((): number[] => []);
/** How many times the endpoints have been erased: what was read before an erasure is not taken into memory after it. */
let erasures = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** One network's own endpoint as kept; null for none. Throws when the phone could not read it. */
async function readOwn(n: NetworkId): Promise<string | null> {
  const v = await secrets.get(keyName(n));
  if (!v) return null;
  // A local address, an IP, a user name, an odd port, look-alike letters: not loaded, and gone (audit H3, R2-L2).
  // A well-formed host EthPay does not know stays, said in yellow on the send screens.
  if (checkRpcHost(v).ok) return v;
  await secrets.delete(keyName(n)).catch(() => {});
  noteDroppedRpc();
  return null;
}

async function readOwnAgain(at: number): Promise<void> {
  for (const ms of RETRY_MS) {
    await new Promise((done) => setTimeout(done, ms));
    for (const n of ownUnread) {
      const v = await readOwn(n).catch(() => undefined);
      // Erased, or set anew on 7-6, while it was being read.
      if (at !== erasures) return;
      if (v === undefined || !ownUnread.has(n)) continue;
      ownUnread = new Set([...ownUnread].filter((x) => x !== n));
      if (v) {
        urls = { ...urls, [n]: v };
        resetClient(n);
      }
      notify();
    }
    if (!ownUnread.size) return;
  }
}

export async function loadRpcKeys(): Promise<void> {
  const at = erasures;
  const next: Partial<Record<NetworkId, string>> = {};
  const nextOwnUnread = new Set<NetworkId>();
  for (const n of NETWORKS) {
    try {
      const v = await readOwn(n);
      if (v) next[n] = v;
    } catch {
      nextOwnUnread.add(n);
    }
  }
  const nextCustom: Record<number, string> = {};
  const nextUnread = { all: false, ids: new Set<number>() };
  let ids: number[] = [];
  try {
    ids = await readCustomIds();
  } catch {
    nextUnread.all = true;
  }
  for (const id of ids) {
    let v: string | null;
    try {
      v = await secrets.get(customName(id));
    } catch {
      nextUnread.ids.add(id);
      continue;
    }
    if (!v) continue;
    if (!checkRpcHost(v).ok) {
      await secrets.delete(customName(id)).catch(() => {});
      noteDroppedRpc();
      continue;
    }
    nextCustom[id] = v;
  }
  // Erased while they were being read (the start of a fresh install): they stay erased (audit A2-L50).
  if (at !== erasures) return;
  urls = next;
  ownUnread = nextOwnUnread;
  custom = nextCustom;
  unread = nextUnread;
  customLoaded = true;
  NETWORKS.forEach(resetClient);
  Object.keys(nextCustom).forEach((id) => resetClient(`custom:${id}` as NetworkId));
  notify();
  // Not waited for: the start goes on.
  if (ownUnread.size) void readOwnAgain(at);
}

/**
 * Removes the owner's endpoints from the Keychain and from memory, for the first start of an install: on iOS they
 * outlive the app, API keys and all, and would be put first again for the new wallet (audit A2-L50).
 */
export async function forgetRpcKeys(): Promise<void> {
  erasures += 1;
  for (const n of NETWORKS) await secrets.delete(keyName(n)).catch(() => {});
  // The added networks' too (D134): the new install's database has none of those networks.
  for (const id of await customIds()) await secrets.delete(customName(id)).catch(() => {});
  await secrets.delete(CUSTOM_IDS).catch(() => {});
  urls = {};
  ownUnread = new Set();
  custom = {};
  unread = { all: false, ids: new Set() };
  NETWORKS.forEach(resetClient);
  notify();
}

/** An added network's endpoint, once loadRpcKeys() has run (undefined before, and when it has none). */
export function customRpcFor(chainId: number): string | undefined {
  return custom[chainId];
}

/** The chain ids of the added networks whose endpoints are loaded (loadRpcKeys, putCustomRpc). */
export function customRpcIds(): number[] {
  return Object.keys(custom).map(Number);
}

/** Whether this added network's endpoint could not be read at this start (see `unread`). */
export function customRpcUnread(chainId: number): boolean {
  return unread.all || unread.ids.has(chainId);
}

/** Whether loadRpcKeys() has run: the added networks' endpoints are known. */
export function customRpcsLoaded(): boolean {
  return customLoaded;
}

/**
 * Keeps an added network's endpoint in the Keychain (networkState.addCustomNetwork, which asks for the PIN). Written
 * before the network goes into the list, so a list entry never points at an endpoint that is not kept. Its id goes
 * into the index first, so that forgetRpcKeys() finds every entry that holds an API key (an id without an entry is
 * passed over); an index that cannot be read is not written over.
 */
export async function putCustomRpc(chainId: number, url: string): Promise<void> {
  const ids = await readCustomIds();
  if (!ids.includes(chainId)) await secrets.set(CUSTOM_IDS, JSON.stringify([...ids, chainId]));
  await secrets.set(customName(chainId), url);
  custom = { ...custom, [chainId]: url };
  resetClient(`custom:${chainId}`);
  notify();
}

/** Forgets an added network's endpoint: at once in memory, then in the Keychain (after it has left the list). */
export function dropCustomRpc(chainId: number): void {
  const { [chainId]: _gone, ...rest } = custom;
  void _gone;
  custom = rest;
  resetClient(`custom:${chainId}`);
  notify();
  // The entry first; its id leaves the index only once the entry is gone, so that forgetRpcKeys() still finds an
  // entry whose removal failed.
  void (async () => {
    try {
      await secrets.delete(customName(chainId));
      const ids = await readCustomIds();
      if (ids.includes(chainId)) await secrets.set(CUSTOM_IDS, JSON.stringify(ids.filter((x) => x !== chainId)));
    } catch {
      // Left in the index: removed with the rest at a new install's first start, or by the next removal.
    }
  })();
}

/** Tells `l` whenever the endpoints change (loaded, set, erased). */
export function onRpcKeys(l: () => void): () => void {
  return subscribe(l);
}

export function rpcUrlFor(n: NetworkId): string | undefined {
  return urls[n];
}

/**
 * Sets or removes the owner's endpoint. Needs authorize(…, 'rpc.set' / 'rpc.remove') (audit H3, D77): an endpoint
 * answers for balances, receipts and fees. Only for a network of ownRpcAllowed(); any network's can be removed.
 */
export async function setRpcUrl(n: NetworkId, url: string | null): Promise<void> {
  // Never one that would not be read back at the next start (the screens do not offer it either).
  if (url && !ownRpcAllowed(n)) throw new Error('This network takes no endpoint of its own.');
  consume(url ? 'rpc.set' : 'rpc.remove');
  if (url) await secrets.set(keyName(n), url);
  else await secrets.delete(keyName(n));
  urls = { ...urls, [n]: url ?? undefined };
  ownUnread = new Set([...ownUnread].filter((x) => x !== n));
  resetClient(n);
  // Another endpoint: what the last one said no longer counts against it (audit H3).
  clearRpcDisagreement(n);
  notify();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useRpcUrl(n: NetworkId): string | undefined {
  return useSyncExternalStore(subscribe, () => urls[n], () => urls[n]);
}

/** Whether this network's own endpoint, if there is one, could not be read at this start (see `ownUnread`). */
export function useRpcUnread(n: NetworkId): boolean {
  return useSyncExternalStore(subscribe, () => ownUnread.has(n), () => ownUnread.has(n));
}

/** "標準" or the masked own endpoint, for the settings row. */
export function useRpcKeyLabel(): string {
  const n = useSyncExternalStore(subscribe, () => urls, () => urls);
  const count = Object.values(n).filter(Boolean).length;
  return count ? t('自分の接続先') : t('標準');
}

export { maskRpcUrl };
