import { parseWebUrl } from '../browser/siteUrl';
import { withoutHidden } from '../tokens/lookalike';

/**
 * What a site wrote into the text or the data it asks to have signed, as the request sheet shows it in its own words:
 * the title and the rows of くわしく見る. (The text itself is shown apart, in its box, exactly as it is signed.)
 */

/**
 * [scheme "://"] host [":" port], in the plain letters a domain has. A sign-in's first line may name anything that has
 * no space and no "/" in it, a whole sentence too, and the title is the largest text on the sheet (audit A4-I25).
 */
const SITE = /^(?:[a-z][a-z0-9+.-]{0,19}:\/\/)?([a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})*\.?)(?::\d{1,5})?$/;
/** The longest name a domain can have. */
const MAX_HOST = 253;

const siteOrNull = (name: string): string | null => {
  // The longest that could be one, with its scheme and port, before anything reads it.
  if (name.length > MAX_HOST + 30) return null;
  const host = SITE.exec(name)?.[1];
  return host && host.length <= MAX_HOST ? name : null;
};

/**
 * The site a sign-in goes to, as the sheet names it. When only its URI is not on the page's own site (`uri`, audit
 * A4-I22), that is the URI's: the first line then names the very site being looked at. With http:// when it is that,
 * and whole when its host is the page's own (the scheme or the port differs). Null when there is no name to give: the
 * URI is no web address ("did:key:…"), or what stands for the site has not the form of a domain (audit A4-I25).
 */
export function signInSite({ domain, uri }: { domain: string; uri?: string }): string | null {
  if (uri === undefined) return siteOrNull(domain);
  const p = parseWebUrl(uri);
  if (!p.ok) return null;
  return siteOrNull(p.url.host === domain.replace(/:\d+$/, '') ? p.url.origin : p.url.origin.replace(/^https:\/\//, ''));
}

/**
 * A site's own words in a row of the details: on one line, so that they do not look like rows of the app's, without
 * characters that are not seen, and at most `max` characters ("…" when there are more). "-" when there is nothing.
 */
export function oneLine(v: unknown, max = 200): string {
  const said = typeof v === 'string' ? v : v === undefined || v === null ? '' : String(JSON.stringify(v));
  const line = Array.from(withoutHidden(said.replace(/\s/g, ' ')).replace(/ +/g, ' ').trim());
  return line.length > max ? `${line.slice(0, max).join('')}…` : line.join('') || '-';
}
