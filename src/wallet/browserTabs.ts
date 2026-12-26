import { useSyncExternalStore } from 'react';

import { closeTab, EMPTY_TABS, openChild, openRoot, selectTab, updateTab, type BrowserTabs } from '@/core/browser/tabs';

/**
 * The browser's open tabs (core/browser/tabs). Kept in memory only: they
 * are there while the app runs, also after the page screen is closed, so
 * a page opened from the browser's home joins the ones already open. They
 * are not written to the device: closing the app closes them.
 */
let state: BrowserTabs = EMPTY_TABS;
const listeners = new Set<() => void>();

function set(next: BrowserTabs) {
  if (next === state) return;
  state = next;
  listeners.forEach((l) => l());
}

export const browserTabs = {
  get: (): BrowserTabs => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** A page opened from the home or from elsewhere in the app. Returns the new tab's id. */
  openRoot(url: string, where: 'last' | 'first' = 'last'): string {
    set(openRoot(state, url, where));
    return state.current as string;
  },
  /** A page a link in `from` opened in a new tab. Null when it could not get a tab of its own. */
  openChild(from: string, url: string): string | null {
    const next = openChild(state, from, url);
    if (!next) return null;
    set(next);
    return state.current;
  },
  select: (id: string) => set(selectTab(state, id)),
  update: (id: string, change: { url?: string; title?: string; pending?: string | null }) => set(updateTab(state, id, change)),
  close: (id: string) => set(closeTab(state, id)),
  /** Close every tab (the wallet was removed from this device; tests). */
  clear: () => set({ ...EMPTY_TABS, next: state.next }),
};

/**
 * The page screen's params for opening `url` in a new tab, with a mark of this one opening. A screen made again with the
 * same params (Android makes the app's screens again when the language is changed, the tabs staying in memory) takes
 * the mark as already used and opens no second tab (the 2026-12-14 emulator check, ⑥).
 */
export function webParams(url: string): { url: string; open: string } {
  return { url, open: `${Date.now().toString(36)}.${++marks}` };
}
let marks = 0;
const usedMarks = new Set<string>();

/** Whether the page screen is to open its address in a new tab: not again for a mark it has used. No mark: it is. */
export function firstOpening(mark: string | undefined): boolean {
  if (!mark) return true;
  if (usedMarks.has(mark)) return false;
  usedMarks.add(mark);
  return true;
}

export function useBrowserTabs(): BrowserTabs {
  return useSyncExternalStore(browserTabs.subscribe, browserTabs.get, browserTabs.get);
}
