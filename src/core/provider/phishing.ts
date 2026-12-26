import { parseWebUrl } from '@/core/browser/siteUrl';

import { authorityOf } from './sites';

/**
 * Warnings about the page itself (docs/PLAN.md M3-7): a red line when
 * something looks off. With any of them but plain http, the address sheet
 * shows the site's domain big and red, never the name the page gives
 * itself. Heuristics only: they catch common tricks, not every scam.
 */
export type SiteWarning =
  | { kind: 'http' }
  | { kind: 'punycode' }
  | { kind: 'lookalike'; of: string }
  /** An address with a user name ("https://jpyc.co.jp@evil.example/"): never opened (audit M4). */
  | { kind: 'userinfo' }
  /** An address core/browser/siteUrl cannot read as a site: never opened. */
  | { kind: 'bad-url' }
  /** Many parts, or long: the part that names the site is easy to miss (D70). */
  | { kind: 'long'; reg: string }
  /** A port other than the default one: not the site's usual way in, so no known site (D70). */
  | { kind: 'port'; port: number };

/**
 * Sites people are likely to be imitated as. Registrable domains only. Projects move: looked through before every
 * release (docs/EAS.md), or the real site is called a look-alike and the name it gave up is not (audit A4-L41: Curve
 * left curve.fi, taken over in May 2025; 1inch moved to 1inch.com and still holds 1inch.io).
 */
export const KNOWN_SITES = [
  'bitcoinu.org',
  'jpyc.co.jp',
  'jpyc.jp',
  'uniswap.org',
  'opensea.io',
  'metamask.io',
  'etherscan.io',
  'polygonscan.com',
  'basescan.org',
  'aave.com',
  'curve.finance',
  'lido.fi',
  '1inch.io',
  '1inch.com',
  '1inch.network',
  'ethgift.cc',
  'ethpay.dev',
];

/**
 * Real sites whose own names are near one above by chance, registrable domains only: gitcoin is two letters from
 * bitcoinu, bscscan and blastscan two from basescan. They were called look-alikes of it, in red, and a warning that is
 * wrong on well-known sites is not read on the others (audit A4-I187). Only these very domains, on their usual port:
 * not known sites (their names are not looked for in others), and any other ending or spelling is warned of as before.
 * Looked through before every release, with the list above (docs/EAS.md).
 */
export const NO_LOOKALIKES = ['bitcoin.org', 'bitcoin.com', 'gitcoin.co', 'bscscan.com', 'blastscan.io'];

/** Names of their own that are near a known one: a part that is one of these is no slip of the other (audit A4-I187). */
const OWN_NAMES = new Set(['bitcoin']);

/**
 * The name people call a known site by, where it is not the first part of its address (audit A4-L14): COINU's own site
 * is bitcoinu.org, so coinu.org or coinu-airdrop.com reads as the real one and was not warned of. Such a name is
 * compared by the rules of a short name only (imitated: ①, ②, ③ for a whole part, and another ending), whatever its
 * length: by nearness or inside a word, "coinu" would also warn of coin.space, coins.ph and coinunited.io.
 */
const CALLED: Readonly<Record<string, string>> = { 'bitcoinu.org': 'coinu' };

/**
 * The wallet's own sites, registrable domains only. Of the names that read as the wallet's, only these may title a
 * site's notification (audit A2-L6, core/provider/siteNotify). A domain the wallet takes later (ethpay.jp was still
 * free, SPEC.md) goes here and into KNOWN_SITES: listed here only, the browser still warns of it as imitating
 * ethpay.dev.
 */
export const WALLET_SITES = ['ethpay.dev'];

const TWO_PART_SUFFIXES = new Set(['co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'co.uk', 'com.au']);

/** "app.uniswap.org" → "uniswap.org"; "www.jpyc.co.jp" → "jpyc.co.jp". */
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length <= 2) return parts.join('.');
  const last2 = parts.slice(-2).join('.');
  return TWO_PART_SUFFIXES.has(last2) ? parts.slice(-3).join('.') : last2;
}

/** Edit distance with swaps (Damerau–Levenshtein, optimal string alignment). */
function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two letters swapped ("opensae") count as one edit.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
    }
  }
  return dp[a.length][b.length];
}

const label = (d: string) => d.split('.')[0];

/** Letters drawn alike in a name: "vv" for "w", "rn" for "m", "0" for "o", "1" for "l" (app.unisvvap.org). */
const fold = (x: string) => x.replace(/vv/g, 'w').replace(/rn/g, 'm').replace(/0/g, 'o').replace(/1/g, 'l');

/**
 * The known site a host imitates: a known site's whole name inside it (app.uniswap.org.secure-session-verify.com),
 * or any of its parts near the known name, the same once alike letters are folded, or the name tucked into a longer
 * one, in alike letters too (uniswap-claim.com, rnetamask-restore.com); or the same name with another ending
 * (uniswap.app). Since D124 (audit A2-L21) also: ① a part that is exactly a known name, as a subdomain too
 * (app.uniswap.secure-session-verify.com, ethpay.support-center.com; a project's page on a shared platform such as
 * jpyc.substack.com is warned too, as jpyc.notion.site already was, D9); ② a short name (jpyc, aave, lido) as a word
 * between hyphens (jpyc-airdrop.com, aave-claim.com); ③ a part compared with its hyphens taken out too
 * (eth-pay-official.com, uni-swap-claim.com). ② and ③ also warn of some sites that imitate nothing (hotel-lido.com,
 * seth-payne.com): the owner took that (D124); the page still opens. Since audit A4-L14 the name a site is called by
 * (CALLED) is looked for too, as a short name is.
 */
function imitated(host: string, reg: string): string | null {
  const parts = host.split('.');
  // ③: each part as it is, and a part with hyphens also with them taken out.
  const forms = parts.flatMap((a) => (a.includes('-') ? [a, a.replace(/-+/g, '')] : [a]));
  for (const known of KNOWN_SITES) {
    if (reg === known) continue;
    if (`.${host}.`.includes(`.${known}.`)) return known;
    const b = label(known);
    const near = (a: string) => b.length >= 5 && !OWN_NAMES.has(a) && distance(fold(a), fold(b)) <= (b.length >= 8 ? 2 : 1);
    // Alike letters inside a longer part too (rnetamask-restore.com, audit A2-L21), but not where the folded name
    // already stands in plain letters: fold('1inch') is "linch" (linchpin2021.com).
    const tucked = (a: string) => b.length >= 5 && (a.includes(b) || (fold(a).includes(fold(b)) && !a.includes(fold(b))));
    // ②: the name as one word of a part, between hyphens (a short name is too common to look for inside a word).
    const word = (a: string, name: string) => a.includes('-') && a.split('-').includes(name);
    // ①: a part that is the name itself, wherever it stands (fold(a) === fold(name) takes it in).
    const whole = (a: string, name: string) => fold(a) === fold(name) || word(a, name);
    if (label(reg) === b || forms.some((a) => whole(a, b) || near(a) || tucked(a))) return known;
    // What the site is called (A4-L14): as a whole part or a word of one only, never near or inside a word.
    const called = CALLED[known];
    if (called && forms.some((a) => whole(a, called))) return known;
  }
  return null;
}

/** A user name put before the host ("jpyc.co.jp@…"), read as a host name: hidden and percent-encoded marks taken out. */
function userinfoAsHost(userinfo: string): string {
  let s = userinfo.split(':')[0];
  try {
    s = decodeURIComponent(s);
  } catch {
    // left as it is
  }
  return s.toLowerCase().replace(/[^a-z0-9.-]/g, '');
}

const LOCAL = (host: string) => host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');

export function siteWarnings(url: string): SiteWarning[] {
  const p = parseWebUrl(url);
  if (!p.ok) {
    // Not a web page at all (about:blank): nothing to warn of.
    if (p.reason === 'not-web') return [];
    if (p.reason !== 'userinfo') return [{ kind: 'bad-url' }];
    // A known site's name put before the "@" is there to be read as the site: say which.
    const a = authorityOf(url);
    const fake = a ? userinfoAsHost(a.userinfo) : '';
    const named = fake ? (KNOWN_SITES.includes(registrableDomain(fake)) ? registrableDomain(fake) : imitated(fake, registrableDomain(fake))) : null;
    return named ? [{ kind: 'userinfo' }, { kind: 'lookalike', of: named }] : [{ kind: 'userinfo' }];
  }
  const { scheme, host, port, registrable: reg } = p.url;
  const out: SiteWarning[] = [];
  if (scheme !== 'https' && !LOCAL(host)) out.push({ kind: 'http' });
  if (host.split('.').some((x) => x.startsWith('xn--'))) out.push({ kind: 'punycode' });
  // A known site is known only on its usual way in (audit M4), and so is one that is near a known name by chance.
  if (!((KNOWN_SITES.includes(reg) || NO_LOOKALIKES.includes(reg)) && port === null)) {
    const of = imitated(host, reg);
    if (of) out.push({ kind: 'lookalike', of });
  }
  if (host.split('.').length > 4 || host.length > 40) out.push({ kind: 'long', reg });
  if (port !== null && !LOCAL(host)) out.push({ kind: 'port', port });
  return out;
}
