import { useCallback, useContext, useEffect, useId, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
// Gesture Handler's ScrollView, so a swipe-to-confirm inside the sheet still gets its pan.
import { GestureDetector, GestureHandlerRootView, ScrollView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { OfflineBand } from '@/components/ui/OfflineBand';
import { useFieldInView } from '@/components/ui/useFieldInView';
import { useKeyboardTop } from '@/components/ui/useKeyboardTop';
import { t as tl } from '@/i18n';
import { duration, easing, spring, useTheme, type Flow } from '@/theme';
import { useHoldSiteNotices } from '@/wallet/siteNotice';

import { FlowFill } from './FlowFill';
import { InSheet, sheetGone, SHEET_SHOWN_MS, sheetUp, whenSheetsGone } from './sheetsUp';
import { SurfaceContext } from './surface';
import { TxNoticeLayer } from '../browser/TxNoticeLayer';
import { Sensitive } from '../ui/Sensitive';
import { ObscuredTouchNotice } from '../wallet/ObscuredTouchNotice';
import { useMotion } from './useMotion';

type Props = {
  visible: boolean;
  onClose: () => void;
  /**
   * The sheet has gone from the screen, its way out played: what leaves the screen under it waits for this. Leaving
   * sooner takes the sheet's window away with the screen, half way down.
   */
  onClosed?: () => void;
  children: ReactNode;
  /** Tapping the dimmed area closes the sheet. Off for sign requests. */
  dismissOnScrim?: boolean;
  accessibilityLabel?: string;
  /**
   * A thin line round the sheet's top and sides, in colours that drift
   * along it. The sheets over a web page have it (in the gem's colours),
   * so that they can be told from anything the page draws: this is the
   * wallet speaking, not the site.
   */
  outline?: Flow;
  /** The line keeps its colours but does not drift: the browser's sheets on a site that is not connected, in greys. */
  outlineStill?: boolean;
  /**
   * What the sheet is made of. `surface`: white, as sheets are. `screen`:
   * the pale colour and the light of the screens, for the browser's sheets,
   * which are one with its bar; the parts in such a sheet are drawn as on a
   * screen (white on the pale ground).
   */
  ground?: 'surface' | 'screen';
  /** Stays at the bottom of the sheet, under what scrolls. */
  footer?: ReactNode;
  /**
   * The sheet has pages side by side: in place of the one handle, a short
   * bar for each, the one in view darker. Nothing is written on them (they
   * are meant to be quiet); a press on one goes to its page.
   */
  pages?: { labels: string[]; index: number; onPick: (index: number) => void };
  /**
   * The whole sheet is a confirmation's key rows: other apps' picture-in-picture windows are asked to keep clear of it
   * (Android 13+; D142, audit A2-L59). A site's request sheet.
   */
  keepClear?: boolean;
  /**
   * What the sheet is about, where one takes another's place while it stays up (a site's requests, by the app's number):
   * when it changes, what scrolls starts from its top again. Kept at the place the last one was scrolled to, the next
   * one's amount and site would be out of view above, its swipe in view (audit A4-L61).
   */
  scrollKey?: number;
  /**
   * What the sheet says of the same thing, in short: when it changes, what scrolls goes back to its top, once no finger
   * is on it (audit A4-C283). Unlike scrollKey, the contents stay as they are: a field being typed in keeps its focus.
   */
  topKey?: string;
};

/** Nothing is drawn over what scrolls in a sheet. */
const SHEET_COVERED = { top: 0, bottom: 0 };

const OFFSCREEN = 900;
/** How thick the flowing line round a sheet is. */
const OUTLINE = 2;
const RADIUS = 36;

/** How much of the screen the keyboard covered the last time it was open (0 until it has been seen once). */
let lastCovered = 0;

/**
 * 15 Bottom sheet. Springs up over a dimmed scrim and can be dragged down
 * by its handle to close. When the keyboard opens for a field in the
 * sheet, the sheet rides up to sit on top of it. While it is up, sites'
 * notices wait, and come once it has gone (D120, audit A2-L44): no site's
 * words are drawn in a wallet sheet.
 * On an iPhone it comes up once no other sheet is on the screen (sheetsUp).
 */
export function BottomSheet({ visible, onClose, onClosed, children, dismissOnScrim = true, accessibilityLabel, outline, outlineStill, ground = 'surface', footer, pages, keepClear, scrollKey, topKey }: Props) {
  const t = useTheme();
  const made = ground === 'screen' ? { backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen } : { backgroundColor: t.colors.surface };
  const surface = ground === 'screen' ? 'screen' : 'sheet';
  const insets = useSafeAreaInsets();
  const { ms, reduced } = useMotion();
  // Android: a window of its own. An iPhone shows one sheet at a time, but one drawn inside another (audit A4 C262).
  const inside = useContext(InSheet);
  const waits = Platform.OS === 'ios' && !inside;
  const id = useId();
  const [mounted, setMounted] = useState(visible && !waits);
  /** It came up, and an iPhone has not said yet that it shows it: what is over the screen may have kept it away. */
  const [unsure, setUnsure] = useState(false);
  useHoldSiteNotices(visible);
  const y = useSharedValue(OFFSCREEN);
  const scrim = useSharedValue(0);
  // On its way down the sheet is no longer up (audit A4-I30): a finger on its handle must not take hold of it again,
  // or its way out never ends and its empty window stays over the screen; and Back does not ask it to close twice.
  const up = useSharedValue(visible);
  const close = () => {
    if (visible) onClose();
  };

  // The sheet's window fills the screen (edge to edge), so the keyboard covers its bottom
  // instead of shrinking it: its height minus the keyboard's top edge is how much is covered.
  const keyboardTop = useKeyboardTop();
  const [frame, setFrame] = useState(0);
  const measured = keyboardTop !== null && frame ? Math.max(0, frame - keyboardTop) : 0;
  // Android only tells where the keyboard is once it has finished sliding in, and until then it
  // would hide the sheet. So when a field in the sheet takes the focus, the sheet starts rising
  // at once to where the keyboard was last time, and settles when the real place is known.
  const [expecting, setExpecting] = useState(false);
  useEffect(() => {
    if (measured > 0) lastCovered = measured;
  }, [measured]);
  useEffect(() => {
    if (!expecting) return;
    // No keyboard came (e.g. a hardware keyboard): come back down. Slow phones need a few seconds.
    const id = setTimeout(() => setExpecting(false), 4000);
    return () => clearTimeout(id);
  }, [expecting]);
  const covered = measured > 0 ? measured : expecting && frame ? lastCovered || Math.round(frame * 0.4) : 0;
  const lift = useSharedValue(0);
  useEffect(() => {
    lift.set(withTiming(covered, { duration: ms(220), easing: easing.out }));
  }, [covered, lift, ms]);

  // Mount as soon as the sheet should show; unmount after the exit animation.
  if (visible && !mounted && !waits) setMounted(true);
  useEffect(() => {
    if (!visible || mounted || !waits) return;
    return whenSheetsGone(id, () => {
      setUnsure(true);
      setMounted(true);
    });
  }, [visible, mounted, waits, id]);
  useEffect(() => {
    if (!mounted) return;
    sheetUp(id);
    return () => sheetGone(id);
  }, [mounted, id]);
  useEffect(() => () => sheetGone(id), [id]);
  // Not shown by the phone: it waits again, and is there once what is over the screen has gone (audit A4-J41). Looked
  // at a moment later once more: after a busy second the phone's word may stand in line behind this timer.
  useEffect(() => {
    if (!mounted || !visible || !unsure) return;
    let timer = setTimeout(() => {
      timer = setTimeout(() => setMounted(false), 50);
    }, SHEET_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [mounted, visible, unsure]);

  useEffect(() => {
    up.set(visible);
    if (!mounted) return;
    if (visible) {
      y.set(OFFSCREEN);
      y.set(reduced ? 0 : withSpring(0, spring.sheet));
      scrim.set(withTiming(1, { duration: ms(duration.fade) }));
      return;
    }
    scrim.set(withTiming(0, { duration: ms(duration.fade) }));
    y.set(
      withTiming(OFFSCREEN, { duration: ms(350), easing: easing.out }, (finished) => {
        if (finished) scheduleOnRN(setMounted, false);
      }),
    );
  }, [mounted, ms, reduced, scrim, up, visible, y]);

  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  // A finger on what scrolls: touching, or dragging (the touch itself ends when the drag takes over).
  const finger = useRef({ touching: false, dragging: false, owed: false });
  // The sheet gets lower over the keyboard: the field typed in may then be under its edge (iPhone; Android scrolls to it).
  const top = useRef<ComponentRef<typeof View>>(null);
  const field = useFieldInView({ scroller, origin: top, covered: SHEET_COVERED, animated: !reduced });
  const toTop = useCallback(() => {
    finger.current.owed = finger.current.touching || finger.current.dragging;
    if (!finger.current.owed) scroller.current?.scrollTo({ y: 0, animated: !reduced });
  }, [reduced]);
  const onFinger = (now: { touching?: boolean; dragging?: boolean }) => {
    Object.assign(finger.current, now);
    if (finger.current.owed) toTop();
  };
  const lastTop = useRef(topKey);
  useEffect(() => {
    if (lastTop.current === topKey) return;
    lastTop.current = topKey;
    toTop();
  }, [toTop, topKey]);

  const wasUp = useRef(false);
  useEffect(() => {
    if (!mounted && wasUp.current && !visible) onClosed?.();
    wasUp.current = mounted;
  }, [mounted, visible, onClosed]);

  // Read on the JS side: gesture callbacks run on the UI thread and cannot call ms().
  const settleMs = ms(250);
  const drag = usePanGesture({
    testID: 'sheet-handle',
    activeOffsetY: 6,
    onUpdate: (e) => {
      if (up.get()) y.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      if (!up.get()) return;
      if (e.translationY > 120 || e.velocityY > 800) {
        scheduleOnRN(close);
      } else {
        y.set(withTiming(0, { duration: settleMs, easing: easing.sheet }));
      }
    },
  });

  // The lift is a move, not a change of layout: the keyboard hides whatever is left under the sheet.
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value - lift.value }] }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.value }));

  if (!mounted) return null;

  return (
    <Modal transparent visible animationType="none" onRequestClose={close} onShow={() => setUnsure(false)} statusBarTranslucent>
      {/* A Modal is a separate native window on Android: gestures inside it
          (the grab handle, a swipe-to-confirm) need their own root. */}
      <GestureHandlerRootView style={styles.root} onLayout={(e) => setFrame(e.nativeEvent.layout.height)}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: t.colors.scrim }, scrimStyle]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityLabel={tl('閉じる')}
            onPress={dismissOnScrim ? close : undefined}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel={accessibilityLabel}
          style={[
            styles.sheet,
            made,
            { boxShadow: t.shadows.sheet },
            // Above the keyboard there is less room: a tall sheet scrolls inside what is left.
            covered && frame ? { maxHeight: Math.max(220, (frame - covered) * 0.94) } : null,
            sheetStyle,
          ]}
        >
          {outline ? (
            // The line is what shows of a flowing fill behind the sheet's own surface, which is laid a little inside
            // it. Neither takes part in the layout: the sheet's content sits exactly where it does without a line.
            <>
              <FlowFill flow={outline} period={6000} still={outlineStill} style={styles.outline} />
              <View testID="sheet-outline" pointerEvents="none" style={[styles.inside, made]} />
            </>
          ) : null}
          <GestureDetector gesture={drag}>
            <View style={styles.grabArea}>
              {pages ? (
                <View style={styles.pages} accessibilityRole="tablist">
                  {pages.labels.map((label, i) => (
                    <Pressable key={label} accessibilityRole="tab" accessibilityLabel={label} aria-selected={i === pages.index} hitSlop={{ top: 12, bottom: 12, left: 3, right: 3 }} onPress={() => pages.onPick(i)}>
                      <View style={[styles.page, { backgroundColor: i === pages.index ? t.colors.sub : t.colors.mute }]} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <View style={[styles.grab, { backgroundColor: t.colors.mute }]} />
              )}
            </View>
          </GestureDetector>
          {/* Tall content (sign details, a keyboard) scrolls instead of running off the top. */}
          <ScrollView
            key={scrollKey}
            ref={scroller}
            onTouchStart={() => onFinger({ touching: true })}
            onTouchEnd={(e) => onFinger({ touching: (e.nativeEvent.touches?.length ?? 0) > 0 })}
            onTouchCancel={() => onFinger({ touching: false })}
            onLayout={field.onLayout}
            onContentSizeChange={field.onContentSizeChange}
            onScrollBeginDrag={() => onFinger({ dragging: true })}
            onScrollEndDrag={() => onFinger({ dragging: false })}
            testID="sheet-scroll" style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} bounces={false}>
            {/* Focus events of the fields inside bubble up to here, and no further: the screen under the sheet, the
                sheet's parent in React's tree, is not to make room for a keyboard that is the sheet's (Screen). */}
            <View
              ref={top}
              collapsable={false}
              onFocus={(e) => {
                e.stopPropagation();
                setExpecting(true);
                field.onFocus();
              }}
              onBlur={(e) => {
                e.stopPropagation();
                setExpecting(false);
                field.onBlur();
              }}
            >
              {/* Every sheet speaks for the wallet: kept from accessibility services that do not declare themselves a
                  tool (audit R2-H1). Not from one that does, nor, on Android 14 and 15, from gestures a service
                  injects. On 16 a non-tool's press or swipe is thrown away only while other apps' windows are kept
                  off (core/guard/protect.ts), not by this view (Sensitive; audit A2-M1). */}
              <Sensitive keepClear={keepClear}>
                {/* The sheet's padding is on a view of its own inside the guarded one. On Android the guarded view
                    cuts each of its children off at that child's own box, so the padding has to be part of the
                    child: it is the room the shadows of the sheet's buttons are drawn in. */}
                <View collapsable={false} style={{ paddingHorizontal: 24, paddingTop: 6, paddingBottom: footer ? 8 : covered ? 20 : Math.max(insets.bottom, 12) + 24 }}>
                  <SurfaceContext.Provider value={surface}>
                    <InSheet.Provider value>{children}</InSheet.Provider>
                  </SurfaceContext.Provider>
                </View>
              </Sensitive>
            </View>
          </ScrollView>
          {footer ? (
            <Sensitive keepClear={keepClear} style={{ paddingHorizontal: 24, paddingBottom: covered ? 12 : Math.max(insets.bottom, 12) + 12 }}>
              <SurfaceContext.Provider value={surface}>{footer}</SurfaceContext.Provider>
            </Sensitive>
          ) : null}
        </Animated.View>
        {/* This window covers the app's own layer of notices: it draws them itself. */}
        <TxNoticeLayer closeSheet={close} />
        {/* A touch thrown away under another app's window, said here too (audit L34). */}
        <ObscuredTouchNotice />
        {/* This window covers the app's offline strip too: it draws it itself. */}
        <OfflineBand />
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scroll: { flexGrow: 0 },
  sheet: {
    borderTopLeftRadius: RADIUS,
    borderTopRightRadius: RADIUS,
    gap: 8,
    maxHeight: '92%',
  },
  outline: { borderTopLeftRadius: RADIUS, borderTopRightRadius: RADIUS },
  inside: {
    position: 'absolute',
    top: OUTLINE,
    left: OUTLINE,
    right: OUTLINE,
    bottom: 0,
    borderTopLeftRadius: RADIUS - OUTLINE,
    borderTopRightRadius: RADIUS - OUTLINE,
  },
  grabArea: { alignItems: 'center', paddingTop: 12, paddingBottom: 4, minHeight: 28 },
  grab: { width: 44, height: 5, borderRadius: 3 },
  pages: { flexDirection: 'row', gap: 6 },
  page: { width: 26, height: 5, borderRadius: 3 },
});
