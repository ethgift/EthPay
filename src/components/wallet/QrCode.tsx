import createQr from 'qrcode-generator';
import { useMemo } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { FlowGem } from '@/components/ui/FlowGem';
import { EthMark } from '@/components/ui/GemMark';
import { isEther } from '@/core/tokens/registry';
import { fonts, tokenColor, tokenGlow, tokenGradient, useTheme, type TokenColor } from '@/theme';
import { OFFICIAL_MIN_SIZE, useTokenPicture } from '@/wallet/tokenPicture';

import type { MarkedToken } from './TokenMark';

type Props = {
  value: string;
  /** Width of the white square, in px. */
  size?: number;
  /** The currency, for a QR that asks for one: its mark stands in the middle. Without one, the app's gem does. */
  token?: MarkedToken;
  /** The currency's colour: the frame and the mark take it. */
  color?: TokenColor;
};

/** The gem's height in the middle, in px. */
const GEM = 40;

/**
 * The longest text that error correction "Q" puts in 33 squares a side, the fewest of any QR here: an address alone
 * (受け取る with no amount). Those lie in two parts, and "Q" mends 13 of the 50 codewords of each. The middle, as wide on a
 * small QR as on a large one, spoils up to 14 where the QR is 216 wide: with JPYC's mark no reader could read the code of
 * about every second address, with another mark of every fourth (found 2026-12-24). With "H" it is 37 squares a side in
 * four parts, and the middle spoils at most 9 codewords of the 11 that are mended. A longer text keeps "Q": it has room
 * to spare, and "H" would only make its squares smaller.
 */
const SHORT = 46;

/**
 * A QR the app shows: black modules on white inside a frame in the currency's
 * colour. What stands in the middle says what the QR is for (the owner's
 * decisions of 2026-12-11): a QR that asks for one currency carries that
 * currency's mark and nothing of the app's, so that it cannot be taken for
 * another currency's; a QR with no currency (joining a shop) carries the
 * app's gem alone, its colours flowing. Error correction "Q", or "H" for a
 * short text (SHORT), leaves room for either. Always dark on white so any
 * camera can read it.
 */
export function QrCode({ value, size = 280, token, color }: Props) {
  const t = useTheme();
  const { d, n } = useMemo(() => {
    const qr = createQr(0, value.length > SHORT ? 'Q' : 'H');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let path = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c} ${r}h1v1h-1z`;
    }
    return { d: path, n: count };
  }, [value]);
  const c = color ?? tokenColor(null);
  const quiet = 2;
  const inner = size - 40;

  return (
    <View style={[styles.frame, { backgroundImage: tokenGradient(c), boxShadow: t.scheme === 'dark' ? t.shadows.none : tokenGlow(c) }]}>
      <View style={[styles.white, { width: size, height: size }]}>
        <Svg width={inner} height={inner} viewBox={`${-quiet} ${-quiet} ${n + quiet * 2} ${n + quiet * 2}`}>
          <Path d={d} fill="#000000" />
        </Svg>
        {token ? (
          <Mark token={token} color={c} />
        ) : (
          // A white disc clears the middle; the gem stands in it alone, as on the lock screen.
          <View testID="qr-middle" style={styles.middle}>
            <FlowGem testID="qr-gem" height={GEM} />
          </View>
        )}
      </View>
    </View>
  );
}

/**
 * The currency's mark on a tile of its colour, as TokenMark draws it on a disc: the app's own picture with room
 * round it, Ethereum's mark for ether (not the letter Ξ, three bars in most fonts), a found picture filling the
 * tile, or the letter. An official logo (JPYC's symbol) stands in its colour version on a white tile, whole and
 * alone: the tile's white is its clear space among the code's squares. JPYC's guideline (v1.1 §4, §5) asks for clear
 * space of half the symbol's height all round and at least 28 high; the tile cannot grow without hiding more of the
 * code than its error correction is meant to cover, so the symbol is drawn at 28 (OFFICIAL_MIN_SIZE) in the same
 * 60 tile: 16 of white on each side, more than the 14 asked, and the tile's corners are rounded only a little
 * (`markOfficial`), so that no square of the code comes into the clear space's corners either.
 */
function Mark({ token, color }: { token: MarkedToken; color: TokenColor }) {
  const picture = useTokenPicture(token);
  return (
    <View testID="qr-mark" style={[styles.mark, picture?.official ? styles.markOfficial : { backgroundColor: color.main }]}>
      {picture?.official ? (
        <Image testID="official-logo" source={picture.official.source} style={styles.official} />
      ) : picture?.listed ? (
        <Image source={picture.source} style={styles.own} />
      ) : isEther(token) ? (
        <EthMark size={30} color={color.on} />
      ) : picture ? (
        <Image source={picture.source} style={styles.found} />
      ) : (
        <Text style={[styles.markText, { color: color.on }]}>{token.mark ?? token.symbol.slice(0, 1).toUpperCase()}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { alignSelf: 'center', padding: 6, borderRadius: 44 },
  white: { borderRadius: 38, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  mark: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 20,
    borderWidth: 5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: { fontSize: 24, fontFamily: fonts.numeric },
  own: { width: 42, height: 42 },
  found: { width: 50, height: 50, borderRadius: 15 },
  official: { width: OFFICIAL_MIN_SIZE, height: OFFICIAL_MIN_SIZE },
  // The symbol's clear space is a square (half its height beyond its disc): it reaches within 1.9 of the tile's edge,
  // so a corner rounded more than 6.5 would let the code's squares into it.
  markOfficial: { backgroundColor: '#FFFFFF', borderRadius: 6 },
  // The gem's disc is as wide as the currency's tile and hides less of the code (it has no corners).
  middle: { position: 'absolute', width: 60, height: 60, borderRadius: 30, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
});
