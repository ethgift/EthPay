import type { Network } from '@/core/chain/networks';

import { findToken, type Token } from './registry';

/**
 * JPYC EX: the issuer's own service (JPYC株式会社, a registered funds transfer business) where yen becomes JPYC
 * (発行) and JPYC becomes yen again (償還). The app only opens that site, after a sheet with one sentence, two notes and
 * the button (the owner, 2026-12-18: no address there any more); it takes no application, no fee and no part in the
 * booking (docs/JPYC_EX.md, the owner's order of 2026-12-17).
 *
 * Everything the feature trusts is written here and nowhere else: the one page it opens and the networks it is
 * offered on. Nothing from outside the app (a page, a QR, a link) reaches these.
 */

/** One switch: false takes the feature out of the app, e.g. if a store review stops on it (docs/JPYC_EX.md §5.3). */
export const JPYC_EX_OFFERED = true;

/**
 * The one page the app opens: JPYC EX's login, as JPYC's own phishing notice gives it (read 2026-12-17,
 * https://faq.jpyc.co.jp/s/article/security-phishing-warning). Carries nothing of the owner's: no address, no amount.
 */
export const JPYC_EX_URL = 'https://ex.jpyc.co.jp/login/';

/**
 * The networks JPYC EX issues and redeems on that the app lists JPYC on, with the chain id JPYC's 契約締結前交付書面
 * names (revised 2026-09-24): Ethereum 1 and Polygon 137. Avalanche and Kaia are JPYC EX's too, but not the app's.
 * Not the local test chain: its JPYC is a mock.
 */
const NETWORKS: ReadonlyMap<string, number> = new Map([
  ['ethereum', 1],
  ['polygon', 137],
]);

/**
 * Whether 発行・償還 is offered for this card: only the JPYC the app lists itself (by its id and its contract, never
 * by a symbol: anyone can make a token that calls itself JPYC), on the network in use, where JPYC EX works. The
 * network is never changed for it and no other one is suggested: on a network without JPYC there is no button.
 */
export function jpycExOffered(token: Token | null | undefined, network: Pick<Network, 'id'> & { chain: { id: number } }): boolean {
  if (!JPYC_EX_OFFERED || !token) return false;
  const chainId = NETWORKS.get(network.id);
  if (chainId === undefined || network.chain.id !== chainId) return false;
  if (token.network !== network.id || token.id !== `${network.id}:JPYC`) return false;
  const listed = findToken(token.id);
  return !!listed?.address && !!token.address && token.address.toLowerCase() === listed.address.toLowerCase();
}
