import type { ImageSourcePropType } from 'react-native';

import type { NetworkId } from '@/core/chain/networks';
import { majorColour, majorPicture } from '@/core/tokens/majorPicture';

import { tokenIconColour, useTokenIcon } from './tokenIconState';

/** A listed currency's own picture, carried in the app. */
type Own = {
  /** In its own colours, for the round mark. */
  source: ImageSourcePropType;
  /** Its shape alone, for the watermarks: drawn in one colour, faint. */
  shape: ImageSourcePropType;
  /**
   * The average colour of `source`, as core/image/png works it out from
   * the file. Not chosen by hand: a test reads the file and checks it.
   */
  colour: string;
};

/**
 * COINU's puppy. There is nowhere to publish it without a review
 * (2026-12-04), so it cannot be found on the public list the way an added
 * token's picture is (tokenIconState). It has no background of its own:
 * it stands on the token's colour, as any picture does. The files are
 * written by scripts/design/make_token_logos.py from the artwork in the
 * COINU repository.
 */
const COINU: Own = {
  source: require('../../assets/tokens/coinu.png') as ImageSourcePropType,
  shape: require('../../assets/tokens/coinu-shape.png') as ImageSourcePropType,
  colour: '#E6B745',
};

/** The pictures the app carries, with the file each colour is the average of (checked by a test). */
export const OWN_PICTURE_FILES: readonly { file: string; colour: string }[] = [{ file: 'assets/tokens/coinu.png', colour: COINU.colour }];

/**
 * A listed currency's official logo: its owner's own files, shown exactly
 * as provided. Never reshaped, turned, recoloured, shadowed, outlined or
 * faded, and nothing drawn over it; so it is the round mark only, and the
 * watermarks keep the letter.
 */
export type OfficialLogo = {
  /**
   * The colour version, on every ground: the blue card, the light screens and the dark ones. The set's
   * reversed version (a white disc with the sign in blue) is not used: on the card it reads as the logo
   * with its colours turned round (the owner, 2026-12-17), and the colour version can be seen on all of them.
   */
  source: ImageSourcePropType;
};

/**
 * JPYC's symbol, from JPYC Inc.'s logo set (its guideline page,
 * https://corporate.jpyc.co.jp/company/presskit/, and the logo guideline
 * v1.1 in the set; read 2026-12-17). Free to show in a wallet that really
 * handles JPYC, as long as the app says it is not official (the notes in
 * app/settings/about.tsx) and the provided files are used as they are:
 * the colour version, at least 28 px high, with clear space round it (officialSize).
 * The files are the set's PNGs made smaller and nothing else
 * (scripts/design/make_official_logos.sh).
 */
const JPYC: OfficialLogo = {
  source: require('../../assets/tokens/jpyc.png') as ImageSourcePropType,
};

/**
 * JPYC's guideline v1.1 (§5): on a screen, the symbol at least 28 px high. JPYC Inc. asked again on 2026-12-18 that
 * the currency list, the QR middle and the site keep it, and the clear space below, as far as the screens allow.
 */
export const OFFICIAL_MIN_HEIGHT = 28;

/**
 * How much of its file's square the symbol's disc fills: the provided file keeps a thin clear edge (184 of 192
 * pixels; a test reads the file). The guideline's heights are the disc's, not the file's.
 */
export const OFFICIAL_FILL = 184 / 192;

/** The smallest the file is drawn at: its disc is then 28 high (rounded up to a tenth). */
export const OFFICIAL_MIN_SIZE = Math.ceil((OFFICIAL_MIN_HEIGHT / OFFICIAL_FILL) * 10) / 10;

/**
 * The size to draw an official logo's file at, in the middle of a place `slot` wide and high, with `room` free beyond
 * the place on its tightest side (the gap to the name beside it, the row's padding to its edge, the next row): as
 * large as the guideline's clear space allows (§4: free of everything else by half the symbol's height, all round),
 * never larger than the place and never under 28 high. Where even 28 leaves too little room, 28 wins (the place and
 * what it reaches are written down in docs/SCREENS.md).
 */
export function officialSize(slot: number, room: number): number {
  const fits = Math.floor(((slot + 2 * room) / (2 * OFFICIAL_FILL)) * 10) / 10;
  return Math.min(slot, Math.max(OFFICIAL_MIN_SIZE, fits));
}

/** The clear space the symbol has when drawn at `size` in that place: from its disc to the nearest other thing. */
export function officialClear(slot: number, room: number, size: number): number {
  return (slot - size * OFFICIAL_FILL) / 2 + room;
}

/**
 * By the listed currency's exact id, never by symbol: a token the owner
 * added that calls itself COINU has another id (it ends in its address)
 * and gets no puppy. The same for JPYC's symbol, all the more: it must
 * never stand on a token that is not JPYC.
 */
const LISTED: Record<string, Own> = {
  'ethereum:COINU': COINU,
  'local:COINU': COINU,
};

const OFFICIAL: Record<string, OfficialLogo> = {
  'ethereum:JPYC': JPYC,
  'polygon:JPYC': JPYC,
  'local:JPYC': JPYC,
};

/** The app's own picture of a listed currency, if it has one. */
export function listedPicture(token: { id?: string } | null | undefined): Own | null {
  return (token?.id ? LISTED[token.id] : null) ?? null;
}

/** A listed currency's official logo, if the app carries one. */
export function officialLogo(token: { id?: string } | null | undefined): OfficialLogo | null {
  return (token?.id ? OFFICIAL[token.id] : null) ?? null;
}

/**
 * What a currency is shown with in place of its letter. The app's own
 * picture of a listed currency is a clean shape with no background: it
 * sits on the token's colour with room around it, and its shape is the
 * watermark. The picture of a token the owner added (its copy in the app
 * when it is on the bundled list, else the one found on the public list)
 * may bring its own disc or square, so it is shown as it is. An official logo (`official`) is
 * shown whole and alone, in its colour version on every ground, and
 * never as a watermark.
 */
export type TokenPicture = ({ listed: true; official?: undefined } & Own) | { listed: false; source: ImageSourcePropType; official?: OfficialLogo };

type Shown = {
  id?: string;
  symbol: string;
  network?: NetworkId;
  address?: string | null;
  /** The owner prefers the letter to the picture found for a token they added. */
  noImage?: boolean;
};

/**
 * The picture of a token the owner added, or is about to: the copy the
 * app carries when the token is on the bundled list of major tokens, by
 * its contract (nobody is asked for it, audit A4-I92), else the one found
 * on the public list (looked for when first shown). Null: neither.
 */
export function useAddedPicture(token: { id: string; symbol: string; network?: NetworkId; address?: string | null } | null | undefined): ImageSourcePropType | null {
  const carried = token?.network && token.address ? majorPicture(token.network, token.address) : null;
  const found = useTokenIcon(carried ? null : token);
  return carried ?? (found ? { uri: found } : null);
}

/**
 * The picture a currency is shown with, or null for its letter: the app's
 * own for a listed currency that has one, or its official logo, else that
 * of a token the owner added (useAddedPicture), unless they chose the
 * letter.
 */
export function useTokenPicture(token: Shown | null | undefined): TokenPicture | null {
  // The owner may prefer the letter for a listed currency too (7-9).
  const own = token?.noImage ? null : listedPicture(token);
  const official = token?.noImage ? null : officialLogo(token);
  const added = useAddedPicture(
    !own && !official && token?.id && !token.noImage ? { id: token.id, symbol: token.symbol, network: token.network, address: token.address } : null,
  );
  if (own) return { listed: true, ...own };
  if (official) return { listed: false, source: official.source, official };
  return added ? { source: added, listed: false } : null;
}

/**
 * The average colour of a token's logo ('#RRGGBB'), or null when it has
 * none: the app's own picture of a listed currency, the copy it carries of
 * a major token's, else the picture kept for a token the owner added. What
 * black is given its hairline and its small marks in (theme/tokenColors,
 * provideLogoColours).
 */
export function tokenLogoColour(token: { id: string }): string | null {
  return listedPicture(token)?.colour ?? majorColour(token.id) ?? tokenIconColour(token.id);
}
