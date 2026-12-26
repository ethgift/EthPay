import { useEffect, useSyncExternalStore } from 'react';

import { getNetwork, type NetworkId } from '@/core/chain/networks';
import { pngAverageColour } from '@/core/image/png';
import { describeTokenIcon, isTokenIconUri, MAX_TOKEN_ICON_BYTES, tokenIconBytes, tokenIconUrl } from '@/core/tokens/icon';

import type { KeyValueDriver } from '@/store/settings';

import { downloadImage } from './downloadImage';

/**
 * The picture of a token the owner added, looked for by itself on the
 * public list (core/tokens/icon.ts) and kept on the device per token, so
 * the list is asked once and showing the wallet contacts nobody. A token
 * the list does not know is remembered as such and asked about again only
 * after a week (it may have been listed since).
 *
 * With the picture its average colour is kept: a token in black takes
 * its hairline and its small marks on the dark background from it
 * (theme/tokenColors). It is worked out once, when the picture arrives;
 * for a picture kept before this was done, the first time it is asked
 * for.
 *
 * Only for tokens the owner added: the listed currencies have their own
 * marks, and their id is never looked up here. Nor is a token on the
 * bundled list of major tokens: the app carries its picture
 * (tokenPicture.useAddedPicture, audit A4-I92).
 */
type Kept = {
  icon: string | null;
  at: number;
  /** The picture's average colour, '#RRGGBB'. Null: it could not be read. Missing: not worked out yet. */
  tint?: string | null;
};

const INDEX = 'tokenIcon.v1.index';
const key = (id: string) => `tokenIcon.v1:${id}`;
const RETRY = 7 * 86_400_000;
const MAX_KEPT = 80;

const cache = new Map<string, Kept | null>();
const listeners = new Set<() => void>();
const inFlight = new Map<string, Promise<void>>();

/**
 * Where the pictures are kept. The app hands this over once at start
 * (app/_layout.tsx); until then, and in tests, there are no pictures and
 * none is looked for. So the parts that show a token (its mark, its
 * watermark, any button of its colour) can use this without bringing the
 * app's database along.
 */
let storage: (() => KeyValueDriver) | null = null;
export function provideTokenIconStorage(driver: () => KeyValueDriver) {
  storage = driver;
  cache.clear();
  listeners.forEach((l) => l());
}

function parse(raw: string | null): Kept | null {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Kept>) : null;
    if (!v || typeof v !== 'object') return null;
    const icon = isTokenIconUri(v.icon) ? v.icon : null;
    const tint = typeof v.tint === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v.tint) ? v.tint : v.tint === null ? null : undefined;
    return { icon, at: typeof v.at === 'number' ? v.at : 0, ...(icon && tint !== undefined ? { tint } : {}) };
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
    // Oldest out first, so pictures of tokens looked at and never added cannot pile up.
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

/**
 * Looks for the token's picture unless that was done already (found: never
 * again; not found: after a week). Never throws.
 */
export function refreshTokenIcon(token: Shown, now: number = Date.now()): Promise<void> {
  if (!storage || !isAdded(token)) return Promise.resolve();
  const known = read(token.id);
  if (known && (known.icon || now - known.at < RETRY)) return Promise.resolve();
  const url = tokenIconUrl(getNetwork(token.network).chain.id, token.address);
  if (!url) return Promise.resolve();
  const running = inFlight.get(token.id);
  if (running) return running;
  const job = (async () => {
    // Marked as asked before anything is fetched: an answer that brings the app down is not asked for again at every
    // start, only after a week (audit R2-L6).
    keep(token.id, { icon: null, at: now });
    const bytes = await downloadImage(url, { maxBytes: MAX_TOKEN_ICON_BYTES });
    const icon = bytes ? describeTokenIcon(bytes) : null;
    if (icon && bytes) keep(token.id, { icon, at: now, tint: pngAverageColour(bytes) });
  })()
    .catch(() => {})
    .finally(() => inFlight.delete(token.id));
  inFlight.set(token.id, job);
  return job;
}

/**
 * The kept picture of an added token (a data URI), or null: for a listed
 * currency, a token the list does not know, or before the answer is in.
 * Showing a token looks for its picture if that has not been done.
 */
export function useTokenIcon(token: Shown | null | undefined): string | null {
  const added = !!token && isAdded(token);
  const id = added ? token.id : null;
  const network = token?.network;
  const address = token?.address;
  const symbol = token?.symbol;
  useEffect(() => {
    if (id && symbol) void refreshTokenIcon({ id, symbol, network, address });
  }, [id, symbol, network, address]);
  return useSyncExternalStore(
    subscribe,
    () => (id ? (read(id)?.icon ?? null) : null),
    () => null,
  );
}

/**
 * The average colour of the kept picture of an added token ('#RRGGBB'),
 * or null: no picture is kept, or it could not be read. Looks nothing up
 * on the network. Not a hook: the colour is kept together with the
 * picture, so whatever shows the picture has it by then.
 */
export function tokenIconColour(id: string): string | null {
  const kept = read(id);
  if (!kept?.icon) return null;
  if (kept.tint !== undefined) return kept.tint;
  // A picture kept before its colour was: worked out now, once, and kept beside it.
  const bytes = tokenIconBytes(kept.icon);
  const tint = bytes ? pngAverageColour(bytes) : null;
  const next = { ...kept, tint };
  cache.set(id, next);
  try {
    storage?.().set(key(id), JSON.stringify(next));
  } catch {
    // Not kept: it is worked out again the next time the app starts.
  }
  return tint;
}
