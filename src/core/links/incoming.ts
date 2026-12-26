import { parseWebUrl } from '@/core/browser/siteUrl';

/**
 * Whether EthPay takes web links from outside in a release build (D62: no). Nothing EthPay hands out today is
 * such a link; if one is needed (an EthGift page, say), they still go through /link-check.
 */
export const WEB_LINKS_FROM_OUTSIDE = false;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** The one value of `name` in a query string, decoded; null if missing, given twice, or badly encoded. */
function param(query: string, name: string): string | null {
  const values = query
    .split('&')
    .filter((kv) => kv.split('=', 1)[0] === name)
    .map((kv) => kv.slice(name.length + 1));
  if (values.length !== 1) return null;
  try {
    return decodeURIComponent(values[0].replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/**
 * What an outside link (another app, a QR read by the phone's camera, a page in another browser) may open (audit
 * L28). Everything not listed here goes nowhere: no screen of the wallet (send, limits, the register, the scanner,
 * the backup …) can be opened from outside. A web page goes through /link-check, never straight to /web.
 *
 * `path` may be a whole URL ("ethpay://web?url=…", "ethpay:///web?url=…") or a path ("/web?url=…").
 */
export function incomingRoute(path: string, o: { dev: boolean }): string | null {
  const rest = path.replace(/^[a-z][a-z0-9+.-]*:(\/\/)?/i, '').replace(/^\/+/, '');
  const cut = rest.search(/[?#]/);
  const route = cut < 0 ? rest : rest.slice(0, cut);
  const query = cut < 0 || rest[cut] === '#' ? '' : rest.slice(cut + 1).split('#', 1)[0];
  // Just opening the app (the phone's own launcher URL is "ethpay:///").
  if (route === '') return '/';
  if (route !== 'web' || (!WEB_LINKS_FROM_OUTSIDE && !o.dev)) return null;
  const url = param(query, 'url');
  const p = url ? parseWebUrl(url) : null;
  if (!url || !p?.ok) return null;
  // A release build opens no http page from outside; a dev build opens this machine's (the test page).
  if (p.url.scheme === 'http' && !(o.dev && LOCAL_HOSTS.has(p.url.host))) return null;
  return `/link-check?url=${encodeURIComponent(url)}`;
}
