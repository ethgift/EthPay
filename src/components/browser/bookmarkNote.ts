import { DEFAULT_FAVORITES, defaultNote, isLast, type SiteLink } from '@/core/browser/bookmarks';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { siteWarnings } from '@/core/provider/phishing';
import { hostOf } from '@/core/provider/sites';
import { t as tl } from '@/i18n';

/** A page's registrable domain (with a port other than the default one); its host if it cannot be read. */
export function domainOf(url: string): string {
  const p = parseWebUrl(url);
  return p.ok ? `${p.url.registrable}${p.url.port ? `:${p.url.port}` : ''}` : hostOf(url);
}

/**
 * The name a page's bookmark starts with: `name`, the one the page goes by in the tab tree; but the site's domain where
 * the address is warned of (audit A4-I2). There the address sheet is not headed by the page's own name either (audit
 * M4): it may be another site's, and the shelf of the tab panel shows of a bookmark nothing but its icon and its name.
 * Plain http alone is not such a warning (the owner, 2026-12-23).
 */
export function firstName(url: string, name: string): string {
  return siteWarnings(url).some((w) => w.kind !== 'http') ? domainOf(url) : name;
}

/** The name EthPay's own card has until its owner gives it another: a catalog key (DEFAULT_FAVORITES). */
const OWN_NAME = DEFAULT_FAVORITES.find((f) => isLast(f.url))?.title ?? '';

/** A bookmark's name as it is shown: as its owner typed it; EthPay's own card by the app's word, in the language in use. */
export function shownTitle(link: SiteLink): string {
  return isLast(link.url) && link.title === OWN_NAME ? tl(OWN_NAME) : link.title;
}

/** A name typed for a bookmark as it is kept: the app's own word for EthPay's card stays its key, and follows the language. */
export function keptTitle(url: string, typed: string): string {
  return isLast(url) && typed === tl(OWN_NAME) ? OWN_NAME : typed;
}

/**
 * The app's own description of a bookmark, in the language in use: its words for a built-in page, '' for any
 * other. What the description field of the bookmark's sheet starts from when its owner has typed none.
 */
export function appNote(url: string): string {
  const key = defaultNote(url);
  return key ? tl(key) : '';
}

/**
 * The line under a bookmark's name: the description its owner typed, as typed; else the app's own for a built-in
 * page; else the site's domain, so that every bookmark says where it goes. A description the owner cleared (an
 * empty one) gives the domain too. Nothing a page says about itself is used here.
 */
export function shownNote(link: SiteLink): string {
  if (link.note) return link.note;
  return (link.note === undefined ? appNote(link.url) : '') || domainOf(link.url);
}
