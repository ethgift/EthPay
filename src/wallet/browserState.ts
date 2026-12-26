import {
  parseBrowser,
  type BrowserData,
} from '@/core/browser/bookmarks';
import { parseSites, type ConnectedSite } from '@/core/provider/sites';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';

export {
  addRecent,
  DEFAULT_FAVORITES,
  findFavorite,
  moveFavorite,
  pageKey,
  removeFavorite,
  saveFavorite,
  toUrl,
  type BrowserData,
  type SiteLink,
} from '@/core/browser/bookmarks';

let browser: JsonStore<BrowserData> | null = null;
export function getBrowserStore(): JsonStore<BrowserData> {
  if (!browser) {
    const driver = appDriver();
    const raw = driver.get('browser.v1');
    const store = createJsonStore(driver, 'browser.v1', parseBrowser);
    // A list kept before D118 holds the pages seen, sign-in tokens after "?" or "#" among them: what was read (front
    // pages only) is written back at once, not at the next page load (audit A2-L28). On a phone with no room it is not:
    // the browser opens all the same, and the next save or start writes it.
    if (raw !== null && JSON.stringify(store.get()) !== raw) {
      try {
        store.update((d) => d);
      } catch {
        // Kept as it was.
      }
    }
    browser = store;
  }
  return browser;
}

let sites: JsonStore<ConnectedSite[]> | null = null;
/** Sites allowed to see an address (7-5), managed from the browser home. */
export function getSitesStore(): JsonStore<ConnectedSite[]> {
  if (!sites) sites = createJsonStore(appDriver(), 'sites.v1', parseSites);
  return sites;
}
