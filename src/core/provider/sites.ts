import { getAddress, isAddress, type Address } from 'viem';

import { parseWebUrl } from '@/core/browser/siteUrl';

/** A site the owner allowed to see one address (docs/SCREENS.md 7-5). */
export type ConnectedSite = { origin: string; address: Address; at: number };

/**
 * An http(s) URL's authority, split as a browser does: it ends at "/", "?", "#" or "\" (a "\" is a "/" in web
 * URLs), and a user name ("user:pass@") before the last "@" is not part of the host (audit M4:
 * "https://jpyc.co.jp@evil.example/" is evil.example).
 */
export function authorityOf(url: string): { scheme: string; userinfo: string; hostPort: string } | null {
  const m = /^(https?):\/\/([^/?#\\]+)/i.exec(url.trim());
  if (!m) return null;
  const at = m[2].lastIndexOf('@');
  const hostPort = m[2].slice(at + 1).toLowerCase();
  return hostPort ? { scheme: m[1].toLowerCase(), userinfo: at >= 0 ? m[2].slice(0, at) : '', hostPort } : null;
}

/**
 * A page's origin, the key of its connection, notices and approvals: scheme://host[:port], the default port left
 * out. Null for anything core/browser/siteUrl refuses (a user name, a "\", an odd host or port), so such a page
 * cannot be connected or asked for anything.
 */
export function originOf(url: string): string | null {
  const p = parseWebUrl(url);
  return p.ok ? p.url.origin : null;
}

/** The host to name a page by, with a port other than the default one ("app.uniswap.org:8443"); "" if refused. */
export function hostOf(url: string): string {
  const p = parseWebUrl(url);
  return p.ok ? `${p.url.host}${p.url.port ? `:${p.url.port}` : ''}` : '';
}

export function connectedAddress(sites: ConnectedSite[], origin: string): Address | null {
  return sites.find((s) => s.origin === origin)?.address ?? null;
}

export function connectSite(sites: ConnectedSite[], origin: string, address: Address, now: number): ConnectedSite[] {
  return [{ origin, address, at: now }, ...sites.filter((s) => s.origin !== origin)];
}

export function disconnectSite(sites: ConnectedSite[], origin: string): ConnectedSite[] {
  return sites.filter((s) => s.origin !== origin);
}

export function parseSites(raw: string | null): ConnectedSite[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v.flatMap((x) =>
      x && typeof x.origin === 'string' && originOf(x.origin) === x.origin && typeof x.address === 'string' && isAddress(x.address, { strict: false })
        ? [{ origin: x.origin, address: getAddress(x.address), at: typeof x.at === 'number' ? x.at : 0 }]
        : [],
    );
  } catch {
    return [];
  }
}
