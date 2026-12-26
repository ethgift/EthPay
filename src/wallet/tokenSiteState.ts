import { useEffect, useSyncExternalStore } from 'react';

import { getNetwork, type NetworkId } from '@/core/chain/networks';
import { cleanTokenUrl } from '@/core/tokens/registry';
import { MAX_TOKEN_INFO_BYTES, parseTokenSite, tokenInfoUrl } from '@/core/tokens/site';

import type { KeyValueDriver } from '@/store/settings';

import { downloadImage } from './downloadImage';

/**
 * The web address the public list gives for a token the owner added
 * (core/tokens/site.ts), looked for when the token's address and note are
 * about to be edited (7-8 ③, 7-9 編集) and kept on the device per token,
 * so the list is asked once. A token the list does not know, or knows
 * without a site, is remembered as such and asked about again only after
 * a week.
 *
 * It is only offered in the field. It becomes the token's address when
 * the owner keeps it there and saves.
 *
 * Only for tokens the owner added, as with their pictures
 * (tokenIconState): the same server, the same question (which token).
 */
type Kept = { site: string | null; at: number };

const INDEX = 'tokenSite.v1.index';
const key = (id: string) => `tokenSite.v1:${id}`;
const RETRY = 7 * 86_400_000;
const MAX_KEPT = 80;

const cache = new Map<string, Kept | null>();
const listeners = new Set<() => void>();
const inFlight = new Map<string, Promise<void>>();

/** Where the answers are kept: handed over once at start (app/_layout.tsx). Until then, and in tests, nothing is looked for. */
let storage: (() => KeyValueDriver) | null = null;
export function provideTokenSiteStorage(driver: () => KeyValueDriver) {
  storage = driver;
  cache.clear();
  listeners.forEach((l) => l());
}

function parse(raw: string | null): Kept | null {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Kept>) : null;
    if (!v || typeof v !== 'object') return null;
    return { site: cleanTokenUrl(v.site) ?? null, at: typeof v.at === 'number' ? v.at : 0 };
  } catch {
    return null;
  }
}

function index(d: KeyValueDriver): string[] {
  try {
    const v: unknown = JSON.parse(d.get(INDEX) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function read(id: string): Kept | null {
  if (!storage) return null;
  if (!cache.has(id)) cache.set(id, parse(storage().get(key(id))));
  return cache.get(id) ?? null;
}

function keep(id: string, kept: Kept) {
  if (!storage) return;
  const d = storage();
  d.set(key(id), JSON.stringify(kept));
  cache.set(id, kept);
  const list = index(d);
  if (!list.includes(id)) {
    // Oldest out first, so answers for tokens looked at and never added cannot pile up.
    const next = [...list, id];
    for (const old of next.splice(0, Math.max(0, next.length - MAX_KEPT))) {
      d.delete(key(old));
      cache.delete(old);
    }
    d.set(INDEX, JSON.stringify(next));
  }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

type Shown = { id: string; symbol: string; network?: NetworkId; address?: string | null };

/** An added token: it has a contract, and its id is not a listed currency's (`ethereum:JPYC`). */
function isAdded(t: Shown): t is Shown & { network: NetworkId; address: string } {
  return !!t.address && !!t.network && !t.id.endsWith(`:${t.symbol}`);
}

/** Looks the token's site up unless that was done already (found: never again; not found: after a week). Never throws. */
export function refreshTokenSite(token: Shown, now: number = Date.now()): Promise<void> {
  if (!storage || !isAdded(token)) return Promise.resolve();
  const known = read(token.id);
  if (known && (known.site || now - known.at < RETRY)) return Promise.resolve();
  const url = tokenInfoUrl(getNetwork(token.network).chain.id, token.address);
  if (!url) return Promise.resolve();
  const running = inFlight.get(token.id);
  if (running) return running;
  const job = (async () => {
    // As with its picture (tokenIconState): marked as asked before anything is fetched, so an answer that brings the
    // app down is not asked for again each time the screen opens; read with a hard limit, no redirect followed, no
    // cookies (audit A4-I126).
    keep(token.id, { site: null, at: now });
    const bytes = await downloadImage(url, { maxBytes: MAX_TOKEN_INFO_BYTES });
    const site = bytes ? parseTokenSite(new TextDecoder().decode(bytes)) : null;
    if (site) keep(token.id, { site, at: now });
  })()
    .catch(() => {})
    .finally(() => inFlight.delete(token.id));
  inFlight.set(token.id, job);
  return job;
}

/** The site the public list gave for a token, as kept on the device: null when none was found or none was looked for. */
export function foundTokenSite(id: string): string | null {
  return read(id)?.site ?? null;
}

/**
 * The site the public list gives for an added token, or null: for a
 * listed currency, a token the list does not know, or before the answer
 * is in. Asking for it looks it up if that has not been done.
 */
export function useTokenSite(token: Shown | null | undefined): string | null {
  const added = !!token && isAdded(token);
  const id = added ? token.id : null;
  const network = token?.network;
  const address = token?.address;
  const symbol = token?.symbol;
  useEffect(() => {
    if (id && symbol) void refreshTokenSite({ id, symbol, network, address });
  }, [id, symbol, network, address]);
  return useSyncExternalStore(
    subscribe,
    () => (id ? (read(id)?.site ?? null) : null),
    () => null,
  );
}
