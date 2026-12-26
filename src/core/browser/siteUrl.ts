import { getDomain } from 'tldts';

/**
 * The one reader of web addresses for everything the wallet decides or shows about a site: its origin (the key of
 * connections, notifications and approvals), the host, and the registrable domain shown large (audit M4, M5, L6,
 * L28, M7, M14, R2-L2; docs/security, browser-links.md 0-2).
 *
 * It is narrow and strict, and refuses when in doubt. React Native's URL is not the WHATWG one (no lower-casing,
 * no IDNA, "\" is not "/"), so it is not used; what this accepts, it reads as a browser does (checked against
 * Node's WHATWG URL in the tests).
 */
export type WebUrl = {
  scheme: 'https' | 'http';
  /** Lower case, ASCII (punycode as it is). A dotted IPv4 address as it is. */
  host: string;
  /** Null for the scheme's own (https 443, http 80). */
  port: number | null;
  /** scheme://host[:port], the default port left out. */
  origin: string;
  /** The registrable domain (public suffix list, private part included: evil.github.io). An IP or localhost as it is. */
  registrable: string;
  /** What is before the registrable domain ("app."), or "". */
  sub: string;
};

export type UrlRefusal = 'not-web' | 'userinfo' | 'backslash' | 'bad-host' | 'bad-port' | 'non-ascii-host';

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function parseWebUrl(raw: string): { ok: true; url: WebUrl } | { ok: false; reason: UrlRefusal } {
  const s = raw.trim();
  const m = /^(https?):\/\/([^/?#]*)/i.exec(s);
  if (!m) return { ok: false, reason: 'not-web' };
  const authority = m[2];
  // "\" is "/" to a browser: "https://evil.example\@jpyc.co.jp/" is evil.example. Refused anywhere before ? and #.
  if (/^[^?#]*\\/.test(s.slice(m[1].length + 3))) return { ok: false, reason: 'backslash' };
  // A user name before the host ("https://jpyc.co.jp@evil.example/") is only there to be misread (M4).
  if (authority.includes('@')) return { ok: false, reason: 'userinfo' };
  const hp = /^([^:]+)(?::(\d{1,5}))?$/.exec(authority);
  if (!hp) return { ok: false, reason: authority.startsWith('[') ? 'bad-host' : 'bad-port' };
  const host = hp[1].toLowerCase().replace(/\.$/, '');
  // A raw international name is not keyed until the WebView reports it as punycode.
  if (/[^\x21-\x7e]/.test(host)) return { ok: false, reason: 'non-ascii-host' };
  if (!/^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*$/.test(host)) return { ok: false, reason: 'bad-host' };
  // A host whose last label is a number is read by a browser as an IPv4 address ("0x7f.1", "2130706433" are
  // 127.0.0.1): only the plain dotted form is taken.
  const last = host.slice(host.lastIndexOf('.') + 1);
  if (/^(\d+|0x[0-9a-f]*)$/.test(last) && !IPV4.test(host)) return { ok: false, reason: 'bad-host' };
  const scheme = m[1].toLowerCase() as 'https' | 'http';
  const n = hp[2] === undefined ? null : Number(hp[2]);
  if (n !== null && (n < 1 || n > 65535)) return { ok: false, reason: 'bad-port' };
  const port = n === null || (scheme === 'https' && n === 443) || (scheme === 'http' && n === 80) ? null : n;
  const registrable = getDomain(host, { allowPrivateDomains: true, extractHostname: false }) ?? host;
  const origin = `${scheme}://${host}${port ? `:${port}` : ''}`;
  return { ok: true, url: { scheme, host, port, origin, registrable, sub: host.slice(0, host.length - registrable.length) } };
}

/**
 * A web address letter for letter, cut round the name of its site: what is before the registrable domain
 * ("https://app."), that domain, and what comes after it (a port, a path). Where it stands is counted from the start,
 * as parseWebUrl reads it, never looked for: a page may write the name of a site again further on (audit A4-M6). Null
 * for an address that names no site.
 */
export function siteInAddress(raw: string): { before: string; site: string; after: string } | null {
  const p = parseWebUrl(raw);
  if (!p.ok) return null;
  const from = raw.length - raw.trimStart().length + p.url.scheme.length + 3 + p.url.sub.length;
  const to = from + p.url.registrable.length;
  return { before: raw.slice(0, from), site: raw.slice(from, to), after: raw.slice(to) };
}

/**
 * The name a site goes by for what stops it asking (a pause, a block, a no to notifying, its line of requests, its
 * reads): its registrable domain. What is before the registrable domain, the scheme and the port do not count:
 * a.evil.example, b.evil.example and http://evil.example are one site, as the screen says (audit A2-L14), and so are
 * evil.example:8443 and evil.example:8444 (audit A3-L8: a page moving on to the next port after each "no" asked
 * again without end, and a block held one port only). The screen still names the port (siteName). What is not a web
 * address is given back as it is.
 */
export function siteKey(originOrUrl: string): string {
  const p = parseWebUrl(originOrUrl);
  return p.ok ? p.url.registrable : originOrUrl;
}

/**
 * The name the screen gives a site (the pause, the block's toast, what the address button says to a screen reader;
 * D68): its registrable domain, with a port other than the scheme's own. '' for what is not a web address. What stops
 * the site (siteKey) covers this name and its other ports.
 */
export function siteName(originOrUrl: string): string {
  const p = parseWebUrl(originOrUrl);
  return p.ok ? `${p.url.registrable}${p.url.port ? `:${p.url.port}` : ''}` : '';
}
