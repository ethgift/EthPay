import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  interpolateColor,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon } from '@/components/ui/Icon';
import { t as tl } from '@/i18n';
import { space, useTheme } from '@/theme';

import { haptic } from './haptics';

/** The screen's own margin: where the first card starts and the last one ends. */
const SIDE = space.screen;
/**
 * Between two cards. 6 since the margin went from 24 to 14 (owner, 2026-12-17: one narrower margin everywhere); it was
 * 12.
 */
const GAP = 6;
/**
 * How much of the card on each side shows beside a card that has one on both sides: what the margin leaves after the
 * gap, so the first and the last page rest at the same place as the others, with as much of their one neighbour
 * showing. 8 now: it was 24, then 12 (owner, 2026-12-17: wider cards on Home), then the margin went from 24 to 14
 * the same day and the cards grew by another 20.
 */
const PEEK = SIDE - GAP;
/** Cards beside the current one are drawn this much smaller. */
const SHRINK = 0.08;

/**
 * Where the scroll rests for each page. A page with a neighbour on both
 * sides sits in the middle, so the same width of each neighbour shows; the
 * first page starts at the screen's margin and the last one ends at it,
 * each showing only the one neighbour it has.
 */
export function snapOffsets(count: number, width: number, page: number): number[] {
  const max = Math.max(0, SIDE * 2 + count * page + (count - 1) * GAP - width);
  return Array.from({ length: count }, (_, i) => Math.min(max, Math.max(0, SIDE + i * (page + GAP) - (width - page) / 2)));
}

/** Looks at a scroll that should have come to rest this often (ms), and takes it as standing still after so many looks. */
const LOOK_MS = 100;
const STILL_LOOKS = 3;
/** This far from a rest, in pages, a card stands beside its place (about 2 points; a rest is met to a pixel). */
const OFF_REST = 0.005;

type Props<T> = {
  items: T[];
  index: number;
  onIndexChange: (index: number) => void;
  renderItem: (item: T, index: number) => ReactNode;
  itemLabel: (item: T) => string;
  /** Height of each page. */
  height: number;
  /** Show the left and right arrows (docs/SCREENS.md 共通ルール). */
  arrows?: boolean;
  /**
   * Written with the scroll position in pages (0, 0.4, 1 …) on every frame,
   * so other parts of the screen can follow the swipe.
   */
  progress?: SharedValue<number>;
  /** Colour of each page's dot while it is the current one. Defaults to ink. */
  itemColor?: (item: T) => string;
};

/** A tick under the finger as a page comes to rest. Kept outside, so the scroll handler stays the same between draws. */
const tick = () => haptic.select();

const OffsetContext = createContext<SharedValue<number> | null>(null);

/**
 * Inside a carousel page: how far this page is from the centre, in pages
 * (0 = current, −1 = one to the left). For parallax inside the card.
 */
export function useCarouselOffset(): SharedValue<number> | null {
  return useContext(OffsetContext);
}

/**
 * Horizontal swipe switcher for currencies. A native paged scroll: the
 * cards beside the current one peek in from the sides (both sides alike
 * when there is one on each), and tapping a peeking card switches to it.
 * Every card, dot and anything bound to `progress` follows the finger
 * frame by frame (scroll-linked).
 */
export function Carousel<T>({ items, index, onIndexChange, renderItem, itemLabel, height, arrows, progress, itemColor }: Props<T>) {
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const page = Math.max(0, width - (PEEK + GAP) * 2);
  const count = items.length;
  const offsets = useMemo(() => (page > 0 ? snapOffsets(count, width, page) : []), [count, width, page]);
  const pages = useMemo(() => offsets.map((_, i) => i), [offsets]);
  const ref = useAnimatedRef<Animated.ScrollView>();
  const local = useSharedValue(index);
  const lastTick = useSharedValue(index);
  const settled = useRef(index);
  // While the owner's finger moves the cards (and the fling that follows it), not while a dot or an arrow scrolls them.
  const touched = useSharedValue(false);
  const reported = useSharedValue(index);
  // The pages told to the parent from the scroll itself, until its index has caught up with the last of them.
  const told = useRef(new Set<number>());
  // Where the scroll starts: the current page's rest, as of when the rests were last worked out. Never after a page
  // change: iOS writes the scroll's place whenever this prop changes, also under a finger or a fling, which then came
  // to rest beside the card (the owner's iPhone, 2026-12-24: the page is reported at half way, in mid-swipe).
  const [start, setStart] = useState({ offsets, x: offsets[index] ?? 0 });
  if (start.offsets !== offsets) setStart({ offsets, x: offsets[index] ?? 0 });
  const contentOffset = useMemo(() => ({ x: start.x, y: 0 }), [start.x]);
  // The same functions on every draw, so a page or a dot is not drawn again for a new one when only the index
  // changed, and the scroll handler is not set up again.
  const latest = useRef({ onIndexChange, count, index, offsets });
  useLayoutEffect(() => {
    latest.current = { onIndexChange, count, index, offsets };
  });
  const go = useCallback((next: number) => {
    touched.set(false);
    latest.current.onIndexChange(Math.max(0, Math.min(latest.current.count - 1, next)));
  }, [touched]);
  // A page has come more than halfway in under the finger or the fling: it is the current one now, not only once the
  // scroll has come to rest (the owner's report of 2026-12-17: what is under the cards changed long after the card).
  const reach = useCallback((near: number) => {
    // Already where the scroll is going: the index must not scroll it again.
    settled.current = near;
    told.current.add(near);
    latest.current.onIndexChange(near);
  }, []);

  // A scroll left standing between two cards goes on to the nearer one, whatever stopped it: a finger that caught the
  // fling and let go without a drag, a release with no fling and so no end of one.
  const finger = useRef({ touching: false, dragging: false });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hold = useCallback((now: { touching?: boolean; dragging?: boolean }) => {
    Object.assign(finger.current, now);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (finger.current.touching || finger.current.dragging) return;
    let last = local.get();
    let still = 0;
    const look = () => {
      timer.current = null;
      const p = local.get();
      still = Math.abs(p - last) < 0.001 ? still + 1 : 0;
      last = p;
      if (still < STILL_LOOKS) {
        timer.current = setTimeout(look, LOOK_MS);
        return;
      }
      touched.set(false);
      const { offsets: rests, index: current, onIndexChange: tell } = latest.current;
      const near = Math.max(0, Math.min(rests.length - 1, Math.round(p)));
      if (rests[near] === undefined || Math.abs(p - near) < OFF_REST) return;
      settled.current = near;
      ref.current?.scrollTo({ x: rests[near], animated: true });
      if (near !== current) tell(near);
    };
    timer.current = setTimeout(look, LOOK_MS);
  }, [local, ref, touched]);
  // The start and the end of a drag come the same way, from the UI thread, so in their order: of a quick flick on a busy
  // phone the end, sent as an event of its own, could come before the start, and the finger was then held to be down.
  const drag = useCallback((dragging: boolean) => hold({ dragging }), [hold]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onScroll = useAnimatedScrollHandler({
    onBeginDrag: () => {
      touched.set(true);
      reported.set(Math.round(local.value));
      scheduleOnRN(drag, true);
    },
    onEndDrag: () => {
      scheduleOnRN(drag, false);
    },
    onScroll: (e) => {
      if (offsets.length === 0) return;
      // The rests are not evenly spaced (the first and last pages sit at the margin): read the page off them.
      const p = offsets.length > 1 ? interpolate(e.contentOffset.x, offsets, pages) : 0;
      local.set(p);
      progress?.set(p);
      const near = Math.round(p);
      if (near !== lastTick.value && Math.abs(p - near) < 0.2) {
        lastTick.set(near);
        scheduleOnRN(tick);
      }
      if (touched.value && near !== reported.value) {
        reported.set(near);
        scheduleOnRN(reach, near);
      }
    },
  });

  // Whatever follows `progress` (a halo, a button's colour) starts where this carousel starts: a new
  // carousel (another network's cards) begins at its own page, not where the last one was left.
  useEffect(() => {
    progress?.set(settled.current);
  }, [progress]);

  // A dot, an arrow or the parent picked another page: scroll there.
  useEffect(() => {
    const x = offsets[index];
    if (settled.current === index) told.current.clear();
    // Also not for a page the swipe has already left behind, drawn late on a busy phone: it would be pulled back to it.
    if (x === undefined || settled.current === index || told.current.has(index)) return;
    settled.current = index;
    touched.set(false);
    ref.current?.scrollTo({ x, animated: true });
  }, [index, ref, offsets, touched]);

  // What each page shows is made again only when the items or how they are drawn change, not when the index does:
  // a swipe redraws the two pages whose `current` changed, never the cards inside them.
  const rendered = useMemo(() => items.map((item, i) => renderItem(item, i)), [items, renderItem]);
  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (offsets.length === 0) return;
    const x = e.nativeEvent.contentOffset.x;
    const i = offsets.reduce((best, o, k) => (Math.abs(o - x) < Math.abs(offsets[best] - x) ? k : best), 0);
    touched.set(false);
    // Where it came to rest: normally the page already reported halfway, else this one.
    settled.current = i;
    if (i !== index) onIndexChange(i);
  };

  return (
    <View onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}>
      <Animated.ScrollView
        ref={ref}
        testID="carousel-scroll"
        horizontal
        onScroll={onScroll}
        scrollEventThrottle={16}
        onMomentumScrollEnd={onMomentumEnd}
        onTouchStart={() => hold({ touching: true })}
        onTouchEnd={(e) => hold({ touching: (e.nativeEvent.touches?.length ?? 0) > 0 })}
        onTouchCancel={() => hold({ touching: false })}
        // The pages are laid out a moment after the scroll view: only now can it be put where the current page rests
        // (a carousel that starts on a later page, or whose pages changed, would otherwise show the first one).
        onContentSizeChange={() => {
          const x = offsets[settled.current];
          if (x !== undefined) ref.current?.scrollTo({ x, animated: false });
        }}
        snapToOffsets={offsets.length ? offsets : undefined}
        decelerationRate="fast"
        disableIntervalMomentum
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        nestedScrollEnabled
        contentOffset={contentOffset}
        style={{ height: height + 44 }}
        contentContainerStyle={{
          paddingHorizontal: SIDE,
          gap: GAP,
          paddingTop: 6,
        }}
      >
        {page > 0
          ? items.map((_, i) => (
              <Page key={i} index={i} progress={local} width={page} height={height} current={i === index} onPick={go}>
                {rendered[i]}
              </Page>
            ))
          : null}
      </Animated.ScrollView>
      <View style={styles.controls}>
        {arrows ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tl('前へ')}
            disabled={index === 0}
            onPress={() => go(index - 1)}
            style={[styles.arrow, index === 0 && styles.hidden]}
          >
            <Icon name="back" size={20} color={t.colors.sub} />
          </Pressable>
        ) : null}
        <View style={styles.dots}>
          {items.map((item, i) => (
            <Dot
              key={i}
              index={i}
              progress={local}
              color={itemColor ? itemColor(item) : t.colors.action}
              on={i === index}
              label={itemLabel(item)}
              onPick={go}
            />
          ))}
        </View>
        {arrows ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tl('次へ')}
            disabled={index === items.length - 1}
            onPress={() => go(index + 1)}
            style={[styles.arrow, index === items.length - 1 && styles.hidden]}
          >
            <Icon name="chevronRight" size={20} color={t.colors.sub} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/**
 * One page: shrinks, dims and tips away a little as it leaves the centre.
 * While it is not the current one, a tap on what shows of it switches to it.
 * Memoised: a swipe draws again only the pages whose `current` changed.
 */
const Page = memo(function Page({
  index,
  progress,
  width,
  height,
  current,
  onPick,
  children,
}: {
  index: number;
  progress: SharedValue<number>;
  width: number;
  height: number;
  current: boolean;
  /** Makes the page of this index the current one; used while this page is not. */
  onPick: (index: number) => void;
  children: ReactNode;
}) {
  const offset = useDerivedValue(() => index - progress.value);
  const style = useAnimatedStyle(() => {
    const d = offset.value;
    const a = Math.min(1, Math.abs(d));
    return {
      opacity: interpolate(a, [0, 1], [1, 0.72]),
      transform: [
        // Shrinking pulls its near edge away from the current card; this puts the edge back, so all of the peek shows.
        { translateX: (-Math.max(-1, Math.min(1, d)) * width * SHRINK) / 2 },
        { scale: interpolate(a, [0, 1], [1, 1 - SHRINK]) },
        { rotateZ: `${interpolate(d, [-1, 0, 1], [-3, 0, 3], Extrapolation.CLAMP)}deg` },
        { translateY: interpolate(a, [0, 1], [0, 8]) },
      ],
    };
  });
  return (
    <Animated.View style={[{ width, height }, style]} aria-hidden={!current}>
      <OffsetContext.Provider value={offset}>{children}</OffsetContext.Provider>
      {!current ? (
        // Over the whole card; the gap beside it counts too, so the strip that shows is easy to hit. A drag still scrolls.
        <Pressable accessible={false} onPress={() => onPick(index)} hitSlop={{ left: GAP, right: GAP }} style={StyleSheet.absoluteFill} />
      ) : null}
    </Animated.View>
  );
});

/** A page's dot: stretches and takes the page's colour as that page comes to the centre. Memoised as a page is. */
const Dot = memo(function Dot({
  index,
  progress,
  color,
  on,
  label,
  onPick,
}: {
  index: number;
  progress: SharedValue<number>;
  color: string;
  on: boolean;
  label: string;
  onPick: (index: number) => void;
}) {
  const t = useTheme();
  const mute = t.colors.mute;
  const style = useAnimatedStyle(() => {
    const a = Math.min(1, Math.abs(index - progress.value));
    return {
      width: interpolate(a, [0, 1], [26, 8]),
      backgroundColor: interpolateColor(a, [0, 1], [color, mute]),
    };
  });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-selected={on}
      onPress={() => onPick(index)}
      hitSlop={{ top: 18, bottom: 18, left: 4, right: 4 }}
    >
      <Animated.View style={[styles.dot, style]} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  controls: { marginTop: -22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  dots: { flexDirection: 'row', gap: 8, alignItems: 'center', height: 22 },
  dot: { height: 8, borderRadius: 4 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
});
