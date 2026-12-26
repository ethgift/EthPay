import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useCarouselOffset } from '@/components/motion/Carousel';
import { Skeleton } from '@/components/motion/Skeleton';
import { EmptyState, Icon, TextField, useScreenFrame, useScreenScroll } from '@/components/ui';
import { GemMark } from '@/components/ui/GemMark';
import { formatAmount } from '@/core/tokens/amount';
import type { MajorBalances } from '@/core/tokens/majorBalances';
import { MAJOR_ICONS } from '@/core/tokens/majorIcons';
import { fromTrustWallet, MAJOR_SOURCE, searchMajor, type MajorToken } from '@/core/tokens/majorList';
import { t as tl } from '@/i18n';
import { alpha, colorOfHue, fonts, hueOfId, space, tokenFace, type TokenColor, useTheme } from '@/theme';

/** The colour of the last page of Home: a clear sky, the app's own, not any one token's. */
export const MAJOR_COLOR: TokenColor = colorOfHue(198);

/**
 * Rows drawn at first, and each time more are wanted (scrolled near the end of the list, or もっと見る pressed): a long
 * list is not drawn all at once (the owner's word of 2026-12-17: about 30, more as it is scrolled).
 */
export const MAJOR_PAGE_ROWS = 30;
/** Rows added each frame while the list is drawn: it shows at once, empty, and fills from the top. */
export const MAJOR_ROWS_PER_FRAME = 5;

/** The address on one line, its first and last characters: enough to tell it from another, the full one is on the next screen. */
const shortAddress = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

/**
 * A major token's picture, carried in the app (scripts/token-list.mjs), or the first letter of its ticker on a disc
 * of the colour its key gives. Nothing is fetched: looking at the list tells no server which tokens are there.
 */
export function MajorTokenIcon({ token, size = 44 }: { token: MajorToken; size?: number }) {
  const icon = MAJOR_ICONS[`${token.list}:${token.address.toLowerCase()}`];
  const disc = { width: size, height: size, borderRadius: size / 2 };
  if (icon) return <Image aria-hidden source={icon} style={[disc, { backgroundColor: '#FFFFFF' }]} />;
  const c = colorOfHue(hueOfId(token.key));
  return (
    <View
      aria-hidden
      style={[
        disc,
        {
          backgroundColor: c.main,
          alignItems: 'center',
          justifyContent: 'center',
        },
      ]}
    >
      <Text
        style={{
          color: c.on,
          fontFamily: fonts.numeric,
          fontSize: size * 0.42,
        }}
      >
        {Array.from(token.symbol)[0]?.toUpperCase() ?? '?'}
      </Text>
    </View>
  );
}

/**
 * One row of the list: picture, ticker, name, contract address and what the address holds of it (the owner's request
 * of 2026-12-16). The whole row adds the token: it goes to トークンの追加 with its address, where the contract is read
 * and checked as for one typed by hand.
 */
export const MajorTokenRow = memo(function MajorTokenRow({
  token,
  balance,
  onPick,
}: {
  token: MajorToken;
  balance: bigint | null | undefined;
  onPick: (token: MajorToken) => void;
}) {
  const t = useTheme();
  const held = !!balance && balance > 0n;
  const amount = balance === undefined || balance === null ? null : formatAmount(balance, token.decimals, 4);
  return (
    <Pressable
      accessibilityRole="button"
      // The address as it is shown, too: some tokens share their name (audit A4, C322).
      accessibilityLabel={`${tl('{symbol}（{name}）を追加する。残高 {amount}', {
        symbol: token.symbol,
        name: token.name,
        amount: amount ?? '—',
      })}\n${tl('アドレス {address}', { address: shortAddress(token.address) })}`}
      onPress={() => onPick(token)}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: t.colors.surface,
          boxShadow: t.shadows.soft,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <MajorTokenIcon token={token} />
      <View style={styles.words}>
        <Text style={[styles.symbol, { color: t.colors.ink }]} numberOfLines={1}>
          {token.symbol}
        </Text>
        <Text style={[styles.name, { color: t.colors.sub }]} numberOfLines={1}>
          {token.name}
        </Text>
        <Text style={[styles.address, { color: t.colors.sub }]} numberOfLines={1}>
          {shortAddress(token.address)}
        </Text>
      </View>
      <View style={styles.side}>
        <Text style={[t.type.num, styles.amount, { color: held ? t.colors.ink : t.colors.sub }]} numberOfLines={1}>
          {amount ?? '—'}
        </Text>
        <View style={[styles.add, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="plus" size={16} color={t.colors.accent} strokeWidth={2.8} />
        </View>
      </View>
    </Pressable>
  );
});

type ListProps = {
  /** The tokens to offer, in the order to show them (holdings first, majorList.holdingsFirst). */
  tokens: readonly MajorToken[];
  balances: MajorBalances | null;
  status: 'idle' | 'loading' | 'ok' | 'error';
  onRetry: () => void;
  onPick: (token: MajorToken) => void;
  /**
   * False while the list is drawn ahead of time and kept hidden (Home, beside the last currency card): it fills in,
   * but asks for no more rows.
   */
  active?: boolean;
};

/** Room between the bar of the screen and the search box pinned under it. */
const PIN_GAP = 8;

/**
 * The list with its search by ticker: the last page of Home and the first screen of トークンの追加. It shows at once
 * and its rows come in from the top, a few each frame; a long list draws its first rows, and more as it is scrolled
 * near its end (or もっと見る is pressed). The search box stays under the screen's bar as the rows scroll on, and
 * what is typed leaves only the tokens whose ticker starts with it (the owner, 2026-12-17).
 */
export function MajorTokenList({ tokens, balances, status, onRetry, onPick, active = true }: ListProps) {
  const t = useTheme();
  const [typed, setTyped] = useState('');
  const [rows, setRows] = useState(MAJOR_PAGE_ROWS);
  const found = useMemo(() => searchMajor(tokens, typed), [tokens, typed]);
  const target = Math.min(rows, found.length);
  const wanted = useMemo(() => found.slice(0, target), [found, target]);
  // The rows drawn so far, by key. Those wanted come in a few a frame; a row once drawn stays drawn, only hidden while
  // the search leaves it out, so typing or clearing the box draws none of them again.
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(() => new Set());
  const missing = useMemo(() => wanted.filter((m) => !drawn.has(m.key)), [wanted, drawn]);
  useEffect(() => {
    if (!missing.length) return;
    const frame = requestAnimationFrame(() =>
      setDrawn((d) => {
        const next = new Set(d);
        for (const m of missing.slice(0, MAJOR_ROWS_PER_FRAME)) next.add(m.key);
        return next;
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [missing]);
  const showing = useMemo(() => new Set(wanted.map((m) => m.key)), [wanted]);
  const left = found.length - target;
  const filling = missing.length > 0;

  // Scrolled near the end of what is drawn: draw more. Asked of the list's place on the screen as the screen scrolls.
  const box = useRef<ComponentRef<typeof View>>(null);
  const { height: screenHeight } = useWindowDimensions();
  const check = useRef(() => {});
  useLayoutEffect(() => {
    check.current = () => {
      if (!active || filling || left <= 0) return;
      box.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        if (h > 0 && y + h < screenHeight * 2) setRows((n) => n + MAJOR_PAGE_ROWS);
      });
    };
  });
  const checkNow = useCallback(() => check.current(), []);
  // Done filling (or just shown): the end may already be in sight.
  useEffect(() => {
    if (!filling) checkNow();
  }, [filling, active, checkNow]);
  const scroll = useScreenScroll();

  // The search box pinned under the screen's bar: moved down by as much as the screen has scrolled past the list's
  // top, never past the list's end. The list's place in the content is measured with the mark at the content's top,
  // so the scroll drops out of it.
  const frame = useScreenFrame();
  const top = useSharedValue(Number.MAX_SAFE_INTEGER);
  const room = useSharedValue(0);
  const fieldHeight = useSharedValue(0);
  const placing = useRef(() => {});
  useLayoutEffect(() => {
    placing.current = () => {
      const origin = frame?.origin.current;
      if (!origin || !box.current) return;
      origin.measureInWindow((_ox: number, oy: number) => {
        box.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
          top.set(y - oy);
          room.set(h);
        });
      });
    };
  });
  const place = useCallback(() => placing.current(), []);
  useEffect(() => {
    if (active) place();
  }, [active, place]);
  const pinTop = (frame?.pinTop ?? 0) + PIN_GAP;
  const pinned = useAnimatedStyle(() => {
    const by = scroll ? scroll.value + pinTop - top.value : 0;
    return { transform: [{ translateY: Math.max(0, Math.min(by, room.value - fieldHeight.value)) }] };
  });
  // While pinned, the screen's own ground fills the room up to the bar, so no row shows above it.
  const band = useAnimatedStyle(() => ({ opacity: scroll && scroll.value + pinTop - top.value > 0 ? 1 : 0 }));

  useAnimatedReaction(
    () => (scroll ? Math.floor(scroll.value / 120) : 0),
    (step, before) => {
      if (before !== null && step !== before) {
        scheduleOnRN(checkNow);
        scheduleOnRN(place);
      }
    },
  );
  // A read that has not come back shows a dash; one that failed for a token shows a dash too (it is left out).
  const balanceOf = (k: string) => (balances ? (balances[k] ?? (status === 'ok' ? null : undefined)) : undefined);

  return (
    <View ref={box} style={styles.list} onLayout={place}>
      <Animated.View style={[styles.pin, pinned]} onLayout={(e) => fieldHeight.set(e.nativeEvent.layout.height)}>
        <Animated.View pointerEvents="none" style={[styles.band, { backgroundColor: t.colors.bg }, band]} />
        <TextField
          label={tl('ティッカーで探す')}
          value={typed}
          onChangeText={(v) => {
            setTyped(v);
            setRows(MAJOR_PAGE_ROWS);
          }}
          autoCapitalize="characters"
          autoCorrect={false}
          // Tickers are Latin letters: a keyboard that types them as they are (a Japanese one made "u" into う).
          keyboardType={Platform.OS === 'ios' ? 'ascii-capable' : 'visible-password'}
          returnKeyType="search"
          trailing={<Icon name="search" size={22} color={t.colors.sub} />}
        />
      </Animated.View>
      {status === 'loading' && !balances ? (
        <Text style={[styles.state, { color: t.colors.sub }]}>{tl('残高を読んでいます…')}</Text>
      ) : status === 'error' ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <Text style={[styles.state, { color: t.colors.sub }]}>{tl('残高を読めませんでした　もう一度')}</Text>
        </Pressable>
      ) : null}
      {tokens.map((tok) =>
        drawn.has(tok.key) ? (
          <View key={tok.key} style={!showing.has(tok.key) && styles.gone}>
            <MajorTokenRow token={tok} balance={balanceOf(tok.key)} onPick={onPick} />
          </View>
        ) : null,
      )}
      {found.length === 0 ? (
        <EmptyState
          icon="search"
          text={
            typed.trim()
              ? tl('「{typed}」のトークンは一覧にありません', {
                  typed: typed.trim(),
                })
              : tl('一覧のトークンは、全部追加してあります')
          }
        />
      ) : null}
      {left > 0 && !filling ? (
        <Pressable accessibilityRole="button" onPress={() => setRows((n) => n + MAJOR_PAGE_ROWS)} style={styles.more} hitSlop={6}>
          <Text style={[styles.moreText, { color: t.colors.accent }]}>{tl('もっと見る（あと {n}）', { n: left })}</Text>
          <Icon name="chevronDown" size={18} color={t.colors.accent} strokeWidth={2.6} />
        </Pressable>
      ) : null}
      {tokens[0] && !fromTrustWallet(tokens[0].network) ? null : (
        <Text style={[styles.small, { color: t.colors.sub }]}>
          {tl('一覧は Trust Wallet の公開リスト（{source}）から、アプリと一緒に届きます。一覧にあることは、安全の保証ではありません。', {
            source: MAJOR_SOURCE.replace(/^github\.com\//, '').replace(/@(\w{7})\w*$/, '@$1'),
          })}
        </Text>
      )}
    </View>
  );
}

/**
 * The last page of Home's cards: the major tokens not added yet, in the sky of the app rather than a token's colour.
 * The first few pictures of the list stand fanned out at the top (holdings first); the gem of the app drifts behind
 * as a token's coin does on its card. Memoised, as a currency's card is.
 */
export const MajorListCard = memo(function MajorListCard({ tokens, held }: { tokens: readonly MajorToken[]; held: number | null }) {
  const t = useTheme();
  const face = tokenFace(MAJOR_COLOR);
  const offset = useCarouselOffset();
  const fan = tokens.slice(0, 5);
  const gemStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset ? offset.value * 70 : 0 }, { rotateZ: `${offset ? offset.value * -8 : 0}deg` }],
  }));
  return (
    <View
      style={[
        styles.card,
        {
          backgroundImage: face.gradient,
          boxShadow: t.scheme === 'dark' ? t.shadows.none : face.glow,
        },
      ]}
      accessible
      accessibilityLabel={`${tl('主なトークン')} ${tl('まだ追加していない {n} 種類', { n: tokens.length })}${held ? ` ${tl('残高のあるもの {n}', { n: held })}` : ''}`}
    >
      <View style={styles.clip}>
        <Animated.View style={[styles.gem, gemStyle]}>
          <GemMark size={230} color={face.sign.color} opacity={face.sign.card} />
        </Animated.View>
      </View>
      <View style={styles.fan}>
        {fan.map((tok, i) => (
          <View
            key={tok.key}
            style={[
              styles.fanItem,
              {
                marginLeft: i ? -14 : 0,
                zIndex: fan.length - i,
                borderColor: alpha('#FFFFFF', 0.9),
              },
            ]}
          >
            <MajorTokenIcon token={tok} size={40} />
          </View>
        ))}
      </View>
      <View style={styles.bottom}>
        <Text style={[styles.title, { color: face.on }]}>{tl('主なトークン')}</Text>
        <Text style={[styles.note, { color: face.on }]}>{tl('まだ追加していない {n} 種類', { n: tokens.length })}</Text>
        {held === null ? (
          <Skeleton width={120} height={30} radius={15} />
        ) : held > 0 ? (
          <View style={[styles.chip, { backgroundColor: t.colors.surface }]}>
            <Text style={[styles.chipText, { color: t.colors.accent }]}>{tl('残高のあるもの {n}', { n: held })}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 84,
    borderRadius: 26,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  words: { flex: 1, gap: 1 },
  symbol: { fontSize: 17, fontWeight: '800' },
  name: { fontSize: 13, fontWeight: '700' },
  address: {
    fontSize: 12,
    fontFamily: fonts.numeric,
    letterSpacing: 0.2,
    opacity: 0.85,
  },
  side: { alignItems: 'flex-end', gap: 6, maxWidth: '42%' },
  amount: { fontSize: 16 },
  add: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: { gap: 12 },
  // Over the rows that scroll under it.
  pin: { zIndex: 1 },
  band: { position: 'absolute', top: -PIN_GAP - 6, bottom: '50%', left: -space.screen, right: -space.screen },
  gone: { display: 'none' },
  state: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  retry: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  more: {
    alignSelf: 'center',
    minHeight: 44,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  moreText: { fontSize: 16, fontWeight: '800' },
  small: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 18,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  card: { flex: 1, borderRadius: 36, padding: 24 },
  clip: {
    position: 'absolute',
    inset: 0,
    borderRadius: 36,
    overflow: 'hidden',
  },
  gem: { position: 'absolute', right: -40, top: 10 },
  fan: { flexDirection: 'row' },
  fanItem: { borderRadius: 22, borderWidth: 2 },
  bottom: { marginTop: 'auto', gap: 6 },
  title: { fontSize: 30, fontWeight: '900', letterSpacing: 0.2 },
  note: { fontSize: 16, fontWeight: '700', opacity: 0.92 },
  chip: {
    alignSelf: 'flex-start',
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 15,
    justifyContent: 'center',
  },
  chipText: { fontSize: 15, fontWeight: '800' },
});
