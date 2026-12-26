import { decideNav } from '@/core/browser/navPolicy';
import { parseWebUrl } from '@/core/browser/siteUrl';

/**
 * Where a guide's browser may go (audit R2-L2): the provider's own pages in the top frame, frames inside them (a
 * captcha, a payment form) over https, and nothing else. A web page elsewhere is offered to the phone's ordinary
 * browser after a question (D73); another app, EthPay itself, or an address with a user name is refused without one.
 */
export type GuideNav = { load: true } | { load: false; outside?: string };

/** A page on one of the guide's hosts: https, no port, the host exactly as listed. */
export function isGuideHost(url: string, hosts: readonly string[]): boolean {
  const p = parseWebUrl(url);
  return p.ok && p.url.scheme === 'https' && p.url.port === null && hosts.includes(p.url.host);
}

export function decideGuideNav(r: { url: string; isTopFrame?: boolean }, hosts: readonly string[]): GuideNav {
  if (!decideNav(r).load) return { load: false };
  // iOS says which frame; Android does not ask about a frame's web navigations at all.
  if (r.isTopFrame === false) return { load: !/^http:/i.test(r.url) };
  if (isGuideHost(r.url, hosts)) return { load: true };
  return parseWebUrl(r.url).ok ? { load: false, outside: r.url } : { load: false };
}
