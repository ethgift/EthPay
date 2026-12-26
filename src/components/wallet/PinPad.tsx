import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DoneRing } from '@/components/motion/DoneRing';
import { useMotion } from '@/components/motion/useMotion';
import { useShake } from '@/components/motion/useShake';
import { Icon, NumberPad, sayOnIphone, StepBar, type Step } from '@/components/ui';
import { safeClockNow } from '@/core/guard/clock';
import { NOT_CHECKED_TEXT } from '@/core/vault/keyTrouble';
import { isStorageFull, STORAGE_FULL_CHECK_TEXT } from '@/core/vault/storageFull';
import { PIN_LENGTH } from '@/core/vault/vault';
import { t as tl } from '@/i18n';
import { mixRamp, spring, useTheme } from '@/theme';

import { FlowGem } from '@/components/ui/FlowGem';
import { Sensitive } from '@/components/ui/Sensitive';

/**
 * `clear` empties the dots without a shake (e.g. "now enter it again"). `opened`: the caller has already gone on (the
 * lock screen opens the wallet at once, and its cover plays the done ring: wallet/openingCover); the pad shows nothing
 * more and calls no onDone.
 */
export type PinResult = { kind: 'ok' } | { kind: 'opened' } | { kind: 'clear' } | { kind: 'wrong'; message?: string } | { kind: 'wait'; ms: number };

type Props = {
  title: string;
  /** One small line under the title: what is being confirmed (「5,000 JPYC まで、認証なしで送れるようにします（24時間の合計）。」). */
  detail?: string;
  /** A sentence in the caution colour under the detail: to be read before the PIN is put in (audit R2-L9). */
  warning?: string | null;
  /** One of several entries in a row (set a PIN, then repeat it): `[1, 2]` shows "step 1 of 2" under the title. */
  step?: Step;
  /** Checks the 6 digits. Runs off the key press, so it may take a moment. `started`: what onStart gave. */
  onSubmit: (pin: string, started?: number) => Promise<PinResult>;
  /**
   * Called as the last digit is typed, before anything waits. The lock screens take the wallet's lock count here, so
   * that a lock while the PIN is checked keeps it locked (audit A2-L36).
   */
  onStart?: () => number;
  /** Called after the done animation. */
  onDone?: () => void;
  /** Shows the Face ID / fingerprint key bottom-left. */
  biometric?: { label: string; onPress: () => void };
  /** 「パスコードを忘れた時」, on a whole screen: Face ID / the fingerprint in its place (docs/DEVICE_LOCK.md 3.4). */
  onForgot?: () => void;
  /** Initial wait, e.g. still locked out from an earlier visit. */
  initialWaitMs?: number;
  /**
   * `screen` fills a whole screen (lock, PIN setup) with the app icon's gem
   * on top. `sheet` is the compact form inside a bottom sheet (confirming a
   * send or a change).
   */
  layout?: 'screen' | 'sheet';
};

/** The wait left, in seconds up to a minute, then minutes, then hours (rounded up). */
export function waitText(sec: number): string {
  if (sec <= 60) return tl('あと {n} 秒', { n: sec });
  if (sec <= 60 * 60) return tl('あと {n} 分', { n: Math.ceil(sec / 60) });
  return tl('あと {n} 時間', { n: Math.ceil(sec / 3600) });
}

/** A wait of `ms` from now on the guard's clock; null for none, or when that clock cannot be read. */
function waitFor(ms: number): { until: number; now: number } | null {
  const now = safeClockNow()?.ms;
  return ms > 0 && now !== undefined ? { until: now + ms, now } : null;
}

/**
 * 6-digit PIN entry: title, six dots and the number pad. Each dot pops as it
 * fills. Wrong PIN shakes and clears; a lockout shows a countdown and
 * disables the keys; success shows the done ring (11).
 */
export function PinPad({ title, detail, warning, step, onSubmit, onStart, onDone, biometric, onForgot, initialWaitMs = 0, layout = 'screen' }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { style: shakeStyle, shake } = useShake();
  const [pin, setPin] = useState('');
  const [phase, setPhase] = useState<'idle' | 'checking' | 'done'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  // It holds the keys, and the vault decides again: so it is counted on the vault's own clock, which goes on while the
  // phone sleeps (audit A4-L133). When that clock cannot be read there is no wait here, and only the vault's.
  const [wait, setWait] = useState(() => waitFor(initialWaitMs));
  // The done callback runs after a delay; always call the latest one.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  const waitSec = wait ? Math.ceil(Math.max(0, wait.until - wait.now) / 1000) : 0;
  const until = wait?.until;
  useEffect(() => {
    if (until === undefined) return;
    const id = setInterval(() => {
      const now = safeClockNow()?.ms;
      if (now !== undefined && now < until) return setWait({ until, now });
      setWait(null);
      setMessage(null);
    }, 500);
    return () => clearInterval(id);
  }, [until]);

  // Set at once, not at the next render: a key press handled before the pad re-renders after the sixth digit does not
  // start a second check (audit A3-I6).
  const checking = useRef(false);

  const submit = async (full: string) => {
    checking.current = true;
    setPhase('checking');
    // Before the wait: the app can leave in it, and Android holds its timers until the app is back (audit A2-L36).
    const started = onStart?.();
    // Let the dots render before the (blocking) key derivation starts.
    await new Promise((r) => setTimeout(r, 50));
    // A pad that could not check the PIN says so: no free space (D110, audit A2-L37), or the phone's key store not
    // answering (audit A4-M9). Never 「番号がちがいます」, which would make the owner think the right PIN was wrong.
    const r = await onSubmit(full, started).catch(
      (e: unknown): PinResult => ({ kind: 'wrong', message: tl(isStorageFull(e) ? STORAGE_FULL_CHECK_TEXT : NOT_CHECKED_TEXT) }),
    );
    setPin('');
    // Stays as it is, the keys still held: the screen is going.
    if (r.kind === 'opened') return;
    if (r.kind === 'ok') {
      setPhase('done');
      setTimeout(() => onDoneRef.current?.(), 650);
      return;
    }
    checking.current = false;
    setPhase('idle');
    if (r.kind === 'clear') return;
    shake();
    if (r.kind === 'wait') {
      setWait(waitFor(r.ms));
      setMessage(null);
      sayOnIphone(waitText(Math.ceil(r.ms / 1000)));
    } else {
      const wrong = r.message ?? tl('番号がちがいます');
      setMessage(wrong);
      // Android hears it from the line's live region (audit A4, C272).
      sayOnIphone(wrong);
    }
  };

  const onDigit = (d: string) => {
    if (phase !== 'idle' || checking.current || waitSec > 0) return;
    const next = (pin + d).slice(0, PIN_LENGTH);
    setPin(next);
    setMessage(null);
    if (next.length === PIN_LENGTH) void submit(next);
  };

  const status = waitSec > 0 ? waitText(waitSec) : message;
  const sheet = layout === 'sheet';

  return (
    // Kept from accessibility services that do not declare themselves a tool (Android 14+; audit R2-M4). Not from
    // one that does, nor, on 14 and 15, from gestures a service injects. On 16 a non-tool's press on the keys is
    // thrown away only by a window that keeps other apps' windows off, as every screen and sheet with the pad does,
    // not by this view (Sensitive; audit A2-M1).
    // The PIN sheet also asks other apps' picture-in-picture windows to keep clear of it (Android 13+; D142, A2-L59).
    <Sensitive keepClear={sheet} style={sheet ? styles.sheetRoot : [styles.root, { paddingBottom: insets.bottom + 40, paddingTop: insets.top }]}>
      <View style={sheet ? styles.sheetTop : styles.top}>
        {phase === 'idle' ? (
          <>
            {/* The gem of the app icon alone, with no tile round it, its colours flowing. */}
            {!sheet ? <FlowGem height={GEM} enter /> : null}
            <View style={styles.heading}>
              <Text style={[t.type.title, styles.title, { color: t.colors.ink }]} accessibilityRole="header">
                {title}
              </Text>
              {detail ? <Text style={[styles.detail, { color: t.colors.sub }]}>{detail}</Text> : null}
              {warning ? (
                <Text testID="pin-warning" style={[styles.detail, styles.warning, { color: t.colors.warn, backgroundColor: t.colors.warnSoft }]}>
                  {warning}
                </Text>
              ) : null}
            </View>
            {step ? <StepBar step={step} /> : null}
            <Animated.View
              style={[styles.dots, shakeStyle]}
              accessibilityLabel={tl('{total}桁のうち{n}桁入力済み', { total: PIN_LENGTH, n: pin.length })}
              accessible
            >
              {Array.from({ length: PIN_LENGTH }, (_, i) => (
                <Dot key={i} on={i < pin.length} color={mixRamp(GEM_RUN, i / (PIN_LENGTH - 1))} />
              ))}
            </Animated.View>
            <Text
              style={[t.type.body, styles.status, { color: waitSec > 0 || message ? t.colors.danger : 'transparent' }]}
              accessibilityLiveRegion="polite"
            >
              {status ?? ' '}
            </Text>
            {onForgot && !sheet ? (
              <Pressable accessibilityRole="button" onPress={onForgot} hitSlop={8} style={styles.forgot}>
                <Text style={[styles.detail, { color: t.colors.accent }]}>{tl('パスコードを忘れた時')}</Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <DoneRing
            state={phase === 'done' ? 'done' : 'loading'}
            size={sheet ? 92 : 112}
            accessibilityLabel={phase === 'done' ? tl('確認しました') : tl('確認中')}
          />
        )}
      </View>
      <View style={{ opacity: waitSec > 0 || phase !== 'idle' ? 0.4 : 1 }} aria-disabled={waitSec > 0}>
        <NumberPad
          tone={sheet ? 'sheet' : 'screen'}
          onDigit={onDigit}
          onDelete={() => phase === 'idle' && setPin((p) => p.slice(0, -1))}
          extraKey={
            biometric
              ? { label: biometric.label, node: <Icon name="faceId" size={34} color={t.colors.accent} />, onPress: biometric.onPress }
              : undefined
          }
        />
      </View>
    </Sensitive>
  );
}

/** How tall the gem over the title is. */
const GEM = 92;

// Sky to blue to violet, the colours of the gem on the app icon: the dots run through them as they fill.
const GEM_RUN = ['#4CC3FF', '#1F5BFF', '#8D63FF'] as const;

/** One PIN dot: fills with its colour and pops when its digit is typed. */
function Dot({ on, color }: { on: boolean; color: string }) {
  const t = useTheme();
  const { reduced } = useMotion();
  const p = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    p.set(reduced ? (on ? 1 : 0) : withSpring(on ? 1 : 0, spring.pop));
  }, [on, p, reduced]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 0.4 + 0.6 * p.value }], opacity: Math.min(1, Math.max(0, p.value)) }));
  return (
    <View style={[styles.dot, { backgroundColor: t.colors.mute }]}>
      <Animated.View style={[styles.dotFill, { backgroundColor: color }, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 40 },
  top: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 26 },
  sheetRoot: { paddingHorizontal: 8, gap: 8 },
  // Tall enough for the title, two lines of detail, the dots and the status line; the done ring takes the same room.
  sheetTop: { minHeight: 176, alignItems: 'center', justifyContent: 'center', gap: 16 },
  heading: { alignItems: 'center', gap: 6 },
  title: { fontSize: 22, fontWeight: '800', textAlign: 'center' },
  detail: { fontSize: 15, fontWeight: '700', lineHeight: 22, textAlign: 'center' },
  warning: { fontWeight: '800', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  dots: { flexDirection: 'row', gap: 16 },
  dot: { width: 18, height: 18, borderRadius: 9 },
  dotFill: { width: 18, height: 18, borderRadius: 9 },
  status: { minHeight: 24, textAlign: 'center' },
  forgot: { minHeight: 32, justifyContent: 'center' },
});
