import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from 'react-native-reanimated';

import { FlowFill } from '@/components/motion/FlowFill';
import { PressableScale } from '@/components/motion/PressableScale';
import { useBeat } from '@/components/motion/useBeat';
import { Icon, type IconName } from '@/components/ui';
import { midAddress } from '@/core/accounts/addressText';
import { stateLabel, type TxRecord } from '@/core/activity/activity';
import { msg, t as tl } from '@/i18n';
import { alpha, gemFlow, useTheme } from '@/theme';

type Props = {
  record: TxRecord;
  /** The transaction's page on the network's explorer, when it has been sent and the network has one. */
  link: string | null;
  onLink: (url: string) => void;
  /** Tapping the row itself: for one still in progress, what can be done about it. */
  onPress?: () => void;
  /** A finished one, in the moment it ends, still among the ones in progress: filled with the colour of how it ended. */
  ended?: boolean;
  /** Lit for a few seconds: the one a notice led to. */
  lit?: boolean;
  /** On a screen's own background, not in a sheet: a finished row is then a white card, or it could not be told from what is behind it. */
  onScreen?: boolean;
};

const two = (n: number) => String(n).padStart(2, '0');
/** The time of day, as on a clock. */
export const clock = (at: number) => {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

export { stateLabel };

/** One of the earlier iPhone's whose number is used: whether it arrived is not known here (audit C308). */
const OLD_PHONE = msg('前のスマホの取引です。届いたかどうかは、エクスプローラーで確かめてください。');

/**
 * 3-1 ブラウザのウォレット — one transaction in the lists of the wallet
 * sheet: the function called, the site that asked, the time, the way to
 * its page on the explorer, and the account's number for it.
 *
 * One that is out (発信済) is filled with the gem's colours, flowing, and
 * the fill swells and shrinks a little under the words: it is moving. One that waits in the app (発信待ち) is a still, pale row
 * with a dashed edge and an hourglass, and has no link: there is nothing
 * out there to look at yet. A finished one is a quiet row with a mark for
 * how it ended.
 */
export function TxRow({ record: r, link, onLink, onPress, ended, lit, onScreen }: Props) {
  const t = useTheme();
  const out = r.state === 'sent';
  const waiting = r.state === 'waiting';
  // In the moment it ends: one colour for how it ended, with white words, as the flowing one had.
  const closing = !!ended && !out && !waiting;
  const filled = out || closing;
  const endFill = r.state === 'done' ? t.colors.ok : r.state === 'failed' ? t.colors.danger : t.colors.sub;
  const ink = filled ? gemFlow.on : waiting ? t.colors.sub : t.colors.ink;
  const sub = filled ? gemFlow.on : t.colors.sub;
  const tag: { icon?: IconName; bg: string; fg: string } = filled
    ? { icon: closing ? (r.state === 'done' ? 'check' : r.state === 'failed' ? 'close' : undefined) : undefined, bg: 'rgba(255,255,255,0.24)', fg: gemFlow.on }
    : waiting
      ? { icon: 'hourglass', bg: t.colors.raise, fg: t.colors.sub }
      : r.state === 'done'
        ? { icon: 'check', bg: t.colors.okSoft, fg: t.colors.ok }
        : r.state === 'failed'
          ? { icon: 'close', bg: t.colors.dangerSoft, fg: t.colors.danger }
          : { bg: t.colors.raise, fg: t.colors.sub };
  const label = stateLabel(r);
  // A 「手数料はお店」 payment (audit A4-I86): the shop where a site would be, and a line saying whose fee it was.
  const site = r.shop ? (r.shop.name ?? midAddress(r.shop.to)) : (r.site ?? 'EthPay');
  const body = (
    <>
      {out ? <OutFill /> : null}
      <View style={styles.line}>
        {/* A name in Japanese (送金) is not in the Latin face: it takes the system's, at the same weight. */}
        <Text style={[/^[\x20-\x7e]*$/.test(r.fn) ? t.type.num : styles.word, styles.fn, { color: ink }]} numberOfLines={1}>
          {tl(r.fn)}
        </Text>
        <Text style={[t.type.num, styles.small, { color: sub }]}>{clock(r.at)}</Text>
        {link ? (
          <Pressable accessibilityRole="link" accessibilityLabel={tl('{name} をエクスプローラーで見る', { name: tl(r.fn) })} hitSlop={10} onPress={() => onLink(link)} style={styles.link}>
            <Icon name="external" size={18} color={filled ? gemFlow.on : t.colors.accent} strokeWidth={2.4} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.line}>
        {/* Its end, which says whose site it is, is never cut (audit M4, A4-L13). */}
        <Text style={[styles.site, { color: sub }]} numberOfLines={1} ellipsizeMode="head">
          {site}
        </Text>
        <View style={[styles.tag, { backgroundColor: tag.bg }]}>
          {tag.icon ? <Icon name={tag.icon} size={12} color={tag.fg} strokeWidth={2.8} /> : null}
          <Text style={[styles.tagText, { color: tag.fg }]}>{label}</Text>
        </View>
        {r.nonce !== undefined ? <Text style={[t.type.num, styles.small, { color: sub }]}>#{r.nonce}</Text> : null}
      </View>
      {r.shop ? <Text style={[styles.site, styles.mark, { color: sub }]}>{tl('手数料はお店')}</Text> : null}
      {r.oldPhone ? <Text style={[styles.site, styles.mark, { color: sub }]}>{tl(OLD_PHONE)}</Text> : null}
      {lit ? <Lit /> : null}
    </>
  );
  const box = [styles.row, out ? null : closing ? { backgroundColor: endFill } : waiting ? { backgroundColor: t.colors.surface, borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: t.colors.mute } : onScreen ? { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft } : { backgroundColor: t.colors.bg }];
  const name = r.shop ? `${tl(r.fn)} ${tl('手数料はお店')}` : r.oldPhone ? `${tl(r.fn)} ${tl(OLD_PHONE)}` : tl(r.fn);
  const spoken =
    r.nonce !== undefined
      ? tl('{name}、{site}、{time}、番号 {nonce}、{state}', { name, site, time: clock(r.at), nonce: r.nonce, state: label })
      : tl('{name}、{site}、{time}、{state}', { name, site, time: clock(r.at), state: label });
  if (!onPress) {
    return (
      <View testID={`tx-${r.id}`} accessible accessibilityLabel={spoken} style={box}>
        {body}
      </View>
    );
  }
  return (
    <PressableScale testID={`tx-${r.id}`} accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint={tl('できることを出す')} onPress={onPress} style={box}>
      {body}
    </PressableScale>
  );
}

/** How far each edge of the fill of a row that is out moves, out and in, in points: a few percent of its size. */
const SWELL = 1;

/**
 * The fill of a row that is out: the gem's colours, flowing, in a shape that grows and shrinks by the same little at
 * every edge, in the beat of the count on the browser bar's gem. It lies under the row's words, which do not move.
 */
function OutFill() {
  const beat = useBeat();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // By the same distance at every edge, not the same share: a wide, low shape scaled evenly would only move at its ends.
  const swell = useAnimatedStyle(() =>
    size ? { transform: [{ scaleX: 1 + (2 * SWELL * beat.value) / size.width }, { scaleY: 1 + (2 * SWELL * beat.value) / size.height }] } : {},
  );
  return (
    <Animated.View
      testID="out-fill"
      pointerEvents="none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0 && (size?.width !== width || size.height !== height)) setSize({ width, height });
      }}
      style={[StyleSheet.absoluteFill, styles.clip, swell]}
    >
      <FlowFill flow={gemFlow} period={3600} />
    </Animated.View>
  );
}

/**
 * A ring around the row a notice led to, in the app's blue, breathing, with a faint wash of the same over the row.
 * It comes and goes softly; how long it stays is its owner's affair (txNotice: a few seconds).
 */
function Lit() {
  const t = useTheme();
  const beat = useBeat(1100);
  const glow = useAnimatedStyle(() => ({ opacity: 0.72 + 0.28 * beat.value }));
  return (
    <Animated.View testID="lit-ring" pointerEvents="none" entering={FadeIn.duration(220)} exiting={FadeOut.duration(500)} style={styles.lit}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.litRing, { borderColor: t.colors.accent, backgroundColor: alpha(t.colors.accent, 0.1), boxShadow: `0 0 12px ${alpha(t.colors.accent, 0.5)}` }, glow]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { borderRadius: 18, paddingVertical: 9, paddingHorizontal: 14, gap: 3, minHeight: 58, justifyContent: 'center' },
  clip: { borderRadius: 18, overflow: 'hidden' },
  lit: { position: 'absolute', top: -3, bottom: -3, left: -3, right: -3 },
  litRing: { borderRadius: 21, borderWidth: 2.5 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fn: { flex: 1, fontSize: 16 },
  word: { fontWeight: '800' },
  small: { fontSize: 13 },
  link: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  site: { flex: 1, fontSize: 13, fontWeight: '700' },
  mark: { flex: 0 },
  tag: { height: 20, paddingHorizontal: 7, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 3 },
  tagText: { fontSize: 11, fontWeight: '800' },
});
