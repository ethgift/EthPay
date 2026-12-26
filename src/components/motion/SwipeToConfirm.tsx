import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { CoinWatermark, type CoinToken } from '@/components/ui/CoinWatermark';
import { GemMark } from '@/components/ui/GemMark';
import { Icon } from '@/components/ui/Icon';
import { t as tl } from '@/i18n';
import { edgeOn, flowSign, spring, useTheme, type Flow } from '@/theme';
import { a11yGuard, useA11yGuard } from '@/wallet/a11yGuard';
import { useOptionalAuthorize } from '@/wallet/authorizeContext';
import type { ConfirmProof } from '@/wallet/humanCheck';
import { Sensitive } from '@/components/ui/Sensitive';

import { FlowFill } from './FlowFill';
import { haptic } from './haptics';
import { useOnSheet } from './surface';
import { useMotion } from './useMotion';

const INSET = 6;
const KNOB = 60;
/** Share of the track the knob must pass before release confirms. */
export const CONFIRM_THRESHOLD = 0.85;

type Props = {
  label: string;
  /** How it was confirmed: a swipe, or the screen reader's "activate" after the app's パスワード認証 (then not asked again). */
  onConfirm: (proof: ConfirmProof) => void;
  /** One plain sentence for the パスワード認証 asked before a screen reader's "activate" confirms (e.g. 「1,000 JPYC を送金します。」). */
  assistPrompt: string;
  /** Red knob and fill for dangerous approvals (docs/SCREENS.md 3-1). */
  danger?: boolean;
  disabled?: boolean;
  /** Change this value to put the knob back at the start. */
  resetKey?: unknown;
  /** The flowing colours of the knob and its trail, e.g. the currency being sent. Sky by default. */
  flow?: Flow;
  /** The currency being sent: its sign sits faintly behind the arrow. Without a currency, the gem of the app icon. */
  coin?: CoinToken;
  /**
   * Milliseconds after it is laid out and can be used (not `disabled`), and after each reset, before the knob takes a
   * finger (audit M17, D72): a request a page has just put up does not take a swipe meant for the one before, nor one
   * whose amount has only just been read (audit A4-C283). Meanwhile the knob grows from faint to full, and the nudge
   * waits. 0 (the default): at once. Disabled again later, it does not wait again.
   */
  armDelayMs?: number;
  /** What is confirmed, in short: when it changes, the wait starts again (audit A4-C283). It confirms once all the same. */
  armKey?: string;
};

/**
 * 06 Swipe to confirm. Drag the knob to the right end to send or sign; a
 * trail of flowing colour (16) follows it across the track, running toward
 * the far end. Releasing early springs it back, and so does the phone taking
 * the touch away before the finger is lifted (audit A4-L51). Confirms once
 * until `resetKey` changes (audit A4-L50).
 *
 * With a screen reader or another assistive service on, a double tap (the
 * "activate" action) confirms too, but only after the app's パスワード認証:
 * a service can send that action by itself (audit R2-H1). With none on,
 * "activate" is not offered and does nothing.
 */
export function SwipeToConfirm({ label, onConfirm, assistPrompt, danger, disabled, resetKey, flow: flowProp, coin, armDelayMs = 0, armKey }: Props) {
  const t = useTheme();
  const onSheet = useOnSheet();
  const { reduced, ms } = useMotion();
  const [width, setWidth] = useState(0);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  // Held at once, before any re-render: two double taps in a row ask once.
  const asking = useRef(false);
  const authorize = useOptionalAuthorize();
  const assist = useA11yGuard().assistOn;
  // What holds when the パスワード認証 asked for "activate" comes back (the request may have changed meanwhile).
  const live = useRef({ disabled, done });
  useEffect(() => {
    live.current = { disabled, done };
  });
  const travel = Math.max(0, width - INSET * 2 - KNOB);
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const held = useSharedValue(0);
  const nudge = useSharedValue(0);
  // Whether the knob takes a finger yet (armDelayMs), and how clear it is drawn meanwhile.
  const [armed, setArmed] = useState(armDelayMs <= 0);
  const arm = useSharedValue(armDelayMs <= 0 ? 1 : 0);
  // Confirmed since the last reset: held where the finger is followed, at once. `done` reaches the gesture only after
  // the next draw, and a touch in between (or one that draw cuts off) must not confirm again (audit A4-L50).
  const decided = useSharedValue(false);

  // Put the knob back when the parent asks for a reset.
  const [lastResetKey, setLastResetKey] = useState(resetKey);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setDone(false);
    if (armDelayMs > 0) setArmed(false);
  }
  const [lastArmKey, setLastArmKey] = useState(armKey);
  if (armKey !== lastArmKey) {
    setLastArmKey(armKey);
    if (armDelayMs > 0) setArmed(false);
  }
  // The wait starts once the track is laid out (it is on screen) and can be used, and again after each reset.
  useEffect(() => {
    if (armed) {
      arm.set(1);
      return;
    }
    arm.set(0);
    if (travel <= 0 || disabled) return;
    if (!reduced) arm.set(withTiming(1, { duration: armDelayMs, easing: Easing.in(Easing.ease) }));
    const id = setTimeout(() => setArmed(true), armDelayMs);
    return () => clearTimeout(id);
  }, [arm, armDelayMs, armKey, armed, disabled, reduced, travel]);
  useEffect(() => {
    decided.set(false);
  }, [decided, resetKey]);
  useEffect(() => {
    if (!done) x.set(withTiming(0, { duration: ms(250) }));
  }, [done, ms, x]);

  useEffect(() => {
    if (reduced || done || disabled || !armed) {
      cancelAnimation(nudge);
      nudge.set(0.5);
      return;
    }
    nudge.set(0);
    nudge.set(withRepeat(
      withSequence(
        withTiming(1, { duration: 650, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 650, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
    ));
    return () => cancelAnimation(nudge);
  }, [armed, disabled, done, nudge, reduced]);

  const finish = () => {
    haptic.thud();
    setDone(true);
    onConfirm({ via: 'swipe' });
  };
  // The screen reader's double tap: never on its own. No one confirms, nothing happens.
  const onAssist = async () => {
    if (disabled || done || !armed || asking.current || !authorize) return;
    asking.current = true;
    let ok = false;
    try {
      if (!(await a11yGuard.assistAllowed())) return;
      setBusy(true);
      ok = await authorize(assistPrompt, undefined, { high: true });
    } finally {
      asking.current = false;
      setBusy(false);
    }
    if (!ok || live.current.disabled || live.current.done) return;
    decided.set(true);
    x.set(travel);
    haptic.thud();
    setDone(true);
    onConfirm({ via: 'assist', authed: true });
  };
  const grab = () => haptic.select();

  const pan = usePanGesture({
    // For tests that swipe with a finger (src/test/swipe.ts).
    testID: `swipe:${label}`,
    enabled: !disabled && !done && !busy && armed && travel > 0,
    activeOffsetX: [-8, 8],
    failOffsetY: [-20, 20],
    onBegin: () => {
      if (decided.value) return;
      start.set(x.value);
      held.set(withSpring(1, spring.press));
      scheduleOnRN(grab);
    },
    onUpdate: (e) => {
      if (decided.value) return;
      x.set(Math.min(travel, Math.max(0, start.value + e.translationX)));
    },
    onDeactivate: (e) => {
      // Decided already: neither again nor back to the start (the PIN may be up for it).
      if (decided.value) return;
      // A finger the phone took away (the power button, a call's screen) was not lifted: nothing is decided (A4-L51).
      if (!e.canceled && x.value >= travel * CONFIRM_THRESHOLD) {
        decided.set(true);
        x.set(withTiming(travel, { duration: reduced ? 0 : 120 }));
        scheduleOnRN(finish);
      } else {
        x.set(reduced ? 0 : withSpring(0, spring.snap));
      }
    },
    onFinalize: () => {
      held.set(withSpring(0, spring.press));
    },
  });

  const knobStyle = useAnimatedStyle(() => ({
    opacity: 0.35 + 0.65 * arm.value,
    transform: [{ translateX: x.value }, { scale: 1 + 0.07 * held.value }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ width: x.value + KNOB + INSET * 2 }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: travel > 0 ? 1 - Math.min(1, (x.value / travel) * 1.6) : 1 }));
  const nudgeStyle = useAnimatedStyle(() => ({
    opacity: 0.3 + 0.7 * nudge.value,
    transform: [{ translateX: 8 * nudge.value }],
  }));

  const flow = danger ? t.flow.danger : (flowProp ?? t.flow.brand);

  return (
    // Kept from accessibility services that do not declare themselves a tool (Android 14+; audit R2-H1): they cannot
    // send it "activate". One that does still can, and on 14 and 15 a gesture any service injects still moves the
    // knob. On 16 a non-tool's swipe is thrown away only by a window that keeps other apps' windows off (the send
    // confirmation and a site's request do), not by this view (Sensitive; audit A2-M1). Other apps' picture-in-picture
    // windows are asked to keep clear of it (Android 13+; D142, audit A2-L59).
    <Sensitive keepClear>
      <View
        accessible
        accessibilityRole={assist ? 'button' : 'adjustable'}
        accessibilityLabel={label}
        accessibilityHint={assist ? tl('ダブルタップすると、顔か指紋、またはパスコードで確かめてから決定します') : tl('右へスワイプすると決定します')}
        aria-disabled={!!disabled || done || busy || !armed}
        accessibilityActions={assist && authorize ? [{ name: 'activate', label }] : []}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'activate') void onAssist();
        }}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        style={[
          styles.track,
          { backgroundColor: onSheet ? t.colors.bg : t.colors.surface, boxShadow: onSheet ? t.shadows.none : t.shadows.soft },
          disabled && { opacity: 0.4 },
        ]}
      >
        <Animated.View style={[styles.fill, fillStyle]}>
          {/* As wide as the track, so the trail uncovers the colours instead of squeezing them. */}
          <View style={[styles.flow, { width }]}>
            <FlowFill flow={flow} direction="right" period={5200} still={!!disabled} />
          </View>
          {/* A black fill gets its hairline on the dark background, as its card does. */}
          {edgeOn(t.scheme, flow.edge) ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.edge, { borderColor: flow.edge }]} /> : null}
        </Animated.View>
        <Animated.View style={[styles.label, labelStyle]} pointerEvents="none">
          {/* The bar keeps its height: large text is made smaller until two lines of it fit (audit A4, J33). */}
          <Text numberOfLines={2} adjustsFontSizeToFit style={[t.type.label, styles.words, { color: danger ? t.colors.danger : t.colors.ink }]}>
            {label}
          </Text>
          <Animated.View style={nudgeStyle}>
            <Icon name="doubleChevron" size={20} color={danger ? t.colors.danger : t.colors.sub} />
          </Animated.View>
        </Animated.View>
        <GestureDetector gesture={pan}>
          <Animated.View style={[styles.knob, knobStyle]}>
            {/* Faint behind the arrow: the sign of the currency being sent, or the gem of the app icon
                where no currency is meant (requests from a site). */}
            {coin ? (
              <View style={styles.coin}>
                <CoinWatermark token={coin} size={46} bare {...flowSign(flow, { white: 0.26, pale: 0.42, own: 0.4 })} />
              </View>
            ) : flowProp ? null : (
              <View style={styles.gem}>
                <GemMark size={50} color="#FFFFFF" opacity={flow.on === '#FFFFFF' ? 0.2 : 0.4} />
              </View>
            )}
            <Icon name={done ? 'check' : 'arrowRight'} color={flow.on} strokeWidth={2.6} />
          </Animated.View>
        </GestureDetector>
      </View>
    </Sensitive>
  );
}

const styles = StyleSheet.create({
  track: { height: 72, borderRadius: 36, overflow: 'hidden', justifyContent: 'center' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 36, overflow: 'hidden' },
  flow: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  gem: { position: 'absolute', top: 6 },
  coin: { position: 'absolute' },
  edge: { borderRadius: 36, borderWidth: 1 },
  label: {
    position: 'absolute',
    inset: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingLeft: 52,
  },
  words: { flexShrink: 1 },
  knob: {
    position: 'absolute',
    left: INSET,
    top: INSET,
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
