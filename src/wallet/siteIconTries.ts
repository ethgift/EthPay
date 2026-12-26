import { useSyncExternalStore } from 'react';

/**
 * When the browser's home comes into view, the bookmarks shown there look
 * for their icons again (components/browser/SiteIcon). Only a bookmark
 * never looked for, or whose look reached no site (the phone offline), then
 * asks its site, a minute after its last try at least (wallet/siteMetaState).
 */
let tries = 0;
const listeners = new Set<() => void>();

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Asks the bookmarks shown now to look for their icons again. */
export function retrySiteIcons() {
  tries++;
  listeners.forEach((l) => l());
}

/** Changes each time retrySiteIcons is called. */
export function useSiteIconTries(): number {
  return useSyncExternalStore(
    subscribe,
    () => tries,
    () => 0,
  );
}
