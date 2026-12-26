import { Image, Text, View } from 'react-native';

import type { NetworkId } from '@/core/chain/networks';
import { fonts } from '@/theme';
import { useTokenPicture } from '@/wallet/tokenPicture';

import { EthMark } from './GemMark';

/**
 * The currency a watermark is for. A whole Token fits. With its id,
 * network and address, the picture found for a token the owner added is
 * used as the watermark (wallet/tokenIconState).
 */
export type CoinToken = {
  symbol: string;
  mark: string;
  id?: string;
  network?: NetworkId;
  address?: string | null;
  /** The owner prefers the letter to the picture. */
  noImage?: boolean;
};

type Props = {
  token: CoinToken;
  /** Diameter of the coin in points. */
  size: number;
  color?: string;
  /** Overall strength, 0 to 1. Around 0.16 on a coloured card. */
  opacity?: number;
  /** Without the ring: only the sign, for small round controls that are a circle themselves. */
  bare?: boolean;
};

/**
 * The currency's own sign as a large, faint coin: the mark behind the
 * amount on that currency's surfaces (its card, the confirm card, the
 * screen after sending) and controls (the send button, the buttons of the
 * send flow, the swipe knob). Ether's sign is the Ethereum mark, sharp
 * corners and all (EthMark). The gem of the app icon, with its rounded
 * corners (GemMark), is only for neutral controls, where no currency is
 * meant: sending JPYC must never look like sending ether, and a neutral
 * screen must not look as if it were about ether.
 *
 * A listed currency with a picture of its own (COINU's puppy) shows that
 * shape in the watermark's one colour, as the gem is. A token the owner added shows its own picture as the coin
 * when one was found, faint like the rest; otherwise its letter. An official logo (JPYC's symbol) is never the
 * watermark: its owner's rules forbid a faded logo and anything drawn over it, so the letter stays.
 */
export function CoinWatermark({ token, size, color = '#FFFFFF', opacity = 0.16, bare }: Props) {
  const picture = useTokenPicture(token);
  // Ether by its id where one is given: a token the owner added that calls itself ETH keeps its own letter.
  if (token.symbol === 'ETH' && (!token.id || token.id.endsWith(':ETH'))) {
    return <EthMark size={size} color={color} opacity={opacity} />;
  }
  if (picture?.listed) {
    // In a small round control it sits inside the circle, as the letter does.
    const side = bare ? size * 0.9 : size;
    return (
      <View aria-hidden pointerEvents="none" style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Image source={picture.shape} tintColor={color} style={{ width: side, height: side, opacity }} />
      </View>
    );
  }
  if (picture && !picture.official) {
    // A picture has its own colours, so it needs a little more strength than white on the colour to read as the same
    // faint coin; less of it in a small control, where an arrow or a label sits right on top.
    const strength = Math.min(0.5, opacity * (bare ? 1.35 : 1.7));
    // In a small round control it sits inside the circle, as the letter does.
    const side = bare ? size * 0.92 : size;
    return (
      <View aria-hidden pointerEvents="none" style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Image source={picture.source} style={{ width: side, height: side, borderRadius: side / 2, opacity: strength }} />
      </View>
    );
  }
  if (bare) {
    return (
      <View aria-hidden pointerEvents="none" style={{ width: size, height: size, opacity, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color, fontSize: size * 0.9, lineHeight: size * 1.02, fontFamily: fonts.display }}>{token.mark}</Text>
      </View>
    );
  }
  return (
    <View
      aria-hidden
      pointerEvents="none"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: size * 0.075,
        borderColor: color,
        opacity,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color, fontSize: size * 0.56, lineHeight: size * 0.68, fontFamily: fonts.display }}>{token.mark}</Text>
    </View>
  );
}
