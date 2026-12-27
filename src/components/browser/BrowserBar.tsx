import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { PressableScale } from '@/components/motion/PressableScale';
import { useBeat } from '@/components/motion/useBeat';
import { useMotion } from '@/components/motion/useMotion';
import { Icon, type IconName } from '@/components/ui';
import { useKeyboardTop } from '@/components/ui/useKeyboardTop';
import { FlowGem } from '@/components/ui/FlowGem';
import { t as tl } from '@/i18n';
import { easing, fonts, gemFlow, offFlow, useTheme } from '@/theme';

import { QUIT_HEIGHT, QuitBrowser } from './QuitBrowser';

type Props = {
  /** How tall the browser's screen is, for what the keyboard covers of it; 0 until it has been laid out. */
  screenHeight: number;
  canGoBack: boolean;
  /** How many tabs are open: shown on the tabs button when there is more than one. */
  tabs: number;
  /** This site can see an address. */
  connected: boolean;
  /** How many transactions of the account in use are not finished (sent, or waiting to be): shown on the wallet button. */
  busy: number;
  /** Something about the page's address looks off: the address button turns into a red warning. */
  warning: boolean;
  /**
   * The loaded page's registrable domain, said by the address button to a screen reader; '' for none. It is not
   * written in the bar (the owner's decision of 2026-12-11, which took back D68): a site's requests always name it.
   */
  domain: string;
  /** The tab is on its way to another site and that page has not loaded: the button is greyed, with no warning (M5). */
  loading: boolean;
  /** Leave the browser (the red words under the bar). */
  onQuit: () => void;
  onBack: () => void;
  /** Open the tree of open tabs. */
  onTabs: () => void;
  onReload: () => void;
  onAddress: () => void;
  onWallet: () => void;
};

// A low bar: the page gets the room (2026-12-08: about four fifths of the height it had, icons made smaller to match).
const ROW = 36;
const TOP = 2;
const ICON = 22;
/** How tall the gem in the middle is: on a site that is connected, and a size smaller on one that is not. */
const GEM_ON = 33;
const GEM_OFF = 29;
/** The buttons are as low as the row, so they also take a press just under it, in the bar's foot. */
const REACH = { bottom: 10 } as const;
/** How long the words under the bar stay when nothing is done with them. */
const QUIT_STAYS = 5000;

/**
 * 3-1 ブラウザの下のバー: the browser's only toolbar, at the bottom of the
 * screen where the thumb is, so the page gets the rest. One row of five
 * on the ground of the app icon (the pale colour of the screens with sky
 * light at one end and lavender at the other; black to grey on the dark
 * theme, as the screens are), from the left: the open tabs (as a tree;
 * its button carries their number), the page's address, the wallet (the
 * icon's gem alone, in the middle: its colours flowing while this site
 * can see an address, grey while it cannot), reload, and back.
 * There is no "forward". The address button is a sign alone (the domain
 * is not written in the bar: 2026-12-11, the owner's decision); it opens
 * the page's domain and whole address, turns red when it looks off, and
 * greys while another site is loading. Bookmarks are kept from the tab
 * tree.
 *
 * There is no close button in the row. Flicking the bar up lifts it and
 * shows 「ブラウザを終了」 in red under it; a flick down, any button of
 * the bar, or a few seconds put it away again. A tap on the bar where
 * there is no button does the same as the flick, and a second tap puts
 * the words away (the owner, 2026-12-17). That part of the bar lies
 * under the row: a tap on a button reaches the button only. A screen
 * reader has it as one more button after the five, 「「ブラウザを終了」を
 * 出す」 / 「…をしまう」: the flick is no gesture for it. The same words are at the
 * bottom of the tab tree and of the wallet sheet. The bar rises over the
 * page: the page is not made smaller, so it does not jump.
 *
 * While the keyboard is up (typing into a page), the bar is not there at
 * all: in its place under the page is the room the keyboard covers, so the
 * page ends just above the keyboard (the owner, 2026-12-16). Neither phone
 * makes the screen smaller for its keyboard, and a page as tall as its
 * window (a chat with its field at the bottom) knows nothing of it: the
 * field stayed under the keyboard on both (the owner, 2026-12-27). The bar
 * comes back when the keyboard goes, with the words under it put away.
 */
export function BrowserBar(p: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { ms } = useMotion();
  const ink = t.colors.ink;
  const dark = t.scheme === 'dark';
  const foot = Math.max(insets.bottom, 4);
  const height = TOP + ROW + foot;
  // What comes up from under the screen: the words, and the room the phone's own bar needs under them.
  const under = QUIT_HEIGHT + foot;

  const [quit, setQuit] = useState(false);
  const keyboardTop = useKeyboardTop();
  const keyboard = keyboardTop !== null;
  // The keyboard coming up puts the words away, so they are not there when the bar comes back.
  const [hadKeyboard, setHadKeyboard] = useState(keyboard);
  if (keyboard !== hadKeyboard) {
    setHadKeyboard(keyboard);
    if (keyboard) setQuit(false);
  }
  const open = useSharedValue(0);
  const from = useSharedValue(0);
  const settleMs = ms(200);
  useEffect(() => {
    open.set(withTiming(quit ? 1 : 0, { duration: settleMs, easing: easing.out }));
    if (!quit) return;
    const id = setTimeout(() => setQuit(false), QUIT_STAYS);
    return () => clearTimeout(id);
  }, [open, quit, settleMs]);

  const flick = usePanGesture({
    testID: 'bar-flick',
    activeOffsetY: [-10, 10],
    failOffsetX: [-24, 24],
    onActivate: () => {
      from.set(open.value);
    },
    onUpdate: (e) => {
      open.set(Math.min(1, Math.max(0, from.value - e.translationY / QUIT_HEIGHT)));
    },
    onDeactivate: (e) => {
      // By the way the finger went: fast is enough, and so is a quarter of the way. Less than that changes nothing.
      const moved = open.value - from.value;
      const up = e.velocityY < -300 ? true : e.velocityY > 300 ? false : moved > 0.25 ? true : moved < -0.25 ? false : from.value > 0.5;
      // Settle here as well: the state may be what it already was, and then nothing else would move the bar back.
      open.set(withTiming(up ? 1 : 0, { duration: settleMs, easing: easing.out }));
      scheduleOnRN(setQuit, up);
    },
  });

  const barStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -QUIT_HEIGHT * open.value }] }));
  const underStyle = useAnimatedStyle(() => ({ transform: [{ translateY: under * (1 - open.value) }] }));

  /** A tap where the bar has no button: shows the words, or puts them away. */
  const toggle = () => {
    haptic.select();
    setQuit((q) => !q);
  };

  /** A button of the bar puts the words away, then does its own thing. */
  const then = (act: () => void) => () => {
    setQuit(false);
    act();
  };

  if (keyboardTop !== null) return <View testID="keyboard-room" style={{ height: Math.max(0, p.screenHeight - keyboardTop) }} />;

  return (
    <>
      {/* The bar's place under the page. Its height is fixed: the bar is moved, not laid out again, so the page keeps its size. */}
      <View style={{ height }} />
      {/* The bar itself lies over that place, in a box tall enough for where it rises to: a touch outside a view's own
          box does not reach what is drawn there. The box takes no touches itself, so the page under its empty top does. */}
      <GestureDetector gesture={flick}>
        <View pointerEvents="box-none" style={[styles.over, { height: height + QUIT_HEIGHT }]}>
          <Animated.View
            testID="browser-bar"
            style={[
              styles.bar,
              {
                height,
                paddingTop: TOP,
                backgroundColor: t.colors.bg,
                backgroundImage: t.gradients.bar,
                // A pale bar under a page that may be as pale: a hairline and a soft shadow say where the page ends.
                borderTopColor: dark ? 'rgba(150,175,255,0.20)' : 'rgba(31,91,255,0.12)',
                boxShadow: dark ? '0 -8px 24px rgba(0,0,0,0.5)' : '0 -6px 22px rgba(24,72,150,0.14)',
              },
              barStyle,
            ]}
          >
            {/* The row lets a touch between its buttons through to the bar's empty part, which lies under it. */}
            <View testID="bar-row" style={styles.row} accessibilityRole="toolbar" pointerEvents="box-none">
              {/* The two sides of the gem are as wide as each other, so the gem stays in the middle. */}
              <View style={[styles.side, styles.spread]} pointerEvents="box-none">
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={p.tabs > 1 ? tl('開いているタブ。{n}こ', { n: p.tabs }) : tl('開いているタブ')}
                  onPress={then(p.onTabs)}
                  kind="tile"
                  hitSlop={REACH}
                  style={styles.button}
                >
                  <Icon name="tree" size={ICON} color={ink} strokeWidth={2.4} />
                  {p.tabs > 1 ? (
                    <View style={[styles.count, { backgroundColor: t.colors.action }]}>
                      <Text style={[styles.countText, { color: t.colors.onAction }]}>{p.tabs > 99 ? '99' : p.tabs}</Text>
                    </View>
                  ) : null}
                </PressableScale>
                {/* The address button: its sign alone. A screen reader hears the loaded page's domain. */}
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={addressLabel(p.domain, p.warning, p.loading)}
                  onPress={then(p.onAddress)}
                  kind="tile"
                  hitSlop={REACH}
                  style={[styles.button, p.loading && { opacity: 0.55 }]}
                >
                  {p.warning && !p.loading ? (
                    <View style={[styles.alert, { backgroundColor: t.colors.dangerSoft }]}>
                      <Icon name="warning" size={19} color={t.colors.danger} strokeWidth={2.4} />
                    </View>
                  ) : (
                    <Icon name="globe" size={ICON} color={ink} strokeWidth={2.4} />
                  )}
                </PressableScale>
              </View>
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={
                  p.connected
                    ? p.busy > 0
                      ? tl('ウォレット。このサイトにつないでいます。進行中のトランザクション {n}', { n: p.busy })
                      : tl('ウォレット。このサイトにつないでいます')
                    : p.busy > 0
                      ? tl('ウォレット。このサイトにはつないでいません。進行中のトランザクション {n}', { n: p.busy })
                      : tl('ウォレット。このサイトにはつないでいません')
                }
                onPress={then(p.onWallet)}
                kind="tile"
                hitSlop={REACH}
                style={styles.button}
              >
                {/* Its colours flowing and at its full size while this site can see the address; grey, still and a size smaller while it cannot. */}
                {p.connected ? <FlowGem testID="gem" height={GEM_ON} flow={gemFlow} /> : <FlowGem testID="gem-grey" height={GEM_OFF} flow={offFlow(t.scheme)} still />}
                {p.busy > 0 ? (
                  <BusyBadge count={p.busy} />
                ) : p.connected ? (
                  // A green dot on the gem while this site can see the address.
                  <View style={[styles.badge, { backgroundColor: t.colors.ok, borderColor: t.colors.bg }]} />
                ) : null}
              </PressableScale>
              <View style={[styles.side, styles.spread]} pointerEvents="box-none">
                <BarButton icon="reload" label={tl('読み込み直す')} color={ink} onPress={then(p.onReload)} />
                <BarButton icon="back" label={tl('戻る')} color={ink} disabled={!p.canGoBack} onPress={then(p.onBack)} />
              </View>
            </View>
            {/* The whole bar, under the row (it comes after the row for a screen reader, which reads it last). */}
            <Pressable
              testID="bar-empty"
              accessibilityRole="button"
              accessibilityLabel={quit ? tl('「ブラウザを終了」をしまう') : tl('「ブラウザを終了」を出す')}
              accessibilityState={{ expanded: quit }}
              onPress={toggle}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          {/* Under the screen until the bar is flicked up. Not there for a screen reader until then. */}
          <Animated.View
            pointerEvents={quit ? 'auto' : 'none'}
            accessibilityElementsHidden={!quit}
            importantForAccessibility={quit ? 'auto' : 'no-hide-descendants'}
            style={[styles.under, { height: under, paddingBottom: foot, backgroundColor: t.colors.bg }, underStyle]}
          >
            <QuitBrowser look="text" onPress={then(p.onQuit)} />
          </Animated.View>
        </View>
      </GestureDetector>
    </>
  );
}

/** How far the badge's pill grows and shrinks: a tenth each way. */
const SWELL = 0.1;

/** What a screen reader hears for the address button: the loaded page's domain, and a warning or that it is loading. */
function addressLabel(domain: string, warning: boolean, loading: boolean): string {
  if (domain) {
    if (loading) return tl('このページのアドレス：{site}。読み込み中', { site: domain });
    if (warning) return tl('このページのアドレス：{site}。注意があります', { site: domain });
    return tl('このページのアドレス：{site}', { site: domain });
  }
  if (loading) return tl('このページのアドレス。読み込み中');
  if (warning) return tl('このページのアドレス。注意があります');
  return tl('このページのアドレス');
}

/**
 * How many transactions of this account are not finished: a pill of the buttons' blue, flowing fast, ringed in
 * the bar's ground, that grows and shrinks by a tenth so that it is seen beside a gem of nearly the same blue. Only
 * the pill moves: the number keeps its size and its colour, so it can be read the whole time. Still when motion is
 * reduced.
 */
function BusyBadge({ count }: { count: number }) {
  const t = useTheme();
  const flow = t.flow.brand;
  const beat = useBeat();
  const pillStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 + SWELL * beat.value }] }));
  return (
    <View testID="gem-busy" style={styles.busy}>
      <Animated.View testID="gem-busy-pill" style={[StyleSheet.absoluteFill, styles.pill, { borderColor: t.colors.bg }, pillStyle]}>
        <FlowFill flow={flow} period={1000} />
      </Animated.View>
      <Text style={[styles.countText, { color: flow.on }]}>{count > 99 ? '99' : count}</Text>
    </View>
  );
}

function BarButton({ icon, label, color, disabled, onPress }: { icon: IconName; label: string; color: string; disabled?: boolean; onPress: () => void }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      kind="tile"
      hitSlop={REACH}
      style={[styles.button, disabled && { opacity: 0.38 }]}
    >
      <Icon name={icon} size={ICON} color={color} strokeWidth={2.4} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  over: { position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 1 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 8, borderTopWidth: StyleSheet.hairlineWidth },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', zIndex: 1 },
  button: { width: 52, height: ROW, alignItems: 'center', justifyContent: 'center' },
  side: { flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  spread: { justifyContent: 'space-around' },
  under: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16 },
  count: { position: 'absolute', right: 6, top: 0, minWidth: 17, height: 17, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 11, lineHeight: 14, fontFamily: fonts.numeric },
  alert: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  busy: { position: 'absolute', right: 3, top: -2, minWidth: 20, height: 20, paddingHorizontal: 5.5, alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: 10, borderWidth: 1.5, overflow: 'hidden' },
  badge: { position: 'absolute', right: 9, top: 1, width: 12, height: 12, borderRadius: 6, borderWidth: 2 },
});
