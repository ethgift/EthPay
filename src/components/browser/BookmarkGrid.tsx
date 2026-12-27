import { useCallback, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  ZoomIn,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from '@/components/motion/haptics';
import { PressableScale } from '@/components/motion/PressableScale';
import { useMotion } from '@/components/motion/useMotion';
import { Icon } from '@/components/ui';
import { isLast, mustStay, opensOutside, type SiteLink } from '@/core/browser/bookmarks';
import { t as tl } from '@/i18n';
import { spring, useTheme } from '@/theme';

import { shownNote, shownTitle } from './bookmarkNote';
import { SiteIcon } from './SiteIcon';

type Props = {
  /** The bookmarks, in their owner's order. */
  marks: SiteLink[];
  /** The width the grid has, how many icons stand in a row, and the size of an icon. */
  width: number;
  cols?: number;
  icon?: number;
  /** The icons are loose: being arranged. Kept by the screen, which also shows the way to end it. */
  editing: boolean;
  onEditing: (on: boolean) => void;
  /** Open a bookmark's page. */
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
  /** Put a bookmark at another place in the order (0 is the first). */
  onMove: (url: string, to: number) => void;
  /** The colour the grid lies on. */
  ground: string;
  style?: StyleProp<ViewStyle>;
  /**
   * `tiles`: icons with a name under each (the shelf of the tab panel). `rows`: one bookmark to a line, as a card
   * with its icon, its name and under it its description (the browser's home; `cols` is 1).
   */
  variant?: 'tiles' | 'rows';
  /** For rows: how tall one card is. The next starts ROW_GAP under it. */
  rowHeight?: number;
  /** For rows, while they are loose: a press on one opens it to change its name and description. */
  onEdit?: (link: SiteLink) => void;
};

/** How long a finger rests on an icon before it comes loose. */
const HOLD = 360;
/** Once the icons are loose, one lifts sooner. */
const HOLD_LOOSE = 140;
/** How long after a hold or a drag ends a press on the same icon is still taken as the end of it, not as a press. */
export const HELD_PRESS_MS = 350;

/** How tall one row of the grid is, for icons of this size: the icon, its name, and room for the red button over it. */
export function markRow(icon: number): number {
  return icon + 36;
}

/** The space between two bookmarks shown as rows. */
export const ROW_GAP = 10;
/** A row's own padding at each side. */
const ROW_PAD = 14;

/**
 * ブックマークのアイコンの並び: the bookmarks as a grid of the sites' own
 * icons with their names, on the browser's home and at the foot of the
 * panel of open tabs (BookmarkShelf). Pressing one opens its page.
 *
 * Holding one makes them all come loose, as apps do on a phone's home
 * screen: they sway, each gets a small red button that takes it out, and
 * the one under the finger can be dragged to another place while the
 * others step aside. A press on the empty part of the grid puts them back
 * to rest; the screen adds its own 「完了」. For a screen reader each icon
 * offers the same as actions: move forward, move back, take out.
 *
 * As rows (the browser's home, 2026-12-17) each bookmark is a card that
 * says what the site is: the icon on the left, the name, and under it the
 * description, smaller and grey (bookmarkNote). They come loose the same
 * way, without swaying; a loose row shows a pen, and a press on it opens
 * the bookmark's sheet to change the name and the description.
 */
export function BookmarkGrid({ marks, width, cols: across = 4, icon = 56, editing, onEditing, onOpen, onRemove, onMove, ground, style, variant = 'tiles', rowHeight = 76, onEdit }: Props) {
  const asRows = variant === 'rows';
  const cols = asRows ? 1 : across;
  const cell = width / cols;
  const tall = asRows ? rowHeight + ROW_GAP : markRow(icon);
  const rows = Math.ceil(marks.length / cols);
  // Where each icon stands, by its address. Changed on the UI thread while one is dragged; the order itself is saved on release.
  const slots = useSharedValue<Record<string, number>>({});
  const active = useSharedValue<string | null>(null);
  useEffect(() => {
    slots.set(Object.fromEntries(marks.map((m, i) => [m.url, i])));
  }, [marks, slots]);
  // Nothing left to arrange.
  useEffect(() => {
    if (editing && !marks.length) onEditing(false);
  }, [editing, marks.length, onEditing]);

  const hold = () => {
    haptic.thud();
    onEditing(true);
  };

  return (
    // The empty part of the grid: a press there ends the arranging.
    <Pressable accessible={false} disabled={!editing} onPress={() => onEditing(false)} style={[{ width, minHeight: rows * tall }, style]}>
      {marks.map((m, i) => (
        <GridIcon
          key={m.url}
          link={m}
          index={i}
          count={marks.length}
          free={marks.length - (marks.some((x) => isLast(x.url)) ? 1 : 0)}
          kept={mustStay(marks, m.url)}
          cell={cell}
          tall={tall}
          cols={cols}
          icon={icon}
          ground={ground}
          slots={slots}
          active={active}
          editing={editing}
          onHold={hold}
          onOpen={onOpen}
          onRemove={onRemove}
          onMove={onMove}
          card={asRows ? rowHeight : 0}
          onEdit={onEdit}
        />
      ))}
    </Pressable>
  );
}

type IconProps = {
  link: SiteLink;
  index: number;
  count: number;
  /** How many places can be taken: all, less the last one where the pinned page stands. */
  free: number;
  /** It cannot be taken out (mustStay): EthPay's own site, or the last page of COINU's or JPYC's site. */
  kept: boolean;
  /** One place in the grid: its width and height, how many stand in a row, and the size of the icon in it. */
  cell: number;
  tall: number;
  cols: number;
  icon: number;
  /** The colour the grid lies on: the red button is ringed with it. */
  ground: string;
  slots: SharedValue<Record<string, number>>;
  /** The address of the icon under the finger. */
  active: SharedValue<string | null>;
  editing: boolean;
  onHold: () => void;
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
  onMove: (url: string, to: number) => void;
  /** Shown as a row: the height of its card. 0 for a tile. */
  card: number;
  onEdit?: (link: SiteLink) => void;
};

function GridIcon({ link, index, count, free, kept, cell, tall, cols, icon, ground, slots, active, editing, onHold, onOpen, onRemove, onMove, card, onEdit }: IconProps) {
  const t = useTheme();
  const { ms, reduced } = useMotion();
  const key = link.url;
  // EthPay's own site stays where it is, the last place, and cannot be taken out; nor can the last page of COINU's or
  // JPYC's site (`kept`; the owner, 2026-12-17).
  const pinned = isLast(link.url);
  const rows = Math.ceil(count / cols);
  // Where the icon stood when it was picked up, and how far the finger has taken it since.
  const homeX = useSharedValue(0);
  const homeY = useSharedValue(0);
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const from = useSharedValue(index);
  const sway = useSharedValue(0);
  const glide = ms(200);
  // The press that the same finger ends with, after it held or dragged this icon, is not a press: where the pan does
  // not take the touch away from the button under it (the web, a mouse), letting go would open the sheet or the page
  // every time (the owner, 2026-12-17).
  const held = useRef({ now: false, until: 0 });
  const holdBegan = useCallback(() => {
    held.current.now = true;
  }, []);
  const holdEnded = useCallback(() => {
    // Every touch ends here, a plain press too: only one that did hold the icon is remembered.
    if (held.current.now) held.current = { now: false, until: Date.now() + HELD_PRESS_MS };
  }, []);
  const afterHold = () => held.current.now || Date.now() < held.current.until;

  useEffect(() => {
    // A card as wide as the screen does not sway: its pen and its red button say that it is loose.
    if (editing && !reduced && !card) {
      // Neighbours start the other way, so the row does not sway as one piece.
      const a = index % 2 ? 1.7 : -1.7;
      sway.set(withSequence(withTiming(a, { duration: 65 }), withRepeat(withTiming(-a, { duration: 130 }), -1, true)));
    } else {
      sway.set(withTiming(0, { duration: 100 }));
    }
  }, [card, editing, index, reduced, sway]);

  const drag = usePanGesture({
    testID: `mark-drag-${index}`,
    activateAfterLongPress: editing ? HOLD_LOOSE : HOLD,
    onActivate: () => {
      const slot = slots.value[key] ?? index;
      from.set(slot);
      homeX.set((slot % cols) * cell);
      homeY.set(Math.floor(slot / cols) * tall);
      dx.set(0);
      dy.set(0);
      // Holding the pinned one makes the icons loose like any other, but it is not picked up.
      if (!pinned) active.set(key);
      scheduleOnRN(holdBegan);
      scheduleOnRN(onHold);
    },
    onUpdate: (e) => {
      if (pinned) return;
      dx.set(e.translationX);
      dy.set(e.translationY);
      // The place the icon's middle is over now.
      const col = Math.min(cols - 1, Math.max(0, Math.floor((homeX.value + cell / 2 + e.translationX) / cell)));
      const row = Math.min(rows - 1, Math.max(0, Math.floor((homeY.value + tall / 2 + e.translationY) / tall)));
      // Not past the last place that can be taken: the one behind it is the pinned page's.
      const to = Math.min(free - 1, row * cols + col);
      const now = slots.value[key] ?? index;
      if (to === now) return;
      // The icons between the two places each step one place towards the one it left.
      const next: Record<string, number> = {};
      for (const k in slots.value) {
        const s = slots.value[k];
        if (k === key) next[k] = to;
        else if (now < to && s > now && s <= to) next[k] = s - 1;
        else if (now > to && s >= to && s < now) next[k] = s + 1;
        else next[k] = s;
      }
      slots.set(next);
    },
    onDeactivate: () => {
      const to = slots.value[key] ?? index;
      if (active.value === key) active.set(null);
      if (to !== from.value) scheduleOnRN(onMove, key, to);
    },
    onFinalize: () => {
      if (active.value === key) active.set(null);
      scheduleOnRN(holdEnded);
    },
  });

  const lifted = card ? 1.03 : 1.12;
  const style = useAnimatedStyle(() => {
    if (active.value === key) {
      return {
        zIndex: 10,
        transform: [{ translateX: homeX.value + dx.value }, { translateY: homeY.value + dy.value }, { scale: withSpring(lifted, spring.snap) }, { rotate: '0deg' }],
      };
    }
    const slot = slots.value[key] ?? index;
    return {
      zIndex: 0,
      transform: [
        { translateX: withTiming((slot % cols) * cell, { duration: glide }) },
        { translateY: withTiming(Math.floor(slot / cols) * tall, { duration: glide }) },
        { scale: withSpring(1, spring.snap) },
        { rotate: `${sway.value}deg` },
      ],
    };
  });

  const title = shownTitle(link);
  const note = card ? shownNote(link) : '';
  const actions = {
    accessibilityActions: [
      { name: 'activate' },
      ...(index > 0 && !pinned ? [{ name: 'back', label: tl('前へ動かす') }] : []),
      ...(index < free - 1 && !pinned ? [{ name: 'forward', label: tl('うしろへ動かす') }] : []),
      ...(onEdit ? [{ name: 'edit', label: tl('名前と説明を変える') }] : []),
      ...(kept ? [] : [{ name: 'remove', label: tl('Webアプリから外す') }]),
    ],
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) => {
      const name = e.nativeEvent.actionName;
      if (name === 'activate') onOpen(link.url);
      else if (name === 'back') onMove(link.url, index - 1);
      else if (name === 'forward') onMove(link.url, index + 1);
      else if (name === 'edit') onEdit?.(link);
      else if (name === 'remove') onRemove(link.url);
    },
  };

  return (
    // The box that moves is the outer one. A detector has a view of its own on Android, which stays where the layout put
    // it: with the moving box inside, every icon but the first lay outside its detector, and Android gave TalkBack an
    // area for it that ends before it begins (seen on a test phone, 2026-12-27).
    <Animated.View style={[styles.cell, { width: cell, height: tall }, style]}>
      <GestureDetector gesture={drag}>
        <View style={[styles.hold, { width: cell, height: tall }]}>
          {card ? (
            <PressableScale
              accessibilityRole="link"
              accessibilityLabel={tl('{name}。{note}', { name: title, note })}
              {...actions}
              feedback={!editing || !!onEdit}
              // Loose rows are being arranged: a press on one opens its sheet, not its page.
              onPress={() => {
                if (afterHold()) return;
                if (editing) onEdit?.(link);
                else onOpen(link.url);
              }}
              wrapStyle={{ width: cell }}
              style={[styles.card, { height: card, backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
            >
              {/* Room round the tile: the row's padding and the gap to the words (14), or less above and below. */}
              <SiteIcon url={link.url} label={title} size={icon} lookUp room={Math.min(ROW_PAD, (card - icon) / 2)} />
              <View style={styles.words}>
                <Text style={[styles.title, { color: t.colors.ink }]} numberOfLines={1}>
                  {title}
                </Text>
                <Text testID="mark-note" style={[styles.note, { color: t.colors.sub }]} numberOfLines={2}>
                  {note}
                </Text>
              </View>
              {editing && onEdit ? (
                <Animated.View entering={ZoomIn.duration(160)} style={[styles.pen, { backgroundColor: t.colors.accentSoft }]}>
                  <Icon name="pen" size={18} color={t.colors.accent} />
                </Animated.View>
              ) : null}
            </PressableScale>
          ) : (
            <PressableScale
              accessibilityRole="link"
              // A tile has no description under it: one that leaves the app says so to a screen reader.
              accessibilityLabel={opensOutside(link.url) ? tl('{name}。{note}', { name: title, note: shownNote(link) }) : title}
              {...actions}
              feedback={!editing}
              // Loose icons are being arranged: a press on one opens nothing.
              onPress={() => {
                if (!editing && !afterHold()) onOpen(link.url);
              }}
              kind="tile"
              style={styles.press}
            >
              {/* Room round the tile: the gap to its name under it (styles.press). */}
              <SiteIcon url={link.url} label={title} size={icon} lookUp room={6} />
              <Text style={[styles.name, { color: t.colors.sub, maxWidth: cell - 6 }]} numberOfLines={1}>
                {title}
              </Text>
            </PressableScale>
          )}
          {editing && !kept ? (
            <Animated.View entering={ZoomIn.duration(160)} style={[styles.outAt, card ? { left: ROW_PAD - 9, top: (card - icon) / 2 - 9 } : { left: (cell - icon) / 2 - 9 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tl('{name}をWebアプリから外す', { name: title })}
                hitSlop={8}
                onPress={() => {
                  haptic.tap();
                  onRemove(link.url);
                }}
                style={[styles.out, { backgroundColor: t.colors.danger, borderColor: ground }]}
              >
                <Icon name="close" size={13} color={t.colors.surface} strokeWidth={3.2} />
              </Pressable>
            </Animated.View>
          ) : null}
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cell: { position: 'absolute', left: 0, top: 0 },
  hold: { alignItems: 'center' },
  press: { alignItems: 'center', gap: 6, paddingTop: 9 },
  name: { fontSize: 13, fontWeight: '800' },
  card: { borderRadius: 24, paddingHorizontal: ROW_PAD, flexDirection: 'row', alignItems: 'center', gap: 14 },
  words: { flex: 1, gap: 2 },
  title: { fontSize: 17, lineHeight: 23, fontWeight: '800' },
  note: { fontSize: 13, lineHeight: 17, fontWeight: '700' },
  pen: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  outAt: { position: 'absolute', top: 0 },
  out: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
