import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, ScrollView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { FlowFill } from '@/components/motion/FlowFill';
import { PressableScale } from '@/components/motion/PressableScale';
import { InSheet, useSheetUp } from '@/components/motion/sheetsUp';
import { useMotion } from '@/components/motion/useMotion';
import { Icon } from '@/components/ui';
import { OfflineBand } from '@/components/ui/OfflineBand';
import type { SiteLink } from '@/core/browser/bookmarks';
import { tabName } from '@/core/browser/siteMeta';
import { tabTrees, type BrowserTabs, type TabRow, type TabTree } from '@/core/browser/tabs';
import { hostOf } from '@/core/provider/sites';
import { t as tl } from '@/i18n';
import { duration, easing, fonts, gemFlow, space, spring, useTheme } from '@/theme';
import { useSiteMeta } from '@/wallet/siteMetaState';

import { PageBookmarkSheet, type BookmarkPage } from './BookmarkSheet';
import { BookmarkStar } from './BookmarkStar';
import { TxNoticeLayer } from './TxNoticeLayer';
import { BookmarkShelf } from './BookmarkShelf';
import { QuitBrowser } from './QuitBrowser';
import { browserLook } from './sheetLook';
import { SiteIcon } from './SiteIcon';

type Props = {
  visible: boolean;
  onClose: () => void;
  tabs: BrowserTabs;
  /** Bring a tab to the front. */
  onSelect: (id: string) => void;
  /** Close a tab; a root closes its whole tree. */
  onCloseTab: (id: string) => void;
  /** The bookmark of a page, if it has one. */
  bookmarkOf: (url: string) => SiteLink | null;
  /**
   * Keep a page as a bookmark under this name and description (none: the app describes it), or change the one it has.
   * This one and the two below give false when it could not be written: the bookmark's sheet, or its place, stays then
   * (audit A4-J208).
   */
  onSaveBookmark: (url: string, name: string, note: string | undefined) => void | Promise<boolean>;
  onRemoveBookmark: (url: string) => void | Promise<boolean>;
  /** The bookmarks, in their owner's order: the shelf at the foot of the panel. */
  marks: SiteLink[];
  /** Open a bookmark from the shelf. */
  onOpenBookmark: (url: string) => void;
  /** Put a bookmark at another place in the order. */
  onMoveBookmark: (url: string, to: number) => void | Promise<boolean>;
  /** Leave the browser. */
  onQuit: () => void;
  /** The site of the tab in front can see an address: the line along the panel's edge flows (sheetLook). */
  connected: boolean;
};

/** The page whose bookmark is being made or changed. */
type Marking = BookmarkPage;

/** How thick the flowing line along the panel's edge is. */
const OUTLINE = 2;
const RADIUS = 36;
/** How much of the panel's height the bookmarks get. */
const SHELF = 0.25;
/** How thick the flowing line round the tab in front is. */
const FRONT = 2.5;
const ROW_RADIUS = 18;

/**
 * 3-1 開いているタブ: the open tabs as a tree of two levels, on a panel
 * that slides in from the left (core/browser/tabs). A page opened from
 * the browser's home is a root; the pages its links opened in new tabs
 * hang under it. The tab in front has a line of the gem's flowing colours
 * round it, its inside the colour of the other rows (the owner,
 * 2026-12-17); the others of its tree carry −1, −2… for how lately they
 * were in front. Each row has its own close button; a root's closes its
 * tree. Left of it is the row's star (BookmarkStar), filled with the
 * gem's colours for a page that is kept, the line only for one that is
 * not: bookmarks are kept from here and from the address sheet (the bar
 * has no star). It opens the bookmark's sheet over the panel, for that
 * row's page, whether or not it is the tab in front: the name (it starts
 * as the page's title) and a short description (it starts empty: nothing
 * a page says about itself is put there). Only the tab in front's line
 * and star flow; the other kept stars stand still, so a long list costs
 * the phone nothing.
 *
 * The foot of the panel is a band of a slightly different tone: the
 * bookmarks as icons (BookmarkShelf, a quarter of the panel's height,
 * scrolling on its own) and, fixed under them, 「ブラウザを終了」. A
 * bookmark pressed there opens as a new tree on top of the others.
 * Closes by the dimmed area, a swipe to the left, or the phone's back.
 *
 * It is drawn as the browser's sheets are (sheetLook): on the bar's
 * ground, and along its free edge the same line as round them, flowing
 * in the gem's colours while the site in front is connected and grey
 * while it is not. This is the wallet's panel, not something the page
 * drew.
 */
export function TabTreePanel({
  visible,
  onClose,
  tabs,
  onSelect,
  onCloseTab,
  bookmarkOf,
  onSaveBookmark,
  onRemoveBookmark,
  marks: shelf,
  onOpenBookmark,
  onMoveBookmark,
  onQuit,
  connected,
}: Props) {
  const t = useTheme();
  const look = browserLook(t.scheme, connected);
  const ground = { backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen };
  const insets = useSafeAreaInsets();
  const { ms, reduced } = useMotion();
  const { width: screen, height: tall } = useWindowDimensions();
  const width = Math.min(Math.round(screen * 0.86), 400);
  const [mounted, setMounted] = useState(visible);
  const x = useSharedValue(-width);
  // Counted among the sheets: an iPhone shows one window at a time, and a request that comes waits for this one (audit A4-J41).
  useSheetUp(mounted);
  const scrim = useSharedValue(0);
  // On its way out it is no longer up: a second swipe must not take hold of it again, as with a sheet (audit A4-I30, J56).
  const up = useSharedValue(visible);
  // Kept while its sheet slides away, so the sheet does not go empty on the way out.
  const [marking, setMarking] = useState<Marking | null>(null);
  const [marks, setMarks] = useState(false);
  // How many moves on the shelf could not be written: it is drawn anew after each, with the bookmarks where they stand.
  const [unmoved, setUnmoved] = useState(0);

  // Mount as soon as the panel should show; unmount after it has slid out.
  if (visible && !mounted) setMounted(true);
  if (!visible && marks) setMarks(false);

  useEffect(() => {
    up.set(visible);
    if (visible) {
      x.set(-width);
      x.set(reduced ? 0 : withSpring(0, spring.sheet));
      scrim.set(withTiming(1, { duration: ms(duration.fade) }));
      return;
    }
    scrim.set(withTiming(0, { duration: ms(duration.fade) }));
    x.set(
      withTiming(-width, { duration: ms(280), easing: easing.out }, (finished) => {
        if (finished) scheduleOnRN(setMounted, false);
      }),
    );
  }, [ms, reduced, scrim, up, visible, width, x]);

  const settleMs = ms(220);
  const drag = usePanGesture({
    testID: 'tab-panel',
    activeOffsetX: -12,
    failOffsetY: [-14, 14],
    onUpdate: (e) => {
      if (up.get()) x.set(Math.min(0, e.translationX));
    },
    onDeactivate: (e) => {
      if (!up.get()) return;
      if (e.translationX < -90 || e.velocityX < -700) {
        scheduleOnRN(onClose);
      } else {
        x.set(withTiming(0, { duration: settleMs, easing: easing.sheet }));
      }
    },
  });

  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.value }));

  if (!mounted) return null;
  const trees = tabTrees(tabs);

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.scrim }, scrimStyle]}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={tl('閉じる')} onPress={onClose} />
        </Animated.View>
        <GestureDetector gesture={drag}>
          <Animated.View
            accessibilityViewIsModal
            accessibilityLabel={tl('開いているタブ')}
            style={[styles.panel, { width, backgroundColor: t.colors.bg, boxShadow: t.scheme === 'dark' ? '12px 0 40px rgba(0,0,0,0.5)' : '12px 0 40px rgba(5,10,22,0.22)' }, panelStyle]}
          >
            {/* The line is what shows of a fill behind the panel's own ground, laid a little inside it. */}
            <FlowFill flow={look.outline} period={6000} still={look.outlineStill} />
            <View testID="panel-outline" pointerEvents="none" style={[styles.inside, ground]} />
            <Text style={[styles.title, { color: t.colors.ink, paddingTop: insets.top + 18 }]} accessibilityRole="header">
              {tl('開いているタブ')}
            </Text>
            <ScrollView style={styles.list} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: 14, gap: 12 }} showsVerticalScrollIndicator={false}>
              {trees.map((tree) => (
                <Tree
                  key={tree.root.tab.id}
                  tree={tree}
                  onSelect={onSelect}
                  onCloseTab={onCloseTab}
                  bookmarkOf={bookmarkOf}
                  onBookmark={(m) => {
                    setMarking(m);
                    setMarks(true);
                  }}
                />
              ))}
            </ScrollView>
            {/* The foot of the panel, in a tone of its own: the bookmarks, and under them the way out. Always in view, however many tabs there are. */}
            <View testID="panel-shelf" style={[styles.foot, { backgroundColor: t.colors.raise }]}>
              <BookmarkShelf
                marks={shelf}
                width={width - OUTLINE}
                height={Math.round(tall * SHELF)}
                onOpen={onOpenBookmark}
                key={unmoved}
                onRemove={(url) => void onRemoveBookmark(url)}
                onMove={async (url, to) => {
                  if ((await onMoveBookmark(url, to)) === false) setUnmoved((n) => n + 1);
                }}
              />
              <View style={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 12) + 10 }}>
                <QuitBrowser onPress={onQuit} />
              </View>
            </View>
          </Animated.View>
        </GestureDetector>
        {/* Inside the panel's own window, so that it opens over the panel on both platforms. */}
        {marking ? (
          <InSheet.Provider value>
            <PageBookmarkSheet
              visible={marks}
              onClose={() => setMarks(false)}
              page={marking}
              kept={bookmarkOf(marking.url)}
              marks={shelf}
              onSave={async (name, note) => {
                if ((await onSaveBookmark(marking.url, name, note)) !== false) setMarks(false);
              }}
              onRemove={async () => {
                if ((await onRemoveBookmark(marking.url)) !== false) setMarks(false);
              }}
              connected={connected}
            />
          </InSheet.Provider>
        ) : null}
        {/* This window covers the app's own layer of notices: it draws them itself. */}
        <TxNoticeLayer closeSheet={onClose} />
        {/* This window covers the app's offline strip too: it draws it itself. */}
        <OfflineBand />
      </GestureHandlerRootView>
    </Modal>
  );
}

/** One root with the tabs opened from it. */
function Tree({ tree, ...rest }: { tree: TabTree } & RowActions) {
  const t = useTheme();
  return (
    <View style={[styles.tree, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      <Row row={tree.root} family={tree.children.length} {...rest} />
      {tree.children.length ? (
        <View style={styles.children}>
          {/* The line the children hang on. */}
          <View style={[styles.spine, { backgroundColor: t.colors.mute }]} />
          {tree.children.map((c) => (
            <Row key={c.tab.id} row={c} child {...rest} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

type RowActions = {
  onSelect: (id: string) => void;
  onCloseTab: (id: string) => void;
  bookmarkOf: (url: string) => SiteLink | null;
  /** Open the bookmark's sheet for this row's page. */
  onBookmark: (page: Marking) => void;
};

function Row({
  row,
  child,
  family = 0,
  onSelect,
  onCloseTab,
  bookmarkOf,
  onBookmark,
}: {
  row: TabRow;
  child?: boolean;
  /** For a root: how many tabs hang under it (they close with it). */
  family?: number;
} & RowActions) {
  const t = useTheme();
  const { tab, current, ago } = row;
  const meta = useSiteMeta(tab.url);
  const host = hostOf(tab.url);
  const name = tabName(tab.title, meta?.name, tab.url);
  const ink = t.colors.ink;
  const sub = t.colors.sub;
  const marked = !!bookmarkOf(tab.url);
  // A child row lies on its tree's card; inside its line, the one in front keeps that colour.
  const inside = child ? (current ? t.colors.surface : 'transparent') : t.colors.bg;
  return (
    <View style={[styles.row, current ? null : { backgroundColor: inside }]}>
      {current ? (
        <View testID="front-line" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip]}>
          <FlowFill flow={gemFlow} period={6000} />
          <View style={[styles.front, { backgroundColor: inside }]} />
        </View>
      ) : null}
      <PressableScale
        accessibilityRole="button"
        accessibilityState={{ selected: current }}
        accessibilityLabel={current ? tl('{name}。いま開いています', { name }) : tl('{name}。{n}つ前に見ていました', { name, n: ago ?? 0 })}
        onPress={() => onSelect(tab.id)}
        wrapStyle={styles.grow}
        style={styles.open}
      >
        <SiteIcon url={tab.url} label={name} size={child ? 30 : 36} room={10} />
        <View style={styles.text}>
          {/* A host that does not fit loses its head: its end says whose site it is (audit M4, A4-L13). A name its end. */}
          <Text style={[child ? styles.childName : styles.name, { color: ink }]} numberOfLines={1} ellipsizeMode={name === host ? 'head' : 'tail'}>
            {name}
          </Text>
          {name !== host ? (
            <Text style={[styles.host, { color: sub }]} numberOfLines={1} ellipsizeMode="head">
              {host}
            </Text>
          ) : null}
        </View>
        {ago !== null ? (
          <View style={[styles.ago, { backgroundColor: t.colors.raise }]}>
            <Text style={[styles.agoText, { color: t.colors.sub }]}>−{ago}</Text>
          </View>
        ) : null}
      </PressableScale>
      <BookmarkStar marked={marked} name={name} color={sub} flowing={current} onPress={() => onBookmark({ url: tab.url, host, name })} style={styles.mark} />
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={family ? tl('{name}と、そこから開いた{n}このタブを閉じる', { name, n: family }) : tl('{name}を閉じる', { name })}
        onPress={() => onCloseTab(tab.id)}
        kind="tile"
        style={styles.close}
      >
        <Icon name="close" size={20} color={sub} strokeWidth={2.4} />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  panel: { position: 'absolute', left: 0, top: 0, bottom: 0, borderTopRightRadius: RADIUS, borderBottomRightRadius: RADIUS, overflow: 'hidden' },
  inside: {
    position: 'absolute',
    left: 0,
    top: OUTLINE,
    right: OUTLINE,
    bottom: OUTLINE,
    borderTopRightRadius: RADIUS - OUTLINE,
    borderBottomRightRadius: RADIUS - OUTLINE,
  },
  list: { flex: 1 },
  // Inside the flowing line, like the surface it lies on.
  foot: { marginRight: OUTLINE, marginBottom: OUTLINE, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderBottomRightRadius: RADIUS - OUTLINE, overflow: 'hidden' },
  title: { fontSize: 22, fontWeight: '800', paddingHorizontal: space.screen, paddingBottom: 12 },
  tree: { borderRadius: 24, padding: 6, gap: 2 },
  children: { paddingLeft: 22, gap: 2 },
  spine: { position: 'absolute', left: 12, top: 4, bottom: 28, width: 2, borderRadius: 1 },
  row: { minHeight: 56, borderRadius: ROW_RADIUS, flexDirection: 'row', alignItems: 'center' },
  clip: { borderRadius: ROW_RADIUS, overflow: 'hidden' },
  // The row's own colour, a little inside the flowing fill: what shows of the fill is the line round it.
  front: { position: 'absolute', left: FRONT, top: FRONT, right: FRONT, bottom: FRONT, borderRadius: ROW_RADIUS - FRONT },
  grow: { flex: 1 },
  open: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 10, paddingVertical: 8 },
  text: { flex: 1, gap: 1 },
  name: { fontSize: 16, fontWeight: '800' },
  childName: { fontSize: 15, fontWeight: '800' },
  host: { fontSize: 12, fontWeight: '700' },
  ago: { minWidth: 34, height: 26, borderRadius: 13, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  agoText: { fontSize: 14, lineHeight: 18, fontFamily: fonts.numeric },
  mark: { width: 38, height: 56, alignItems: 'center', justifyContent: 'center' },
  close: { width: 42, height: 56, alignItems: 'center', justifyContent: 'center' },
});
