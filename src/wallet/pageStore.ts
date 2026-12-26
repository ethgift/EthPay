// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { base64 } from '@scure/base';
import { useSyncExternalStore } from 'react';

import { validatePage, type InfoPage } from '@/core/extensions/page';
import { isKeptWebImage, webImageDataUri } from '@/core/extensions/webImage';
import type { KeyValueDriver } from '@/store/settings';

import { appDriver } from './appDriver';
import { integrityLoaded, macHolds, macOf } from './protectedStores';

/**
 * The owner's information pages (AI拡張 情報の画面, core/extensions/page.ts),
 * kept on the phone apart from the extensions that send. A page sends
 * nothing and holds no address, so it is not in the signed list of
 * recipes (protectedStores' extensions.v1); each entry carries an HMAC
 * under the app's integrity key instead (as the send history's call facts
 * do, audit L30): an entry changed outside the app fails it and is not
 * shown. A page's picture is kept under its own key, by the hash of the
 * JPEG the app wrote (webImage.ts), and is shown only if it still has that
 * hash.
 */
export type PageEntry = { id: string; page: InfoPage; createdAt: number };

export const MAX_PAGES = 20;
const LIST_KEY = 'infoPages.v1';
const MAC_LABEL = 'infoPage.v1';
const IMAGE_KEY = (sha256: string) => `infoPageImage.${sha256}`;

const INDEX_KEY = 'infoPageImages.v1';

let driverOf: () => KeyValueDriver = appDriver;
let keyLoaded: () => boolean = integrityLoaded;
let cache: PageEntry[] | null = null;
/**
 * Saved rows that could not be shown at the last read (their check failed: changed outside the app, or written under
 * rules an update has since tightened). They are kept as they are, never erased by the next save (audit A4-WD-4):
 * the owner sees how many there are, and removes them.
 */
let held: unknown[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const facts = (e: PageEntry) => ({ id: e.id, page: e.page, createdAt: e.createdAt });

/** The pictures the app has written, by hash: kept in a list of their own, so none is ever left behind unnamed. */
function index(): string[] {
  try {
    const v: unknown = JSON.parse(driverOf().get(INDEX_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) : [];
  } catch {
    return [];
  }
}
const setIndex = (list: string[]) => driverOf().set(INDEX_KEY, JSON.stringify([...new Set(list)]));

/** The hash of the picture a row names, also for a row that is held. */
function shaOf(row: unknown): string | null {
  const sha = (row as { page?: { image?: { kept?: { sha256?: unknown } } } } | null)?.page?.image?.kept?.sha256;
  return typeof sha === 'string' && /^[0-9a-f]{64}$/.test(sha) ? sha : null;
}

/** The same empty list each time (a hook's snapshot must not change while nothing does). */
const NONE: PageEntry[] = [];

function read(): PageEntry[] {
  if (cache) return cache;
  // Before the integrity key is loaded nothing can be checked: nothing is shown, and nothing is remembered as read
  // (a list read too early must not stay empty, and be saved over, once the key is there).
  if (!keyLoaded()) return NONE;
  const out: PageEntry[] = [];
  held = [];
  let raw: unknown = [];
  try {
    raw = JSON.parse(driverOf().get(LIST_KEY) ?? '[]');
  } catch {
    raw = [];
  }
  for (const x of Array.isArray(raw) ? raw.slice(0, MAX_PAGES) : []) {
    const e = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    const check = validatePage(e.page);
    const entry = check.ok && typeof e.id === 'string' && /^[0-9a-f]{8,32}$/.test(e.id) && typeof e.createdAt === 'number' ? { id: e.id, page: check.page, createdAt: e.createdAt } : null;
    // An entry whose HMAC does not hold (changed outside the app, or saved before the key was there) is not shown.
    if (!entry || out.some((o) => o.id === entry.id) || !macHolds(MAC_LABEL, facts(entry), e.mac)) {
      held.push(x);
      continue;
    }
    out.push(entry);
  }
  cache = out;
  // Pictures saved before the index was kept, or named by rows while the index could not be read, are put in it, so
  // that removing their pages takes them too (review of the fixes, C5-3).
  try {
    const known = index();
    const named = [...out.map((e) => e.page.image?.kept?.sha256), ...held.map(shaOf)].filter((x): x is string => !!x && !known.includes(x));
    if (named.length) setIndex([...known, ...named]);
  } catch {
    // The index is only a help to clean up: the list reads the same without it.
  }
  return out;
}

function write(list: PageEntry[]) {
  const rows = list.map((e) => {
    const mac = macOf(MAC_LABEL, facts(e));
    if (!mac) throw new Error('The integrity key is not loaded.');
    return { ...facts(e), mac };
  });
  driverOf().set(LIST_KEY, JSON.stringify([...rows, ...held]));
  cache = list;
  changed();
}

/** Pictures no row names (shown or held) are taken away: those of the index, and `gone` (rows just removed). */
function sweep(gone: (string | null | undefined)[] = []) {
  const named = new Set([...(cache ?? []).map((e) => e.page.image?.kept?.sha256), ...held.map(shaOf)].filter((x): x is string => !!x));
  const left: string[] = [];
  for (const sha of new Set([...index(), ...gone.filter((x): x is string => !!x)])) {
    if (named.has(sha)) left.push(sha);
    else driverOf().delete(IMAGE_KEY(sha));
  }
  setIndex(left);
}

const needKey = () => {
  if (!keyLoaded()) throw new Error('The integrity key is not loaded.');
  read();
};

export const pageStore = {
  list: (): PageEntry[] => read(),
  /** How many saved rows cannot be shown (their check failed); they stay until removed with dropHeld. */
  dropped: (): number => (read(), held.length),
  find: (id: string): PageEntry | undefined => read().find((e) => e.id === id),
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },

  /**
   * Keeps a page (checked again here: nothing reaches the list unchecked), with the picture the app made for it.
   * A page that names a kept picture must come with those very bytes.
   */
  add(p: { id: string; page: InfoPage; image?: Uint8Array; now: number }): PageEntry {
    needKey();
    const check = validatePage(p.page);
    if (!check.ok) throw new Error('page');
    const kept = check.page.image?.kept;
    if (kept && (!p.image || !isKeptWebImage(p.image, kept.sha256))) throw new Error('image');
    if (!kept && p.image) throw new Error('image');
    const list = read();
    if (list.length + held.length >= MAX_PAGES) throw new Error('full');
    // The picture is named in the index before it is written, and the list after: a save that fails half way leaves
    // nothing that sweep() cannot find (audit A4-WD-5).
    if (kept && p.image) {
      setIndex([...index(), kept.sha256]);
      driverOf().set(IMAGE_KEY(kept.sha256), base64.encode(p.image));
    }
    const entry = { id: p.id, page: check.page, createdAt: p.now };
    write([entry, ...list.filter((e) => e.id !== p.id)]);
    // A picture an earlier save left behind (it failed after writing it) goes now.
    sweep();
    return entry;
  },

  remove(id: string) {
    needKey();
    const gone = read().find((e) => e.id === id)?.page.image?.kept?.sha256;
    write(read().filter((e) => e.id !== id));
    // The picture goes too, unless another page keeps the same one.
    sweep([gone]);
  },

  /** The rows that cannot be shown, removed, with their pictures. */
  dropHeld() {
    needKey();
    const gone = held.map(shaOf);
    held = [];
    write(read());
    sweep(gone);
  },

  /** The kept picture of a page as a data URI, or null: none kept, or what is kept no longer has its hash. */
  imageUri(page: InfoPage): string | null {
    const kept = page.image?.kept;
    if (!kept) return null;
    try {
      const raw = driverOf().get(IMAGE_KEY(kept.sha256));
      if (!raw) return null;
      const bytes = base64.decode(raw);
      return isKeptWebImage(bytes, kept.sha256) ? webImageDataUri(bytes) : null;
    } catch {
      return null;
    }
  },

  /** Everything gone, every picture the app wrote included. */
  clear() {
    for (const sha of new Set([...index(), ...(cache ?? []).map((e) => e.page.image?.kept?.sha256 ?? ''), ...held.map(shaOf)])) if (sha) driverOf().delete(IMAGE_KEY(sha));
    driverOf().delete(INDEX_KEY);
    driverOf().delete(LIST_KEY);
    cache = [];
    held = [];
    changed();
  },

  /** Tests: a driver of their own, and whether the integrity key counts as loaded. */
  useDriverForTests(d: () => KeyValueDriver, loaded: () => boolean = () => true) {
    driverOf = d;
    keyLoaded = loaded;
    cache = null;
    held = [];
  },
};

export function usePages(): PageEntry[] {
  return useSyncExternalStore(pageStore.subscribe, pageStore.list, pageStore.list);
}
