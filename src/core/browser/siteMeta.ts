import { hasSomethingToSee } from '@/core/extensions/recipe';
import { hostOf } from '@/core/provider/sites';
import { speaksAsWallet } from '@/core/provider/siteNotify';
import { withoutHidden } from '@/core/tokens/lookalike';

import type { IconLink } from './siteIcon';
import { parseWebUrl } from './siteUrl';

/**
 * What a page tells about its site: a name and where its icons are. It is
 * read from the page after it loads and is only ever used to label that
 * same site (its own origin): on the browser's home, and as a tab's name
 * (tabName). A page can call itself anything but the wallet (cleanName) and
 * the address of another site (namesAnotherSite), so the name is a label
 * only: a request's sheet always names the real site, and the address sheet,
 * headed with the name, draws the real address under it from its start and
 * leaves the name out where the address looks off (AddressSheet).
 */
export type PageMeta = { siteName: string | null; title: string | null; icons: IconLink[] };

const MAX_NAME = 40;
const MAX_LINKS = 12;
/** How much of a name or title is read at all (audit A2-L27): far more than is shown. */
const MAX_READ = 512;
const MAX_HREF = 2000;
/** The longest rel, sizes or type of an icon link that is read; a longer one is read as none. */
const MAX_ATTR = 100;

/**
 * Run in the page: posts its site name, title and icon links to the app. Reads only; changes nothing. It sends only
 * what the app reads (names cut as nameHead cuts them, no icon address over 2,000 characters, no rel, sizes or type
 * over 100), so that a page with a big icon written into its own address (data:) or long link attributes stays far
 * under the app's limit for a message (audit A2-L27).
 */
export const META_SCRIPT = `(function () {
  try {
    var attr = function (v) { var s = String(v || ''); return s.length <= ${MAX_ATTR} ? s : ''; };
    var head = function (s) { var c = s.charCodeAt(${MAX_READ - 1}); return s.length > ${MAX_READ} ? s.slice(0, c >= 0xd800 && c <= 0xdbff ? ${MAX_READ - 1} : ${MAX_READ}) : s; };
    var meta = function (sel) { var e = document.querySelector(sel); return e && e.content ? head(String(e.content)) : ''; };
    var links = [].slice.call(document.querySelectorAll('link[rel~="icon"], link[rel~="apple-touch-icon"], link[rel~="apple-touch-icon-precomposed"]'), 0, ${MAX_LINKS}).map(function (l) {
      var href = String(l.href || '');
      return { href: href.length <= ${MAX_HREF} ? href : '', rel: attr(l.rel), sizes: attr(l.getAttribute('sizes')), type: attr(l.type) };
    });
    window.ReactNativeWebView.postMessage(JSON.stringify({
      type: 'meta',
      siteName: meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]'),
      title: head(String(document.title || '')),
      icons: links
    }));
  } catch (e) {}
})();
true;`;

/** How long the page waits after its <head> changes before it reads its title, and the least time between two posts. */
export const TITLE_WAIT_MS = 300;
export const TITLE_GAP_MS = 1000;

/**
 * Run in the page with META_SCRIPT, at each load the app counts: its tab follows the page's title. Many pages name
 * themselves only once their script has run (a Next.js page that builds its title from the address, COINU's
 * /game?block=5&group=6 among them), and no navigation is reported when `document.title` changes, so the title is
 * read here: at once, and again whenever <head> changes. It waits 300 ms for a change to settle and posts at most
 * once a second, and only a title other than the last it posted (a clock in a title sends no more than that). Run
 * again in the same document (iOS reports a page's own pushState as a load), it only posts the title as it is now.
 * Reads only; changes nothing. What it posts is cut as nameHead cuts (audit A2-L27). Nothing here is trusted: a page
 * can post the same message itself, so the app keeps its own budget per tab (titleGate) and its own checks (web.tsx).
 */
export const TITLE_SCRIPT = `(function () {
  try {
    var w = window, d = document, key = '__ethpayTitleWatch';
    if (w[key] && typeof w[key].again === 'function') { w[key].again(); return; }
    var head = function (s) { var c = s.charCodeAt(${MAX_READ - 1}); return s.length > ${MAX_READ} ? s.slice(0, c >= 0xd800 && c <= 0xdbff ? ${MAX_READ - 1} : ${MAX_READ}) : s; };
    var last = null, at = 0, timer = 0;
    var send = function () {
      timer = 0;
      var t = head(String(d.title || ''));
      if (t === last) return;
      last = t;
      at = Date.now();
      w.ReactNativeWebView.postMessage(JSON.stringify({ type: 'title', title: t }));
    };
    var soon = function () {
      if (timer) return;
      timer = setTimeout(send, Math.max(${TITLE_WAIT_MS}, at + ${TITLE_GAP_MS} - Date.now()));
    };
    Object.defineProperty(w, key, { value: { again: function () { if (timer) clearTimeout(timer); last = null; send(); } } });
    var root = d.head || d.documentElement;
    if (root && typeof MutationObserver === 'function') new MutationObserver(soon).observe(root, { childList: true, subtree: true, characterData: true });
    send();
  } catch (e) {}
})();
true;`;

/**
 * A `title` message from the page (TITLE_SCRIPT) → the name its tab may show: cleanName's (one line, 40 characters,
 * never a name of the wallet), or null when the page has none to give. Not a title message at all → undefined.
 */
export function parsePageTitle(msg: unknown): string | null | undefined {
  if (!msg || typeof msg !== 'object' || (msg as { type?: unknown }).type !== 'title') return undefined;
  return cleanName((msg as { title?: unknown }).title);
}

/**
 * The part of a page's name or title that is read at all: its first 512 characters, never half of a pair. What is
 * past it is never shown, and a page could make it millions long (audit A2-L27).
 */
export function nameHead(v: string): string {
  if (v.length <= MAX_READ) return v;
  const c = v.charCodeAt(MAX_READ - 1);
  return v.slice(0, c >= 0xd800 && c <= 0xdbff ? MAX_READ - 1 : MAX_READ);
}

/** One line, no control characters, at most 40 characters. Empty, or with nothing in it that is drawn, becomes null. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // Cut first: what follows goes over every character (audit A2-L27).
  const s = nameHead(v)
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Letters drawn as nothing (U+3164, U+2800, the soft hyphen…) left the tab and the heading blank (audit A4-L10).
  // A page may not name itself as the wallet (D64, audit M14 / L7): the host is shown instead.
  if (!hasSomethingToSee(s) || speaksAsWallet(s)) return null;
  const chars = Array.from(s);
  return chars.length > MAX_NAME ? `${chars.slice(0, MAX_NAME - 1).join('').trimEnd()}…` : s;
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : '');

/** A message from the page → PageMeta, or null when it is not one. Nothing in it is trusted beyond its shape. */
export function parsePageMeta(msg: unknown): PageMeta | null {
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { type?: unknown; siteName?: unknown; title?: unknown; icons?: unknown };
  if (m.type !== 'meta') return null;
  const icons = (Array.isArray(m.icons) ? m.icons : []).slice(0, MAX_LINKS).flatMap((l): IconLink[] => {
    if (!l || typeof l !== 'object') return [];
    const href = text((l as IconLink).href, MAX_HREF);
    return href ? [{ href, rel: text((l as IconLink).rel, MAX_ATTR), sizes: text((l as IconLink).sizes, MAX_ATTR), type: text((l as IconLink).type, MAX_ATTR) }] : [];
  });
  return { siteName: cleanName(m.siteName), title: cleanName(m.title), icons };
}

/**
 * Kana, kanji and hangul. Japanese and Chinese are written with no space between two words, so these end an address
 * (「Uniswap.orgへようこそ」), and none is part of one: 「価格.com」 is the name of a site people know (kakaku.com), and
 * a page whose own address is written in them has the red warning (punycode), with its domain in place of its name.
 */
const CJK = /[\u1100-\u11ff\u2e80-\u2fdf\u3005-\u3007\u3021-\u302f\u3031-\u3035\u303b\u3040-\u31ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\u{20000}-\u{323af}]/gu;
/** What is drawn like the dot of an address and is not made one by NFKC (a zero of Arabic and of Persian among them). */
const DOTS = /[\u0660\u06f0\u0701\u0702\ua4f8\ua60e\u{10a50}\u{1d16d}]/gu;
/** Words with a dot between them, as the parts of an address. */
const DOTTED = /[\p{L}\p{N}\p{M}-]+(?:\.[\p{L}\p{N}\p{M}-]+)+/gu;
/**
 * In such words, a dot that reads as the last one of an address: right after it two characters or more, a letter among
 * them. Whether there are sites under it is not asked ("coinbase.corn" is read as another): "Node.js" counts too. Not
 * the point of a number ("0.05ETH"), nor what stands between single letters ("U.S.A").
 */
const LAST_DOT = /(?:[\p{L}\p{M}]\.(?=\p{N}*\p{L})|\p{N}\.(?=\p{L}))[\p{L}\p{N}\p{M}]{2,}/u;
/** An address cut at its last dot or one letter after it ("uniswap.…", "uniswap.o…"; NFKC writes "…" as three dots). */
const CUT = /[\p{L}\p{M}]\.{4}|[\p{L}\p{N}\p{M}]\.\p{L}\.{2,}/u;

/**
 * Whether a page's name has the address of another site in it, alone or among other words ("Uniswap | app.uniswap.org",
 * "https://…"), in whatever letters. Where the name is shown, a page without one is named by its domain, in the same
 * letters: such a name would be read as the page's own domain (audit A4-L10). The one address a page may name itself by
 * is its site's registrable domain ("Booking.com"): not its whole host, which may begin with the name of another site
 * ("pancakeswap.finance.web3-app.xyz") and be cut after it.
 */
function namesAnotherSite(name: string, url: string): boolean {
  const s = withoutHidden(name.normalize('NFKC'))
    .replace(DOTS, '.')
    .replace(CJK, ' ')
    // The full stop of Japanese is a dot to a browser. (After kana or kanji it only ends a sentence: 「…です。Coincheck」.)
    .replace(/([\p{L}\p{N}\p{M}])。(?=[\p{L}\p{N}])/gu, '$1.');
  if (CUT.test(s)) return true;
  const p = parseWebUrl(url);
  const own = p.ok ? p.url.registrable : null;
  return (s.match(DOTTED) ?? []).some((w) => LAST_DOT.test(w) && w.replace(/^-+|-+$/g, '').toLowerCase() !== own);
}

/**
 * The name a tab goes by, the one way everywhere it is shown (the tab tree, the heading of the address sheet, the name
 * a bookmark starts with): its page's title as it is now, else the name its site gave, else its host ('' for an
 * address that is no web address). Neither when it has the address of another site in it (namesAnotherSite). Only a
 * label: the page chooses it, so the real address is always shown beside it where trust matters (the address under it
 * in the address sheet, from its start with the site standing out, audit A4-M6; every request's sheet).
 */
export function tabName(title: string | null | undefined, siteName: string | null | undefined, url: string): string {
  for (const v of [title, siteName]) {
    const name = cleanName(v);
    if (name && !namesAnotherSite(name, url)) return name;
  }
  return hostOf(url);
}

/**
 * The name to keep for a site. The site's own name (og:site_name) wins.
 * A page title only names the site when nothing better is known, or on
 * the site's front page, so the name does not change with every page.
 */
export function pickSiteName(meta: PageMeta, known: string | null, isFrontPage: boolean): string | null {
  if (meta.siteName) return meta.siteName;
  if (meta.title && (isFrontPage || !known)) return meta.title;
  return known;
}
