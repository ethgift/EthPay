import type { ImageSourcePropType } from 'react-native';

import type { NetworkId } from '@/core/chain/networks';

import { majorListOf } from './majorList';

/**
 * The picture the app carries of a token on the bundled list (majorList.ts), and its average colour: found by the
 * token's network and contract, never by its ticker. With them nobody outside is asked for the picture of such a
 * token, whether its row was tapped, its address was typed or it was added (audit A4-I92; the owner, 2026-12-16:
 * GitHub is not told which token is looked at).
 *
 * The tables are long (750 pictures), and the app's first screen shows none: each is read when it is first asked for.
 */
let icons: Readonly<Record<string, ImageSourcePropType>> | null = null;
let colours: Readonly<Record<string, string>> | null = null;

const keyOf = (network: NetworkId, address: string): string | null => {
  const list = majorListOf(network);
  return list ? `${list}:${address.toLowerCase()}` : null;
};

/** The app's own copy of the picture of a token on the list, or null: not on it. */
export function majorPicture(network: NetworkId, address: string): ImageSourcePropType | null {
  const key = keyOf(network, address);
  if (!key) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- read when first asked for, see above
  icons ??= (require('./majorIcons') as typeof import('./majorIcons')).MAJOR_ICONS;
  return icons[key] ?? null;
}

/** The average colour ('#RRGGBB') of that picture, by the id of the token added (`ethereum:0x…`): scripts/token-list-colours.mjs. */
export function majorColour(id: string): string | null {
  const at = /^(.+):(0x[0-9a-f]{40})$/i.exec(id);
  const key = at ? keyOf(at[1] as NetworkId, at[2]) : null;
  if (!key) return null;
  // Read when first asked for, see above.
  colours ??= require('./majorColours.json') as Record<string, string>;
  return colours[key] ?? null;
}
