import { parseWebUrl, siteKey } from '@/core/browser/siteUrl';
import { originOf } from '@/core/provider/sites';
import { msg } from '@/i18n';

/**
 * The browser's own lists: bookmarks (a page, the name its owner gave it
 * and, since 2026-12-17, a short description) and recently visited sites
 * (one line per site). Pure data; the store is in wallet/browserState.ts.
 *
 * `note` is the description as its owner typed it, shown as typed. A
 * bookmark without one is described by the app: a built-in page by the
 * app's own words in the phone's language (defaultNote), any other by its
 * site's domain (the screen works that out). An empty note is one the
 * owner cleared: the domain, not the app's words.
 */
export type SiteLink = { url: string; title: string; at: number; note?: string };
/** `defaults`: which set of built-in bookmarks this list has been given (DEFAULTS_VERSION). */
export type BrowserData = { favorites: SiteLink[]; recent: SiteLink[]; defaults?: number };

/**
 * Built-in bookmarks (the owner's list of 2026-12-17). A phone with no saved list gets them all. A list kept
 * before is read as it is, and given once what a later set added (NEW_IN): a built-in bookmark its owner took out
 * never comes back, because each set is handed out one time only (`defaults` remembers it).
 *
 * The addresses are the projects' own (checked 2026-12-17, docs/BROWSER_HOME.md) and are pinned by a test: a
 * look-alike host here would send every new owner to it. Plain addresses only: no referral code, no affiliate
 * parameter, nothing after "?" (SPEC: the app takes no fee and is no party to what these sites do).
 *
 * The last one is EthPay's own site (the website in site/), opened in the phone's browser and not in the app's
 * (opensOutside). Its name is a catalog key, as the descriptions are: shown through shownTitle (bookmarkNote). The
 * other names are proper names, the same in every language.
 */
export const DEFAULT_FAVORITES: SiteLink[] = [
  { url: 'https://bitcoinu.org', title: 'COINU', at: 0 },
  { url: 'https://jpyc.co.jp', title: 'JPYC', at: 0 },
  { url: 'https://app.uniswap.org', title: 'Uniswap', at: 0 },
  { url: 'https://app.aave.com', title: 'Aave', at: 0 },
  { url: 'https://ethpay.dev/', title: msg('EthPay公式'), at: 0 },
];

/**
 * The set of built-in bookmarks a new list starts with. 1: COINU, JPYC (and later EthPay). 2: Uniswap and Aave too.
 * 3: EthPay's card leads to the front page of its site, no longer to the page for requests and reports.
 */
export const DEFAULTS_VERSION = 3;
/** What each set added to the one before it: handed once to a list kept from before. */
const NEW_IN: Record<number, string[]> = { 2: ['https://app.uniswap.org', 'https://app.aave.com'] };
/**
 * What each set left out of the one before it: taken once out of a list kept from before. The app is not to lead to
 * the page for requests and reports (opensOutside); a bookmark its owner makes of it later is theirs, and stays.
 */
const GONE_IN: Record<number, string[]> = { 3: ['https://ethpay.dev/feedback/'] };

/**
 * What each built-in page is, in the owner's words (2026-12-17). Catalog keys: shown through t(), so they follow
 * the phone's language. Only for the page itself (pageKey), never for another page of the same site.
 */
const DEFAULT_NOTES: Record<string, string> = {
  'https://bitcoinu.org/': msg('デジタルゴールドをマイニング'),
  'https://jpyc.co.jp/': msg('JPYCの発行/償還'),
  'https://app.uniswap.org/': msg('トークンの交換（売買）'),
  'https://app.aave.com/': msg('トークンのレンディング（貸し借り）'),
  'https://ethpay.dev/': msg('外部ブラウザで開きます'),
};

/**
 * The built-in sites every install keeps (the owner, 2026-12-17): COINU and JPYC. Since the evening of the same day,
 * by the site, not by the page: a page of theirs can be taken out while another page of the same site stays
 * bookmarked (COINU's マイページ kept, its front page taken out), and the last one cannot. The same site is the same
 * registrable domain over https on the usual port (bitcoinu.org and its subdomains; jpyc.co.jp, ex.jpyc.co.jp
 * among them). A list with no page of one of them left gets its built-in page back (settled).
 *
 * EthPay's own site is kept by the exact address of its front page, and always stands last (LAST).
 */
const KEPT_SITES: readonly string[] = ['https://bitcoinu.org', 'https://jpyc.co.jp'];
/** EthPay's own site always stands last, cannot be moved and cannot be taken out (the owner, 2026-12-17). */
const LAST = 'https://ethpay.dev/';

/** The kept site (its registrable domain) a page belongs to, or null: https on the usual port only. */
export function keptSiteOf(url: string): string | null {
  const p = parseWebUrl(url.trim());
  if (!p.ok || p.url.scheme !== 'https' || p.url.port) return null;
  const reg = p.url.registrable;
  return KEPT_SITES.some((k) => siteKey(k) === reg) ? reg : null;
}

/** The page that always stands last and cannot be moved. */
export function isLast(url: string): boolean {
  return pageKey(url) === pageKey(LAST);
}

/**
 * A press on this bookmark opens it in the phone's browser, not in the app's: EthPay's own site (the owner's decision
 * D17, 2026-12-24). On that site stand the form for requests and reports and the way to give to its developer. Opened
 * from the app's own card inside the app, with the wallet there, what is written into the form would be data the app
 * collects, and a gift a payment made in the app: the stores want both told and done otherwise
 * (docs/store/STORE_DECLARATIONS.md). Whoever types the address opens it here like any other site.
 */
export function opensOutside(url: string): boolean {
  return isLast(url);
}

/**
 * This bookmark cannot be taken out of this list: EthPay's own site, or the last page of a kept site (no other
 * page of the same site is bookmarked). Every way of taking one out goes by this (removeFavorite, and the screens
 * that offer it).
 */
export function mustStay(favorites: readonly SiteLink[], url: string): boolean {
  if (isLast(url)) return true;
  const site = keptSiteOf(url);
  if (!site) return false;
  const key = pageKey(url);
  return !favorites.some((f) => pageKey(f.url) !== key && keptSiteOf(f.url) === site);
}

/**
 * The list as it must always be: every kept site has a page in it (a site with none left gets its built-in page
 * back: COINU and JPYC in front, in that order; a site with another page kept does not get its front page back),
 * and EthPay's own site is the last one. A list already so is returned as it is.
 */
function settled(favorites: SiteLink[]): SiteLink[] {
  const missing = KEPT_SITES.filter((k) => !favorites.some((f) => keptSiteOf(f.url) === siteKey(k))).flatMap(
    (k) => DEFAULT_FAVORITES.find((f) => f.url === k) ?? [],
  );
  const last = favorites.find((f) => isLast(f.url)) ?? DEFAULT_FAVORITES.find((f) => f.url === LAST);
  const ok = !missing.length && !!last && favorites[favorites.length - 1] === last;
  if (ok || !last) return favorites;
  return [...missing, ...favorites.filter((f) => !isLast(f.url)), last];
}

/** A new one goes to the end: where EthPay's own site stands last, to the place before it. */
function beforeLast(favorites: SiteLink[], link: SiteLink): SiteLink[] {
  const at = favorites.findIndex((f) => isLast(f.url));
  return at < 0 ? [...favorites, link] : [...favorites.slice(0, at), link, ...favorites.slice(at)];
}

/** The longest name and description a bookmark keeps. */
export const MAX_TITLE = 60;
export const MAX_NOTE = 60;

const MAX_RECENT = 20;
/**
 * The longest site address (origin) a recent site is kept under (audit A2-L28): no real host is near it, and twenty
 * lines stay small whatever a page does.
 */
const MAX_RECENT_ORIGIN = 2048;

/**
 * A recent site's line as it is kept: the site's front page only (D118, audit A2-L28), never the page seen there. The
 * home shows a recent site by its domain and host only, and a page address may carry a sign-in token after "?" or
 * "#", or be megabytes long (a #fragment no server sees): none of it stays on the phone. None without a site.
 */
function shortRecent(l: SiteLink): SiteLink | null {
  const origin = originOf(l.url);
  if (!origin || origin.length > MAX_RECENT_ORIGIN) return null;
  const url = `${origin}/`;
  return url === l.url ? l : { ...l, url };
}

/**
 * A description as it is kept: one line, no control or direction-turning characters (a pasted one could turn the
 * line round), at most 60 characters. The owner's own words otherwise: nothing a page says ever gets here.
 */
export function cleanNote(v: string): string {
  const s = v
    .slice(0, 512)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(s).slice(0, MAX_NOTE).join('').trimEnd();
}

function parseLinks(v: unknown): SiteLink[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) =>
    x && typeof x.url === 'string' && /^https?:\/\//i.test(x.url) && typeof x.title === 'string'
      ? [{ url: x.url, title: x.title.slice(0, MAX_TITLE), at: typeof x.at === 'number' ? x.at : 0, ...(typeof x.note === 'string' ? { note: cleanNote(x.note) } : null) }]
      : [],
  );
}

/** A new phone's lists. */
function fresh(): BrowserData {
  return { favorites: DEFAULT_FAVORITES, recent: [], defaults: DEFAULTS_VERSION };
}

/**
 * A list kept from before, with what the later sets of built-in bookmarks added put at its end, and what they left
 * out taken out: each set once (`defaults` says which the list has had; a list from before the count was kept had the
 * first). A site the owner already bookmarked is not added a second time.
 */
function withNewDefaults(favorites: SiteLink[], had: number): SiteLink[] {
  let list = favorites;
  for (let set = had + 1; set <= DEFAULTS_VERSION; set++) {
    const gone = (GONE_IN[set] ?? []).map(pageKey);
    if (list.some((f) => gone.includes(pageKey(f.url)))) list = list.filter((f) => !gone.includes(pageKey(f.url)));
    for (const url of NEW_IN[set] ?? []) {
      const link = DEFAULT_FAVORITES.find((f) => f.url === url);
      if (link && !list.some((f) => originOf(f.url) === originOf(url))) list = [...list, link];
    }
  }
  return list;
}

export function parseBrowser(raw: string | null): BrowserData {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<BrowserData>) : null;
    if (!v) return fresh();
    // A list kept before holds the pages seen: read back as front pages (D118), and written so at once (browserState).
    const recent = parseLinks(v.recent).flatMap((l) => shortRecent(l) ?? []);
    const had = typeof v.defaults === 'number' && v.defaults >= 1 ? Math.floor(v.defaults) : 1;
    return {
      favorites: settled(withNewDefaults(parseLinks(v.favorites), had)),
      recent: recent.filter((l, i) => recent.findIndex((r) => r.url === l.url) === i).slice(0, MAX_RECENT),
      defaults: Math.max(had, DEFAULTS_VERSION),
    };
  } catch {
    return fresh();
  }
}

/** The app's own description of a built-in page (a catalog key, for t()); null for any other page. */
export function defaultNote(url: string): string | null {
  return DEFAULT_NOTES[pageKey(url)] ?? null;
}


/** One line per site (origin), as its front page (shortRecent, D118): the site last seen moves to the top. */
export function addRecent(d: BrowserData, link: SiteLink): BrowserData {
  const kept = shortRecent(link);
  if (!kept) return d;
  const origin = originOf(kept.url);
  return { ...d, recent: [kept, ...d.recent.filter((r) => originOf(r.url) !== origin)].slice(0, MAX_RECENT) };
}

/** A page's address as bookmarks compare it: no #fragment, and "/" for the front page. */
export function pageKey(url: string): string {
  const u = url.trim().replace(/#.*$/, '');
  const origin = originOf(u);
  if (!origin) return u;
  const rest = u.replace(/^https?:\/\/[^/?]+/i, '');
  return origin + (rest.startsWith('/') ? rest : `/${rest}`);
}

/** The bookmark for this page, if there is one. */
export function findFavorite(d: BrowserData, url: string): SiteLink | null {
  const key = pageKey(url);
  return d.favorites.find((f) => pageKey(f.url) === key) ?? null;
}

/**
 * Adds a bookmark for the page, or gives the one it already has (which keeps its place) this name and description.
 * A link without `note` is described by the app (see SiteLink): one the page had before is dropped.
 */
export function saveFavorite(d: BrowserData, link: SiteLink): BrowserData {
  const key = pageKey(link.url);
  const title = link.title.trim().slice(0, MAX_TITLE);
  const note = typeof link.note === 'string' ? { note: cleanNote(link.note) } : null;
  const has = d.favorites.some((f) => pageKey(f.url) === key);
  const kept = (f: SiteLink): SiteLink => ({ url: f.url, title, at: f.at, ...note });
  return {
    ...d,
    favorites: has ? d.favorites.map((f) => (pageKey(f.url) === key ? kept(f) : f)) : beforeLast(d.favorites, kept(link)),
  };
}

/** Takes a bookmark out, unless it must stay (mustStay): then the list is returned as it is. */
export function removeFavorite(d: BrowserData, url: string): BrowserData {
  if (mustStay(d.favorites, url)) return d;
  const key = pageKey(url);
  return { ...d, favorites: d.favorites.filter((f) => pageKey(f.url) !== key) };
}

/** Moves a bookmark to another place in the row (0 is the first); the others close up round it. */
export function moveFavorite(d: BrowserData, url: string, to: number): BrowserData {
  const key = pageKey(url);
  const from = d.favorites.findIndex((f) => pageKey(f.url) === key);
  if (from < 0 || isLast(url)) return d;
  // The last place is EthPay's own site's: nothing is put behind it.
  const end = d.favorites.length - 1 - (d.favorites.some((f) => isLast(f.url)) ? 1 : 0);
  const at = Math.min(end, Math.max(0, Math.round(to)));
  if (at === from) return d;
  const rest = d.favorites.filter((_, i) => i !== from);
  return { ...d, favorites: [...rest.slice(0, at), d.favorites[from], ...rest.slice(at)] };
}

/** What was typed reads as an address without its "https://" ("jpyc.co.jp", "example.com:8080/page"). */
const BARE_ADDRESS = /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/;

/** What was typed in the address field → a URL to open: a web address, or a search. */
export function toUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (BARE_ADDRESS.test(s)) return `https://${s}`;
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
}

/**
 * The part of what was typed that leaves the phone as words, for others to read (audit A4-I1): all of a search, and
 * the name in a bare address, which is looked up. Empty for an address typed whole.
 */
export function wordsSent(input: string): string {
  const s = input.trim();
  if (/^https?:\/\//i.test(s)) return '';
  return BARE_ADDRESS.test(s) ? s.split(/[/:]/)[0] : s;
}
