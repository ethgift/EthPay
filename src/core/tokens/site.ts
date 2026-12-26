import { getAddress, isAddress } from 'viem';

import { tokenListFolder } from './icon';
import { cleanTokenUrl } from './registry';

/**
 * Where a token's web address is looked for: the same public list its
 * picture comes from (core/tokens/icon.ts). Beside `logo.png`, a token's
 * folder holds `info.json`, whose `website` is the site its makers gave
 * when it was listed. A contract itself carries no web address.
 *
 * Checked 2026-12-08 (PEPE on Ethereum): `{"name": "Pepe", "website":
 * "https://www.pepe.vip/", …}`. It is what somebody wrote into a public
 * list, and may be years old: the domains of projects that ended have been
 * registered anew since, maybe by others (audit A4-L5: fei.money,
 * mirror.finance). The app offers it in the field for the owner to keep or
 * delete, and never opens it by itself; 7-9 says the domain it goes to.
 */
export function tokenInfoUrl(chainId: number, address: string): string | null {
  const folder = tokenListFolder(chainId);
  if (!folder || !isAddress(address, { strict: false })) return null;
  return `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${folder}/assets/${getAddress(address)}/info.json`;
}

/** The list's files are a few hundred bytes to a few kB. */
export const MAX_TOKEN_INFO_BYTES = 40_000;

/**
 * A downloaded `info.json` → the web address to offer, or null. Only of a
 * token the list calls active (not "abandoned" or "spam"; audit A4-L5), and
 * only what the app would keep if the owner typed it (https, a plain host):
 * see cleanTokenUrl. A trailing slash on a bare site is dropped.
 */
export function parseTokenSite(text: string): string | null {
  if (text.length > MAX_TOKEN_INFO_BYTES) return null;
  try {
    const v: unknown = JSON.parse(text);
    if (!v || typeof v !== 'object' || (v as { status?: unknown }).status !== 'active') return null;
    const url = cleanTokenUrl((v as { website?: unknown }).website);
    if (!url) return null;
    return /^https:\/\/[^/?#]+\/$/.test(url) ? url.slice(0, -1) : url;
  } catch {
    return null;
  }
}
