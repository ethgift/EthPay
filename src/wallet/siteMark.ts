import type { ImageSourcePropType } from 'react-native';

import { originOf } from '@/core/provider/sites';

/**
 * The marks the app carries for sites of its built-in bookmarks (COINU,
 * JPYC, EthPay), so that the browser's home shows them from the first
 * time it is opened, and asks none of these sites for an icon before their
 * owner goes there. Uniswap and Aave are not among them (below): each is
 * asked for its icon once, the first time the home shows its bookmark.
 *
 * By the site's exact address (origin), never by its name or by a part of
 * its host: a look-alike of one of these sites gets no mark from the app.
 * A site not listed here is shown as before: by the icon the app fetched
 * through its own decoder, or by the first letter of its name.
 *
 * Where each picture comes from (the owner decides about permission,
 * docs/BROWSER_HOME.md):
 * - COINU: the puppy the app already carries for the currency
 *   (wallet/tokenPicture.ts), on the black of the site's own icon.
 * - Uniswap, Aave: none (the owner, 2026-12-17). The app does not hand out
 *   another project's logo as its own file: Uniswap's trademark
 *   guidelines ask for written permission before its logo is used. Their
 *   cards show the icon each site itself serves (its favicon), fetched
 *   once like any saved page's, as every browser does.
 * - EthPay: the app's own mark (BrandMark).
 * - JPYC: JPYC Inc.'s official symbol, the colour version exactly as its
 *   logo set provides it, whole and alone on a white tile
 *   (wallet/tokenPicture.ts has the rules it comes with; the notes they
 *   ask for are beside "About this app"). Not set in by a share of the
 *   tile like the others (`official`): SiteIcon draws it at least 28 high
 *   and as large as its clear space allows in the room round the tile.
 */
export type SiteMark =
  /**
   * A picture with a clear ground: set on `ground` with room around it (`inset`, a share of the tile). An official
   * logo (`official`) is sized by its owner's rules instead (SiteIcon, officialSize), and `inset` is not used.
   */
  | { kind: 'picture'; source: ImageSourcePropType; ground: string; inset: number; official?: true }
  /** The app's own mark. */
  | { kind: 'brand' };

const picture = (source: ImageSourcePropType | undefined, ground: string, inset: number): SiteMark | null =>
  source ? { kind: 'picture', source, ground, inset } : null;

const MARKS: Record<string, SiteMark | null> = {
  'https://bitcoinu.org': picture(require('../../assets/tokens/coinu.png') as ImageSourcePropType, '#000000', 0.12),
  'https://jpyc.co.jp': { kind: 'picture', source: require('../../assets/tokens/jpyc.png') as ImageSourcePropType, ground: '#FFFFFF', inset: 0, official: true },
  'https://ethpay.dev': { kind: 'brand' },
};

/** The sites the app carries a mark for, for the tests. */
export const MARKED_SITES: readonly string[] = Object.keys(MARKS);

/** The app's own mark for the site of this address, if it carries one. */
export function siteMark(url: string): SiteMark | null {
  const origin = originOf(url);
  return (origin ? MARKS[origin] : null) ?? null;
}
