import { Image, Text, View } from 'react-native';

import { EthMark } from '@/components/ui/GemMark';
import type { NetworkId } from '@/core/chain/networks';
import { isEther } from '@/core/tokens/registry';
import { fonts, tokenColor } from '@/theme';
import { officialSize, useTokenPicture } from '@/wallet/tokenPicture';

/** What a mark is drawn from. A whole Token fits; so does the little known of a token not added yet. */
export type MarkedToken = {
  id: string;
  symbol: string;
  mark?: string;
  hue?: number;
  /** With these two, the picture of a token the owner added is looked for and shown. */
  network?: NetworkId;
  address?: string | null;
  /** The owner prefers the letter to the picture. */
  noImage?: boolean;
};

type Props = {
  token: MarkedToken;
  size?: number;
  /**
   * The free space the layout leaves round the mark on its tightest side (the gap to the name, the padding to the
   * row's edge, the next row). Only an official logo uses it: JPYC's symbol is drawn as large as its clear space
   * allows in that room (officialSize), in the middle of the mark's place, so the rows keep their line.
   */
  room?: number;
};

/** How much of the circle a listed currency's own picture takes: its shape has no background, so it gets room around it. */
export const OWN_PICTURE = 0.82;

/**
 * A currency's mark on a circle of its own colour (色＝お金). Ether shows
 * Ethereum's mark, not the letter Ξ, which most fonts draw as three plain
 * bars. A listed currency with a picture of its own (COINU's puppy)
 * shows that on the token's colour, with room around it. A token the
 * owner added shows its picture when the public list has one
 * (wallet/tokenIconState), unless the owner chose the letter. A listed
 * currency with an official logo (JPYC's symbol) shows that whole and
 * alone, with no disc of ours behind it: the colour version, on the
 * light screens and the dark ones alike, at least 28 high and as large as
 * its clear space allows in the room the row gives it (`room`).
 */
export function TokenMark({ token, size = 48, room = 0 }: Props) {
  const c = tokenColor(token);
  const picture = useTokenPicture(token);
  const disc = { width: size, height: size, borderRadius: size / 2, backgroundColor: c.main };
  if (picture?.official) {
    const side = officialSize(size, room);
    return (
      <View aria-hidden style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Image testID="official-logo" source={picture.official.source} style={{ width: side, height: side }} />
      </View>
    );
  }
  if (picture?.listed) {
    return (
      <View aria-hidden style={[disc, { alignItems: 'center', justifyContent: 'center' }]}>
        <Image source={picture.source} style={{ width: size * OWN_PICTURE, height: size * OWN_PICTURE }} />
      </View>
    );
  }
  if (isEther(token)) {
    return (
      <View aria-hidden style={[disc, { alignItems: 'center', justifyContent: 'center' }]}>
        <EthMark size={size * 0.6} color={c.on} />
      </View>
    );
  }
  if (picture) {
    // On the token's own colour, the one the owner chose: a picture with no background of its own takes it, and one
    // that brings its own disc or square simply covers it.
    return <Image aria-hidden source={picture.source} style={disc} />;
  }
  return (
    <View aria-hidden style={[disc, { alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ color: c.on, fontSize: size * 0.42, fontFamily: fonts.numeric }}>{token.mark ?? token.symbol.slice(0, 1).toUpperCase()}</Text>
    </View>
  );
}
