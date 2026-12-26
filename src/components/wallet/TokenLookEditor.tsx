import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { Switch, TextField } from '@/components/ui';
import { CoinWatermark } from '@/components/ui/CoinWatermark';
import type { NetworkId } from '@/core/chain/networks';
import { cleanMark, defaultMark, type TokenLook } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { alpha, colorOfHue, edgeOn, fonts, TOKEN_PALETTE, tokenColor, tokenColourName, tokenFace, tokenGradient, useTheme } from '@/theme';
import { listedPicture, officialLogo, officialSize, useAddedPicture } from '@/wallet/tokenPicture';

import { OWN_PICTURE } from './TokenMark';

/** The look as it is being chosen: what was typed for the letter, the hue picked (none: the app's own), and letter over picture. */
export type LookDraft = { mark: string; hue?: number; noImage?: boolean };

type Props = {
  token: { id: string; symbol: string; network?: NetworkId; address?: string | null };
  look: LookDraft;
  onChange: (look: LookDraft) => void;
  /** The letter the token has when none is typed. A listed currency has its own sign (¥ for JPYC); otherwise the first of the symbol. */
  ownMark?: string;
};

/** The editor's starting point for a token: the letter shows empty while it is the app's own, so the field can say what that is. */
export function lookOf(token: { symbol: string; mark: string; hue?: number; noImage?: boolean }, ownMark: string = defaultMark(token.symbol)): LookDraft {
  return { mark: token.mark === ownMark ? '' : token.mark, hue: token.hue, noImage: token.noImage === true };
}

/** The look to save from what the editor holds. An empty letter goes back to the app's own. */
export function lookToSave(look: LookDraft): TokenLook {
  return { mark: look.mark, hue: look.hue, noImage: look.noImage === true };
}

/**
 * JPYC's symbol in its places here, as large as the guideline's clear space allows (officialSize): on the card, a 52
 * place with 14 to the name (and 20 to the card's edge); in the choice row, a 36 place with 12 to the words.
 */
const CARD_OFFICIAL = officialSize(52, 14);
const CHOICE_OFFICIAL = officialSize(36, 12);

/**
 * 7-8 ② / 7-9 編集: how a token looks. On top, the token as it will look
 * on the wallet screen: its card in small, with its sign large and faint
 * behind. Under it:
 *
 * - its picture, when it has one (the app's own for a listed currency
 *   like COINU; for a token the owner added, the copy the app carries of a
 *   major token's, or the one found on the public list), with a switch to use the letter instead. The picture
 *   is used unless the owner says otherwise;
 * - the letter (one or two characters; left empty, the app's own). Only
 *   while no picture is used: with a picture, the letter shows nowhere;
 * - the colours, twenty-four in four rows: the app's own for this token
 *   first, then bright hues, a few light and a few deep tones, black
 *   and a grey.
 *
 * For any token but a network's own currency.
 */
export function TokenLookEditor({ token, look, onChange, ownMark = defaultMark(token.symbol) }: Props) {
  const t = useTheme();
  const listed = listedPicture(token);
  // A listed currency's official logo (JPYC's symbol): shown whole and alone, as everywhere.
  const official = officialLogo(token);
  const found = useAddedPicture(token);
  const pictured = (!!listed || !!official || !!found) && !look.noImage;
  const mark = cleanMark(look.mark, token.symbol, ownMark);
  // With the picture or without it, as chosen here: black takes its hairline from the picture's colour.
  const c = tokenColor({ id: token.id, symbol: token.symbol, hue: look.hue, noImage: look.noImage });
  const face = tokenFace(c);
  const pale = alpha(face.patch.color, face.patch.opacity);
  // The app's own colour first: a listed currency's (JPYC blue), or the one made from an added token's id.
  const auto = tokenColor({ id: token.id, symbol: token.symbol, noImage: look.noImage });
  // Then the palette: always the same twenty-three, so the grid is four full rows.
  const hues: (number | undefined)[] = [undefined, ...TOKEN_PALETTE];
  const shown = { id: token.id, symbol: token.symbol, mark, network: token.network, address: token.address, noImage: look.noImage };

  return (
    <View style={{ gap: 16 }}>
      <View style={[styles.card, { backgroundImage: face.gradient }]} aria-hidden>
        {/* As on the wallet screen's card: the sign large and faint behind, the picture or the letter in a small circle. */}
        <View style={styles.coin}>
          <CoinWatermark token={shown} size={132} color={face.sign.color} opacity={face.sign.card} />
        </View>
        {edgeOn(t.scheme, face.edge) ? <View pointerEvents="none" style={[styles.edge, { borderColor: face.edge }]} /> : null}
        {pictured && listed ? (
          // Keys: each kind is drawn afresh. Android kept a square where a clear circle turned into a filled one.
          <View key={c.sign ? 'logo-bare' : 'logo'} style={[styles.ico, { backgroundColor: c.sign ? 'transparent' : pale }]}>
            <Image source={listed.source} style={{ width: 52 * OWN_PICTURE, height: 52 * OWN_PICTURE }} />
          </View>
        ) : pictured && official ? (
          <View key="official" style={styles.ico}>
            <Image testID="official-logo" source={official.source} style={{ width: CARD_OFFICIAL, height: CARD_OFFICIAL }} />
          </View>
        ) : pictured && found ? (
          <Image key="found" source={found} style={[styles.ico, { backgroundColor: pale }]} />
        ) : (
          <View key="letter" style={[styles.ico, { backgroundColor: pale }]}>
            <Text style={[styles.icoText, { color: face.on }]}>{mark}</Text>
          </View>
        )}
        <Text style={[styles.symbol, { color: face.on }]} numberOfLines={1}>
          {token.symbol}
        </Text>
      </View>
      {listed || official || found ? (
        <View style={[styles.choice, { backgroundColor: t.colors.surface }]}>
          {official ? (
            <View style={[styles.found, styles.centre]}>
              <Image testID="official-logo-choice" source={official.source} style={{ width: CHOICE_OFFICIAL, height: CHOICE_OFFICIAL }} />
            </View>
          ) : listed ? (
            <View style={[styles.found, { backgroundColor: c.main, alignItems: 'center', justifyContent: 'center' }]}>
              <Image source={listed.source} style={{ width: 36 * OWN_PICTURE, height: 36 * OWN_PICTURE }} />
            </View>
          ) : (
            <Image source={found ?? undefined} style={[styles.found, { backgroundColor: c.main }]} />
          )}
          <Text style={[styles.choiceText, { color: t.colors.ink }]}>{listed || official ? tl('ロゴを使う') : tl('見つかった画像を使う')}</Text>
          <Switch
            value={!look.noImage}
            onValueChange={(use) => onChange({ ...look, noImage: !use })}
            accessibilityLabel={listed || official ? tl('ロゴを使う') : tl('見つかった画像を使う')}
          />
        </View>
      ) : null}
      {pictured ? null : (
        <TextField
          label={tl('アイコンの文字（空なら {mark}）', { mark: ownMark })}
          value={look.mark}
          maxLength={4}
          autoCapitalize="characters"
          autoCorrect={false}
          onChangeText={(text) => onChange({ ...look, mark: text })}
        />
      )}
      <View style={styles.colors} role="radiogroup" aria-label={tl('色')}>
        {hues.map((h) => {
          const on = h === look.hue;
          const hc = h === undefined ? auto : colorOfHue(h);
          // A black one gets its hairline, to be seen on the dark sheet.
          const edge = edgeOn(t.scheme, tokenFace(hc).edge);
          return (
            <Pressable
              key={h ?? 'own'}
              role="radio"
              aria-checked={on}
              accessibilityLabel={h === undefined ? tl('おまかせの色') : tokenColourName(h)}
              onPress={() => {
                haptic.select();
                onChange({ ...look, hue: h });
              }}
              style={[
                styles.color,
                { backgroundImage: tokenGradient(hc), boxShadow: on ? `0 0 0 3px ${t.colors.bg}, 0 0 0 5px ${t.colors.accent}` : 'none' },
                edge ? { borderWidth: 1, borderColor: edge } : null,
              ]}
            >
              {h === undefined ? <Text style={[styles.auto, { color: hc.on }]}>{tl('自動')}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { height: 104, borderRadius: 28, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14, overflow: 'hidden' },
  coin: { position: 'absolute', right: -22, top: -14 },
  edge: { position: 'absolute', inset: 0, borderRadius: 28, borderWidth: 1 },
  ico: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  icoText: { fontSize: 22, fontFamily: fonts.numeric },
  symbol: { flex: 1, fontSize: 24, fontWeight: '800' },
  choice: { minHeight: 64, borderRadius: 22, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  found: { width: 36, height: 36, borderRadius: 18 },
  centre: { alignItems: 'center', justifyContent: 'center' },
  choiceText: { flex: 1, fontSize: 16, fontWeight: '800' },
  // Six in a row on most phones: twenty-four colours in four rows.
  colors: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center' },
  color: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  auto: { fontSize: 11, fontWeight: '800' },
});
