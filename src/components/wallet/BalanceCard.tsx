import { memo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { AnimatedNumber } from '@/components/motion/AnimatedNumber';
import { useCarouselOffset } from '@/components/motion/Carousel';
import { Skeleton } from '@/components/motion/Skeleton';
import { CoinWatermark } from '@/components/ui/CoinWatermark';
import { EthMark } from '@/components/ui/GemMark';
import { formatAmount } from '@/core/tokens/amount';
import { cardLine, isEther, type Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { alpha, edgeOn, fonts, tokenColor, tokenFace, useTheme } from '@/theme';
import { useTokenPicture } from '@/wallet/tokenPicture';

import { OWN_PICTURE } from './TokenMark';

type Props = {
  token: Token;
  /** null while the first balance is loading, or when it could not be read and there is no number from before (`stale`). */
  balance: bigint | null;
  /** The last read got no answer for it: the last saved number is shown, or 「—」 when there is none (audit A4-L38). */
  stale?: boolean;
  /**
   * Not enough of the network currency left to pay a fee (its card only). The red 「手数料が足りません」 stands in
   * place of the card's line while some of it is left; a card with none at all keeps its line, which for Ether says
   * what it is needed for (the owner, 2026-12-17: a new wallet does not open on a red warning).
   */
  lowFee?: boolean;
};

/**
 * One currency card on Home, in that currency's colour, with the currency's
 * own sign as a large faint coin behind the amount. The coin drifts as the
 * cards are swiped (parallax); the amount counts to its new value when it
 * changes. Memoised: Home's other cards are not drawn again when one changes.
 */
export const BalanceCard = memo(function BalanceCard({ token, balance, stale, lowFee }: Props) {
  const t = useTheme();
  const c = tokenColor(token);
  // A listed currency's own picture, or the one found for a token the owner added unless they chose the letter.
  const picture = useTokenPicture(token);
  const offset = useCarouselOffset();
  const max = token.address ? 2 : 4;
  const label = balance !== null ? formatAmount(balance, token.decimals, max) : stale ? '—' : tl('読み込み中');
  const face = tokenFace(c);
  const short = !!lowFee && balance !== null && balance > 0n;
  const pale = alpha(face.patch.color, face.patch.opacity);

  const markStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset ? offset.value * 70 : 0 }, { rotateZ: `${offset ? offset.value * -8 : 0}deg` }],
  }));

  return (
    <View
      testID="balance-card"
      style={[styles.card, { backgroundImage: face.gradient, boxShadow: t.scheme === 'dark' ? t.shadows.none : face.glow }]}
    >
      <View style={styles.clip}>
        {/* The currency's own sign as a large faint coin behind the amount. It drifts and tilts a
            little as the cards are swiped. */}
        <Animated.View style={[styles.coin, markStyle]}>
          <CoinWatermark token={token} size={248} color={face.sign.color} opacity={face.sign.card} />
        </Animated.View>
      </View>
      {edgeOn(t.scheme, face.edge) ? <View pointerEvents="none" style={[styles.edge, { borderColor: face.edge }]} /> : null}
      {/* The symbol and the amount, read as one. The line under them is apart: a screen reader reaches it on its own,
          and it can be tapped open. */}
      <View
        style={styles.summary}
        accessible
        accessibilityLabel={`${token.symbol} ${label}${stale ? ` ${tl('更新できませんでした')}` : ''}${short ? ` ${tl('手数料が足りません')}` : ''}`}
      >
        <View style={[styles.head, picture?.official ? styles.headOfficial : null]}>
          {picture?.listed ? (
            // The app's own picture has no background: it gets room, on the same pale circle as the letter. On black it
            // needs no circle. The key: Android kept a square where a clear circle turned into a filled one.
            <View key={c.sign ? 'bare' : 'disc'} style={[styles.ico, { backgroundColor: c.sign ? 'transparent' : pale }]}>
              <Image source={picture.source} style={{ width: 38 * OWN_PICTURE, height: 38 * OWN_PICTURE }} />
            </View>
          ) : picture?.official ? (
            // An official logo stands whole and alone, with no circle of ours, in its colour version on every card. Its
            // place (38) holds it 36.4 high, over the 28 JPYC's guideline asks for; the card's padding (24) and the wider
            // gap to the name (headOfficial) give it the clear space of half its height all round.
            <Image testID="official-logo" source={picture.official.source} style={styles.ico} />
          ) : picture ? (
            // On the same pale circle as the letter, so a picture with no background of its own sits on the card's colour.
            <Image source={picture.source} style={[styles.ico, { backgroundColor: pale }]} />
          ) : isEther(token) ? (
            // Ethereum's mark, as in the round mark elsewhere: the letter Ξ reads as three plain bars.
            <View style={[styles.ico, { backgroundColor: pale }]}>
              <EthMark size={23} color={face.on} />
            </View>
          ) : (
            <View style={[styles.ico, { backgroundColor: pale }]}>
              <Text style={[styles.icoText, { color: face.on }]}>{token.mark}</Text>
            </View>
          )}
          <Text style={[styles.name, { color: face.on }]}>{token.symbol}</Text>
        </View>
        <View style={styles.bottom}>
          {balance === null ? (
            stale ? (
              // Not 0, and no longer being read: 「—」, as the list of major tokens has it.
              <Text style={[t.type.amount, { color: face.on }, styles.stale]}>—</Text>
            ) : (
              <Skeleton width={180} height={56} radius={16} />
            )
          ) : (
            <AnimatedNumber value={balance} decimals={token.decimals} maxFraction={max} style={[t.type.amount, { color: face.on }, stale && styles.stale]} />
          )}
          {short ? (
            <View style={[styles.warn, { backgroundColor: t.colors.surface }]}>
              <Text style={[styles.warnText, { color: t.colors.danger }]}>{tl('手数料が足りません')}</Text>
            </View>
          ) : null}
        </View>
      </View>
      {/* The owner's note for the token (its name until they write one), not the app's 追加したトークン. */}
      {short ? null : <CardNote text={cardLine(token)} color={face.on} />}
    </View>
  );
});

/**
 * The line under the amount, on every token's card: one line in every language, ending in … where the card is too
 * narrow for it, and a tap opens it whole, on as many lines as it takes; another tap folds it again (the owner,
 * 2026-12-17). The card grows no taller: the amount moves up to make room. Whether the line is cut short is read off two
 * copies out of sight, one held to a line and one whole: the whole one is taller only when the text needs more than a
 * line. Their heights are read the same way on Android, iOS and the web, and follow the phone's text size. A line that
 * fits is plain text, not a button.
 */
function CardNote({ text, color }: { text: string; color: string }) {
  const [oneLine, setOneLine] = useState(0);
  const [whole, setWhole] = useState(0);
  const cut = oneLine > 0 && whole > oneLine * 1.4;
  const [open, setOpen] = useState(false);
  // Another line (a note written, the language changed) starts folded.
  const [shown, setShown] = useState(text);
  if (shown !== text) {
    setShown(text);
    setOpen(false);
  }
  const line = (
    <Text style={[styles.note, { color }]} numberOfLines={cut && open ? 0 : 1} ellipsizeMode="tail">
      {text}
    </Text>
  );
  return (
    <View style={styles.noteBox}>
      <View pointerEvents="none" style={styles.measure} aria-hidden importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text testID="card-note-one-line" style={styles.note} numberOfLines={1} onLayout={(e) => setOneLine(e.nativeEvent.layout.height)}>
          {text}
        </Text>
        <Text testID="card-note-whole" style={styles.note} onLayout={(e) => setWhole(e.nativeEvent.layout.height)}>
          {text}
        </Text>
      </View>
      {cut ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={text}
          aria-expanded={open}
          onPress={() => setOpen((o) => !o)}
          hitSlop={{ top: 6, bottom: 10 }}
          style={({ pressed }) => pressed && styles.pressed}
        >
          {line}
        </Pressable>
      ) : (
        line
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, borderRadius: 36, padding: 24 },
  clip: { position: 'absolute', inset: 0, borderRadius: 36, overflow: 'hidden' },
  edge: { position: 'absolute', inset: 0, borderRadius: 36, borderWidth: 1 },
  coin: { position: 'absolute', right: -54, top: 22 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // JPYC's guideline (§4): nothing within half the symbol's height of it. 18 from its place is 18.8 from its disc.
  headOfficial: { gap: 18 },
  ico: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  icoText: { fontSize: 17, fontFamily: fonts.numeric },
  name: { fontSize: 20, fontFamily: fonts.numeric, letterSpacing: 0.3 },
  summary: { flexGrow: 1 },
  bottom: { marginTop: 'auto', gap: 6 },
  stale: { opacity: 0.55 },
  note: { fontSize: 16, lineHeight: 22, fontWeight: '700', opacity: 0.92 },
  noteBox: { marginTop: 6 },
  // Out of sight, as wide as the line: only the two copies' heights are read.
  measure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  pressed: { opacity: 0.6 },
  warn: { alignSelf: 'flex-start', height: 30, paddingHorizontal: 12, borderRadius: 15, justifyContent: 'center' },
  warnText: { fontSize: 15, fontWeight: '800' },
});
