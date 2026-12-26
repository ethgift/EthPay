import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { Platform, RefreshControl, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Extrapolation,
  FadeInDown,
  interpolate,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SwipeNext } from '@/components/motion/SwipeNext';
import { useMotion } from '@/components/motion/useMotion';
import { easing, size, space, useTheme } from '@/theme';

import { BackButton } from './BackButton';
import { StepBar, type Step } from './StepBar';
import { fieldRoom, useFieldInView } from './useFieldInView';
import { useKeyboardTop } from './useKeyboardTop';

type Props = {
  children: ReactNode;
  /** Heading next to the back button. One heading per screen. */
  title?: string;
  /** Keep the heading to this many lines at any text size: it is made smaller rather than broken inside a word. */
  titleLines?: number;
  /** A small picture just before the heading (a レジ's own icon), in the big heading only. */
  titleMark?: ReactNode;
  /** The heading in the middle of the screen: for a page of its own words with no button beside the heading. */
  titleCenter?: boolean;
  /** `'close'` shows × instead of ‹, for screens that came up from the bottom; `'lock'` a lock, for a screen that is only left after Face ID or the PIN. */
  back?: boolean | 'close' | 'lock';
  /** What the back button does, when it is not simply going back. */
  onBack?: () => void;
  /**
   * A × at the top right, on every step of a flow: it leaves the whole flow, where the back button on the left only
   * goes one step back. The first step then needs no button on the left.
   */
  onClose?: () => void;
  /** One screen of a flow that asks for one thing at a time: `[2, 3]` shows "step 2 of 3" under the heading. */
  step?: Step;
  /** A short word at the right of the step bars, under the ×, e.g. the network a send goes out on: always there, and it takes hardly any height of its own. */
  tag?: string;
  /** Set while this step is filled in: a swipe to the left anywhere on the screen goes on, like its main button. */
  onSwipeNext?: () => void;
  scroll?: boolean;
  /** For a scrolling screen that moves itself: `show` brings one of its parts into sight. */
  handle?: Ref<ScreenHandle>;
  /** The main button area pinned to the bottom. */
  footer?: ReactNode;
  /** A button floating over the bottom of the content, which scrolls under it (the register's ②). */
  floating?: ReactNode;
  /** Leave room for the floating tab bar. */
  withTabBar?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  /** Pull to refresh (14) on a scrolling screen. */
  refresh?: { refreshing: boolean; onRefresh: () => void };
  /** Drawn over the background and under the content, e.g. the currency's halo. */
  backdrop?: ReactNode;
  /**
   * iPhone: the screen draws a bar of its own just over the keyboard, this high (the word suggestions of 読み込み). The
   * footer then stays down, under the keyboard, and the field is kept clear of the bar.
   */
  overKeyboard?: number;
  /** Scrolling screens bring their parts in one after another; `false` turns that off. */
  stagger?: boolean;
};

/** A heading broken over lines, written on one: a space in the break's place, except after Japanese or Chinese. */
function onOneLine(title: string): string {
  return title.replace(/([\u3000-\u9fff\uff00-\uffef])\n/g, '$1').replace(/\n/g, ' ');
}

const ScrollContext = createContext<SharedValue<number> | null>(null);

/** How far the enclosing scrolling <Screen> has scrolled (px), for scroll-linked effects. */
export function useScreenScroll(): SharedValue<number> | null {
  return useContext(ScrollContext);
}

/**
 * What a part of a scrolling <Screen> needs to stay pinned under its bar as the rest scrolls on (the search box of the
 * major tokens): an empty mark at the top of the content (measured with the part, the two give the part's place in the
 * content whatever the scroll), and where the bar ends.
 */
export type ScreenFrame = { origin: RefObject<ComponentRef<typeof View> | null>; pinTop: number };
const FrameContext = createContext<ScreenFrame | null>(null);
export function useScreenFrame(): ScreenFrame | null {
  return useContext(FrameContext);
}

/** What a screen can ask of its own scrolling <Screen>. */
export type ScreenHandle = {
  /** Scrolls just as far as it takes to see all of `part` between the bar and the footer: its top, where it is higher than that. */
  show: (part: ComponentRef<typeof View> | null) => void;
  /** Goes there at once: a place useScreenScroll told before. */
  goTo: (y: number) => void;
};

/** The room between the parts of a screen's content. */
export const SCREEN_GAP = 18;
const GAP = SCREEN_GAP;
/** What a heading between two buttons may be made smaller to, of its ordinary size: 16 px of 28. */
const LEAST_TITLE = 0.58;
const TOP = 16;

/**
 * What a scrolling screen with a heading takes of its height besides its content: the bar that stays over the top, and
 * the room around what stands in its footer, and under what floats over its end. For a screen that has to know what is
 * left to see (「お店に支払う」, J30; the register's 「お支払い」, J48).
 */
export const screenEdges = (insets: { top: number; bottom: number }) => ({
  bar: insets.top + TOP + size.back + 10,
  footer: 12 + Math.max(insets.bottom, 0) + 24,
  floating: Math.max(insets.bottom, 0) + 16,
});

/** The room over and under a footer raised to stand on the keyboard. */
const RAISED = 12;

/**
 * An iPhone's keyboard over a screen (the owner, 2026-12-24: the password of the cloud backup was typed unseen, under
 * it). The screen does not get smaller for it, so while a field of this screen is typed in:
 * - the footer's button comes up to stand on the keyboard, where that leaves room for the field with what is said
 *   under it; with less (a small phone with large text) it stays down, and the keyboard's own key goes on;
 * - the content gets as much more room at its end as is covered, and is scrolled to the field (useFieldInView).
 * For a field in a sheet nothing moves here: the sheet does that itself, and keeps its fields' focus to itself.
 * On Android nothing of this is done: `covered` is always 0 there.
 */
function useKeyboardRoom({ bar, footer, footerRest, over }: { bar: number; footer: boolean; footerRest: number; over: number | undefined }) {
  const ios = Platform.OS === 'ios';
  const keyboardTop = useKeyboardTop(ios);
  const { fontScale } = useWindowDimensions();
  const { ms } = useMotion();
  const [typing, setTyping] = useState(false);
  const [height, setHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);
  // From one field to the next the focus is let go for a moment: the footer must not start on its way down for it.
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stay = () => {
    if (leaving.current) clearTimeout(leaving.current);
    leaving.current = null;
  };
  useEffect(() => stay, []);

  const covered = ios && typing && keyboardTop !== null && height ? Math.max(0, height - keyboardTop) : 0;
  // How far the footer goes up: what it keeps free under its button at rest goes under the keyboard, but for RAISED.
  const rise = Math.max(0, covered - footerRest + RAISED);
  const raised = footer && covered > 0 && over === undefined && height - rise - footerHeight - bar >= fieldRoom(fontScale);
  // What is covered of the scroll view, which ends where the footer begins.
  const hidden = !covered ? 0 : raised ? rise : Math.max(0, covered + (over ?? 0) - (footer ? footerHeight : 0));

  const lift = useSharedValue(0);
  const to = raised ? rise : 0;
  useEffect(() => {
    lift.set(withTiming(to, { duration: ms(220), easing: easing.out }));
  }, [to, lift, ms]);
  return {
    hidden,
    lift,
    onFocus: () => {
      if (!ios) return;
      stay();
      setTyping(true);
    },
    onBlur: () => {
      if (!ios) return;
      stay();
      leaving.current = setTimeout(() => setTyping(false), 80);
    },
    setHeight,
    setFooterHeight,
  };
}

/**
 * Screen frame: background with the sky glow, safe areas and 24px sides.
 * On a scrolling screen the back button stays put; the heading scrolls
 * away and a small copy fades in beside the button (scroll-linked), and
 * the parts come in one after another.
 */
export function Screen({ children, title, titleLines, titleMark, titleCenter, back, onBack, onClose, step, tag, onSwipeNext, scroll, handle, footer, floating, withTabBar, contentStyle, refresh, backdrop, overKeyboard, stagger = true }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const bottom = withTabBar ? t.size.tabBar + 24 + 16 : 44;
  const y = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      y.value = e.contentOffset.y;
    },
  });
  const backIcon = back === 'close' || back === 'lock' ? back : 'back';
  // With a button at each end the heading has less room: it is made a little smaller to stay on one line, not broken
  // in two (two lines for people who have set a large text size, where one would cut it short). As small as body text at
  // the least, at any text size: 0.7 of the enlarged size cut 「いくら送りますか？」 short on a screen 320 wide.
  const fit = onClose
    ? ({ numberOfLines: fontScale > 1.3 ? 2 : 1, adjustsFontSizeToFit: true, minimumFontScale: LEAST_TITLE / Math.max(1, fontScale) } as const)
    : titleLines
      ? ({ numberOfLines: titleLines, adjustsFontSizeToFit: true, minimumFontScale: 0.25 } as const)
      : null;

  // The big heading drifts up and fades as it scrolls under the bar; pulling down stretches it a little.
  const bigTitle = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [0, 44], [1, 0], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(y.value, [-90, 0], [1.06, 1], Extrapolation.CLAMP) }],
  }));
  const bar = useAnimatedStyle(() => ({ opacity: interpolate(y.value, [20, 56], [0, 1], Extrapolation.CLAMP) }));
  const smallTitle = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [36, 64], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(y.value, [36, 64], [8, 0], Extrapolation.CLAMP) }],
  }));

  const padTop = insets.top + TOP;
  const origin = useRef<ComponentRef<typeof View>>(null);
  const barHeight = title || back || onClose ? padTop + t.size.back + 10 : insets.top + 6;
  const frame = useMemo<ScreenFrame>(() => ({ origin, pinTop: barHeight }), [barHeight]);
  const scroller = useAnimatedRef<Animated.ScrollView>();
  useImperativeHandle(
    handle,
    () => ({
      goTo: (y) => scroller.current?.scrollTo({ y, animated: false }),
      show: (part) => {
        const view = scroller.current;
        const start = origin.current;
        if (!part || !view || !start) return;
        // The three places on the phone's screen: what the footer leaves to see, the top of the content, the part.
        view.measureInWindow((_vx: number, seen: number, _vw: number, room: number) => {
          start.measureInWindow((_sx: number, from: number) => {
            part.measureInWindow((_x: number, y: number, _w: number, h: number) => {
              const over = y - (seen + barHeight);
              const under = y + h - (seen + room);
              const by = over < 0 ? over : Math.min(over, Math.max(0, under));
              if (by) view.scrollTo({ y: seen - from + by, animated: true });
            });
          });
        });
      },
    }),
    [barHeight, scroller],
  );
  // A floating button keeps the end of the content clear of it: its height is measured when it is laid out.
  const [floatH, setFloatH] = useState(0);
  const footerRest = Math.max(insets.bottom, 0) + bottom - 20;
  const keyboard = useKeyboardRoom({ bar: barHeight, footer: !!footer, footerRest, over: overKeyboard });
  const { lift } = keyboard;
  const padBottom = (footer ? 16 : bottom) + insets.bottom + (floating ? floatH : 0) + keyboard.hidden;
  const { reduced } = useMotion();
  const field = useFieldInView({ scroller, origin, covered: { top: barHeight, bottom: keyboard.hidden }, animated: !reduced });
  const ground = t.colors.bg;
  // Raised, the footer stands over the content: it needs a ground of its own.
  const footerUp = useAnimatedStyle(() => ({
    transform: [{ translateY: -lift.value }],
    backgroundColor: lift.value > 0 ? ground : 'transparent',
  }));

  // Small and centred under the heading; it sits closer to the heading than the parts below do.
  const steps = step ? (
    <View style={[styles.steps, tag ? styles.stepsRow : null]}>
      {/* The bars stay in the middle, but for a long name (an added network's): it gets their left side too. */}
      {tag ? <View style={tag.length > 14 ? null : styles.side} /> : null}
      <StepBar step={step} />
      {tag ? (
        <View style={styles.side}>
          <View style={[styles.tag, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <Text accessibilityLabel={tag} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6 / Math.max(1, fontScale)} style={[styles.tagText, { color: t.colors.ink }]}>
              {tag}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  ) : null;

  const staticHeader =
    title || back || onClose ? (
      <View>
        <View style={styles.header}>
          {back ? <BackButton icon={backIcon} onPress={onBack} /> : null}
          {title ? titleMark : null}
          {title ? (
            <Text accessibilityRole="header" {...fit} style={[t.type.h1, styles.title, titleCenter ? styles.titleCenter : null, { color: t.colors.ink }]}>
              {title}
            </Text>
          ) : null}
          {onClose ? (
            <View style={styles.close}>
              <BackButton icon="close" onPress={onClose} />
            </View>
          ) : null}
        </View>
        {steps}
      </View>
    ) : (
      steps
    );

  const screen = (
    <View
      style={[styles.root, { backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen }]}
      onLayout={(e) => keyboard.setHeight(e.nativeEvent.layout.height)}
      // The focus of every field on the screen comes up to here.
      onFocus={() => {
        keyboard.onFocus();
        field.onFocus();
      }}
      onBlur={() => {
        keyboard.onBlur();
        field.onBlur();
      }}
    >
      {/* The backdrop can follow the scroll too (useScreenScroll). */}
      {backdrop ? <ScrollContext.Provider value={scroll ? y : null}>{backdrop}</ScrollContext.Provider> : null}
      {scroll ? (
        <ScrollContext.Provider value={y}>
          <FrameContext.Provider value={frame}>
          <Animated.ScrollView
            ref={scroller}
            testID="screen-scroll"
            onLayout={field.onLayout}
            onContentSizeChange={field.onContentSizeChange}
            style={styles.root}
            onScroll={onScroll}
            scrollEventThrottle={16}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            refreshControl={
              refresh ? (
                <RefreshControl
                  refreshing={refresh.refreshing}
                  onRefresh={refresh.onRefresh}
                  tintColor={t.colors.accent}
                  colors={[t.colors.accent]}
                  progressBackgroundColor={t.colors.surface}
                  progressViewOffset={insets.top}
                />
              ) : undefined
            }
            contentContainerStyle={[styles.content, { paddingTop: padTop, paddingBottom: padBottom }, contentStyle]}
          >
            <View ref={origin} pointerEvents="none" style={styles.origin} />
            {title || back || onClose ? (
              <Animated.View style={bigTitle}>
                <View style={styles.header}>
                  {back ? <View style={{ width: t.size.back }} /> : null}
                  {title ? titleMark : null}
                  {title ? (
                    <Text accessibilityRole="header" {...fit} style={[t.type.h1, styles.title, titleCenter ? styles.titleCenter : null, { color: t.colors.ink }]}>
                      {title}
                    </Text>
                  ) : null}
                  {/* The × itself stays put in the bar; this keeps its room, so the heading does not run under it. */}
                  {onClose ? <View style={[styles.close, { width: t.size.back }]} /> : null}
                </View>
                {steps}
              </Animated.View>
            ) : (
              steps
            )}
            {stagger
              ? Children.toArray(children).map((child, i) => (
                  // toArray's keys follow each child's own place, so a part that comes
                  // and goes (e.g. hidden while the keyboard is up) does not remount the rest.
                  <Animated.View
                    key={isValidElement(child) && child.key != null ? child.key : i}
                    entering={FadeInDown.delay(40 + Math.min(i, 8) * 45).duration(380)}
                    style={styles.stagger}
                  >
                    {child}
                  </Animated.View>
                ))
              : children}
          </Animated.ScrollView>
          </FrameContext.Provider>
          {/* Without a heading or back button, the bar only keeps the status bar readable. */}
          {
            <View style={[styles.bar, { height: barHeight }]} pointerEvents="box-none">
              <Animated.View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.bg, boxShadow: t.shadows.soft }, bar]}
              />
              {title ? (
                <Animated.Text
                  pointerEvents="none"
                  aria-hidden
                  numberOfLines={1}
                  style={[
                    t.type.label,
                    styles.small,
                    { top: padTop, left: space.screen + (back ? t.size.back + 14 : 0), lineHeight: t.size.back, color: t.colors.ink },
                    onClose ? { right: space.screen + t.size.back + 14 } : null,
                    titleCenter ? styles.smallCenter : null,
                    smallTitle,
                  ]}
                >
                  {onOneLine(title)}
                </Animated.Text>
              ) : null}
              {back ? (
                <View style={{ position: 'absolute', top: padTop, left: space.screen }}>
                  <BackButton icon={backIcon} onPress={onBack} />
                </View>
              ) : null}
              {onClose ? (
                <View style={{ position: 'absolute', top: padTop, right: space.screen }}>
                  <BackButton icon="close" onPress={onClose} />
                </View>
              ) : null}
            </View>
          }
        </ScrollContext.Provider>
      ) : (
        <View style={[styles.root, styles.content, { paddingTop: padTop, paddingBottom: padBottom }, contentStyle]}>
          {staticHeader}
          {children}
        </View>
      )}
      {floating ? (
        <View pointerEvents="box-none" onLayout={(e) => setFloatH(e.nativeEvent.layout.height)} style={[styles.floating, { paddingBottom: Math.max(insets.bottom, 0) + 16 }]}>
          {floating}
        </View>
      ) : null}
      {footer ? (
        <Animated.View
          testID="screen-footer"
          onLayout={(e) => keyboard.setFooterHeight(e.nativeEvent.layout.height)}
          style={[styles.footer, { paddingBottom: footerRest }, footerUp]}
        >
          {footer}
        </Animated.View>
      ) : null}
    </View>
  );
  // A step screen always has the wrapper, with or without a next step to go to: adding it later would build the screen again.
  return step ? <SwipeNext onNext={onSwipeNext}>{screen}</SwipeNext> : screen;
}

const styles = StyleSheet.create({
  // Takes no room: only its place, the top of the content, is read.
  origin: { position: 'absolute', top: 0, left: 0, width: 0, height: 0 },
  root: { flex: 1 },
  // The page's side margin (space.screen), the same on every screen and bar.
  content: { paddingHorizontal: space.screen, gap: GAP },
  // A fragment passed as one child keeps the spacing between its parts.
  stagger: { gap: GAP },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 },
  title: { flexShrink: 1 },
  titleCenter: { flexGrow: 1, textAlign: 'center' },
  // At the right end of the row, whatever the heading's length.
  close: { marginLeft: 'auto' },
  steps: { paddingTop: 8, marginBottom: -4 },
  stepsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  side: { flex: 1, alignItems: 'flex-end' },
  // Twice as high as the bars' row. It stands right under the ×, so of what it is higher only 1 reaches into the room
  // above (7 stay free between the two) and 7 into the room below, which leaves as much there.
  tag: { minHeight: 28, marginTop: -1, marginBottom: -7, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center', maxWidth: '100%' },
  tagText: { fontSize: 14, fontWeight: '800' },
  bar: { position: 'absolute', top: 0, left: 0, right: 0 },
  small: { position: 'absolute', right: space.screen },
  smallCenter: { textAlign: 'center' },
  footer: { paddingHorizontal: space.screen, paddingTop: 12, gap: 12 },
  floating: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.screen, paddingTop: 12, gap: 10 },
});
