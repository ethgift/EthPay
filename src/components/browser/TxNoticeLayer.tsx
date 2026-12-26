import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInRight, FadeOutRight, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { useMotion } from '@/components/motion/useMotion';
import { Icon } from '@/components/ui/Icon';
import type { TxRecord } from '@/core/activity/activity';
import { hostOf } from '@/core/provider/sites';
import { t as tl } from '@/i18n';
import { gemFlow, useTheme } from '@/theme';
import { registerHeld } from '@/wallet/registerHeld';
import { dropSiteNotice, openSite, useSiteNotices } from '@/wallet/siteNotice';
import { dropNotice, openTx, useNotices } from '@/wallet/txNotice';

import { DomainMark } from './DomainMark';
import { stateLabel } from './TxRow';

/** What a notice says: the function and how it ended, as "approve 完了". */
export const noticeText = (r: Pick<TxRecord, 'fn' | 'state' | 'cancelHash'>) => `${tl(r.fn)} ${stateLabel(r)}`;

type Props = {
  /** Puts away the sheet this layer is drawn in, when a notice in it is tapped. */
  closeSheet?: () => void;
};

/**
 * The notices of transactions that have just ended ("approve 完了"), at
 * the top right of the screen. Each slides in from the right, stays a few
 * seconds and slides back; tapping one opens the history with that
 * transaction's row lit (txNotice).
 *
 * Under them, the notices of sites the owner allowed to notify (a chat
 * message from a page that is not the one in front: siteNotice). Those
 * are the site speaking, not the wallet: they carry the site's address
 * and the initial of its domain (never an icon the site chose, which
 * could be the wallet's gem or its tick: audit R2-L7) and have no gem
 * line around them. Tapping one brings the site's page to the front;
 * its × only puts it away (audit L27).
 *
 * One of these is drawn over the app's screens at its root. A sheet is a
 * window of its own on the phone and would cover that one, so every sheet
 * draws one too: the notices are the same list wherever they are drawn.
 * It takes no touches but on the notices themselves.
 */
export function TxNoticeLayer({ closeSheet }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { reduced } = useMotion();
  const notices = useNotices();
  const fromSites = useSiteNotices();
  if (!notices.length && !fromSites.length) return null;
  return (
    <View pointerEvents="box-none" style={[styles.layer, { top: insets.top + 8 }]}>
      {notices.map(({ key, record }) => {
        const done = record.state === 'done';
        const mark = done ? t.colors.ok : record.state === 'failed' ? t.colors.danger : t.colors.sub;
        return (
          <Animated.View
            key={key}
            entering={reduced ? undefined : FadeInRight.duration(260)}
            exiting={reduced ? undefined : FadeOutRight.duration(220)}
            layout={reduced ? undefined : LinearTransition.duration(200)}
            style={[styles.shadow, { boxShadow: t.shadows.float }]}
          >
            <Pressable
              testID={`notice-${record.id}`}
              accessibilityRole="button"
              accessibilityLabel={registerHeld() ? noticeText(record) : tl('{text}。履歴を見る', { text: noticeText(record) })}
              onPress={() => {
                haptic.tap();
                dropNotice(key);
                openTx(record, { closeSheet });
              }}
              style={styles.notice}
            >
              {/* The gem's colours as a thin flowing line around it: this is the wallet speaking, as on the browser's sheets. */}
              <FlowFill flow={gemFlow} period={5000} />
              <View pointerEvents="none" style={[styles.inside, { backgroundColor: t.scheme === 'dark' ? t.colors.raise : t.colors.surface }]} />
              <View style={[styles.mark, { backgroundColor: mark }]}>
                <Icon name={done ? 'check' : record.state === 'failed' ? 'close' : 'hourglass'} size={14} color="#FFFFFF" strokeWidth={3} />
              </View>
              <Text style={[/^[\x20-\x7e]*$/.test(record.fn) ? t.type.num : styles.word, styles.fn, { color: t.colors.ink }]} numberOfLines={1}>
                {tl(record.fn)}
              </Text>
              <Text style={[styles.how, { color: mark }]}>{stateLabel(record)}</Text>
            </Pressable>
          </Animated.View>
        );
      })}
      {fromSites.map((n) => {
        const host = hostOf(n.origin);
        return (
          <Animated.View
            key={n.key}
            entering={reduced ? undefined : FadeInRight.duration(260)}
            exiting={reduced ? undefined : FadeOutRight.duration(220)}
            layout={reduced ? undefined : LinearTransition.duration(200)}
            style={[styles.shadow, styles.site, { boxShadow: t.shadows.float, backgroundColor: t.scheme === 'dark' ? t.colors.raise : t.colors.surface, borderColor: t.colors.mute }]}
          >
            <Pressable
              testID={`site-notice-${host}`}
              accessibilityRole="button"
              accessibilityLabel={
                n.body
                  ? tl('{site} から。{title}。{body}。ページを開く', { site: host, title: n.title, body: n.body })
                  : tl('{site} から。{title}。ページを開く', { site: host, title: n.title })
              }
              onPress={() => {
                haptic.tap();
                dropSiteNotice(n.key);
                openSite({ url: n.url, tab: n.tab }, { closeSheet });
              }}
              style={styles.siteOpen}
            >
              <DomainMark url={n.origin} size={34} />
              <View style={styles.words}>
                <Text style={[styles.from, { color: t.colors.sub }]} numberOfLines={1} ellipsizeMode="head">
                  {host}
                </Text>
                <Text style={[styles.title, { color: t.colors.ink }]} numberOfLines={1}>
                  {n.title}
                </Text>
                {n.body ? (
                  <Text style={[styles.body, { color: t.colors.sub }]} numberOfLines={1}>
                    {n.body}
                  </Text>
                ) : null}
              </View>
            </Pressable>
            <Pressable
              testID={`site-notice-close-${host}`}
              accessibilityRole="button"
              accessibilityLabel={tl('閉じる')}
              hitSlop={6}
              onPress={() => {
                haptic.tap();
                dropSiteNotice(n.key);
              }}
              style={[styles.close, { backgroundColor: t.colors.bg }]}
            >
              <Icon name="close" size={16} color={t.colors.sub} strokeWidth={2.6} />
            </Pressable>
          </Animated.View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', right: 12, left: 12, alignItems: 'flex-end', gap: 8, zIndex: 20 },
  shadow: { borderRadius: 22, maxWidth: '100%' },
  notice: { height: 44, borderRadius: 22, paddingLeft: 10, paddingRight: 16, flexDirection: 'row', alignItems: 'center', gap: 8, overflow: 'hidden' },
  inside: { position: 'absolute', top: 2, bottom: 2, left: 2, right: 2, borderRadius: 20 },
  mark: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  fn: { flexShrink: 1, fontSize: 16 },
  word: { fontWeight: '800' },
  how: { fontSize: 15, fontWeight: '800' },
  site: { maxWidth: 320, borderWidth: StyleSheet.hairlineWidth, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 4 },
  siteOpen: { flexShrink: 1, minHeight: 56, paddingVertical: 9, paddingLeft: 11, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 10 },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  words: { flexShrink: 1 },
  from: { fontSize: 12, fontWeight: '700' },
  title: { fontSize: 15, fontWeight: '800', lineHeight: 20 },
  body: { fontSize: 14, fontWeight: '600', lineHeight: 19 },
});
