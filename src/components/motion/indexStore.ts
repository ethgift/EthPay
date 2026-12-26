import { useSyncExternalStore } from 'react';

/**
 * Which page of a carousel is the current one, kept outside the screen that holds it: a swipe redraws only the
 * parts that read it (the carousel's dots, a button that follows the card), not the whole screen.
 */
export type IndexStore = {
  get: () => number;
  /** Stable: can be handed to a carousel as its `onIndexChange`. */
  set: (index: number) => void;
  subscribe: (listener: () => void) => () => void;
};

export function indexStore(start = 0): IndexStore {
  let index = start;
  const listeners = new Set<() => void>();
  return {
    get: () => index,
    set: (next) => {
      if (next === index) return;
      index = next;
      for (const l of [...listeners]) l();
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

/**
 * Something read off the current index. The component redraws only when what `pick` returns changes (compared
 * with Object.is), so pick a number, a flag or an item of a list, not a new object.
 */
export function useIndexed<T>(store: IndexStore, pick: (index: number) => T): T {
  const read = () => pick(store.get());
  return useSyncExternalStore(store.subscribe, read, read);
}
