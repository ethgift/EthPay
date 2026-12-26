import { useEffect, useEffectEvent, useRef, useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent, type ViewInstance, type ViewStyle } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { Icon } from '@/components/ui/Icon';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** The secret words' letters, as on a keyboard (q to p, a to l, z to m), and the private key's (0 to 9, a to f). */
const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const HEX = ['1234567890', 'abcdef'];
/** The key that takes a letter back. */
const BACK = 'back';

/** A little over half the room to the next key on each side: between two keys there is no line that presses neither. */
const REACH = { top: 5, bottom: 5, left: 3, right: 3 };
/** How far a finger may slide and still press the key it came down on (points). Up or down, the screen scrolls before that. */
const SLIDES = 40;
/** How long the key that takes a letter back is held down until it goes on by itself, and how often a letter goes then (ms). */
const HELD_AFTER = 500;
const HELD_EVERY = 90;

/**
 * For the field over the keys: it only shows what they typed. The phone's keyboard never comes up for it, nor its paste
 * menu. A text longer than the field shows its end, where the typing is: Android does by itself, the iPhone is told.
 */
export const SHOWN_ONLY = { editable: false, showSoftInputOnFocus: false, lineBreakModeIOS: 'head' } as const;

type Props = {
  /** `letters`: a to z, for the secret words. `hex`: 0 to 9 and a to f, for a private key. */
  kind: 'letters' | 'hex';
  onKey: (ch: string) => void;
  /** One letter back. `held`: one more of a run, the key being held down. */
  onDelete: (held: boolean) => void;
};

/** A finger on a key that is not typed yet, and where it came down. */
type Finger = { id: number; key: string; x: number; y: number };

/**
 * EthPay's own keys for typing a secret: rows of small keys and one to take a letter back. The secret words and a
 * private key are typed on them on every phone (the owner's decision D9 of 2026-12-24, audit A4-L35): the phone's
 * keyboard is an app, often another company's, and what is typed on it can be sent to that company. They are drawn in
 * the app's own window, so they are black in a recording, a shared screen or a cast, which below Android 13 the phone's
 * keyboard is not (audit A2-L49; for that alone they were there first, D140).
 *
 * The rows follow the fingers, not each key its own. React Native gives a press to one part of the screen until every
 * finger is up: with a Pressable for each key, whoever types with both thumbs lost each letter that went down before the
 * last one was up. A key is typed as its finger lifts, or as the next finger comes down: in the order they were pressed.
 */
export function SecretKeys({ kind, onKey, onDelete }: Props) {
  const t = useTheme();
  const rows = kind === 'letters' ? LETTERS : HEX;
  const views = useRef(new Map<string, ViewInstance>());
  /** The one finger whose key is still to be typed. Several touches can come before the next drawing, so not a state alone. */
  const waiting = useRef<Finger | null>(null);
  /** The same, for what is drawn, and for the key that is held down. */
  const [down, setDown] = useState<Finger | null>(null);
  const ran = useRef(false);
  const heard = useRef('');

  const wait = (finger: Finger | null) => {
    waiting.current = finger;
    setDown(finger);
  };
  /** Types the key that waits. The one that takes letters back has done so already if it was held down. */
  const enter = () => {
    const key = waiting.current?.key;
    wait(null);
    if (key === BACK) {
      if (!ran.current) onDelete(false);
    } else if (key) onKey(key);
  };

  const started = ({ nativeEvent: { changedTouches } }: GestureResponderEvent) => {
    // Two fingers that come down in the same moment: the iPhone tells of both together, once for each (RCTSurfaceTouchHandler).
    const told = changedTouches.map((f) => `${f.identifier} ${f.timestamp}`).join();
    if (told === heard.current) return;
    heard.current = told;
    for (const { identifier, pageX, pageY } of changedTouches) {
      // By where the finger is: Android says of every finger that it is on the first one's key (JSTouchDispatcher).
      const key = [...views.current].find(([, view]) => isOn(view, pageX, pageY))?.[0];
      if (!key) continue;
      enter();
      ran.current = false;
      wait({ id: identifier, key, x: pageX, y: pageY });
      haptic.select();
    }
  };
  const moved = ({ nativeEvent: { changedTouches } }: GestureResponderEvent) => {
    const from = waiting.current;
    const now = changedTouches.find((f) => f.identifier === from?.id);
    if (from && now && Math.hypot(now.pageX - from.x, now.pageY - from.y) > SLIDES) wait(null);
  };
  const lifted = ({ nativeEvent: { changedTouches } }: GestureResponderEvent) => {
    if (changedTouches.some((f) => f.identifier === waiting.current?.id)) enter();
  };

  // Held down, the key that takes a letter back goes on, as a keyboard's does (a private key is 64 of them).
  const again = useEffectEvent(() => {
    ran.current = true;
    onDelete(true);
  });
  useEffect(() => {
    if (down?.key !== BACK) return;
    let run: ReturnType<typeof setInterval> | undefined;
    const start = setTimeout(() => {
      run = setInterval(() => again(), HELD_EVERY);
    }, HELD_AFTER);
    return () => {
      clearTimeout(start);
      clearInterval(run);
    };
  }, [down]);

  const place = (key: string) => (view: ViewInstance | null) => {
    if (view) views.current.set(key, view);
    else views.current.delete(key);
  };
  return (
    <View
      testID="secret-keys"
      style={styles.pad}
      hitSlop={REACH}
      // The screen can still take a touch from the keys: one that stops it scrolling, and one that begins to scroll it.
      onStartShouldSetResponder={() => true}
      onResponderStart={started}
      onResponderMove={moved}
      onResponderTerminate={() => wait(null)}
      // Not onResponderEnd: that comes for a touch taken away too.
      onTouchEnd={lifted}
    >
      {rows.map((row, i) => (
        <View key={row} style={styles.row}>
          {[...row].map((ch) => (
            <Key
              key={ch}
              ref={place(ch)}
              label={ch}
              onPress={() => onKey(ch)}
              style={{ backgroundColor: down?.key === ch ? t.colors.accentSoft : t.colors.surface, boxShadow: t.shadows.soft }}
            >
              {/* Larger with the phone's text size only as far as an m still fits its key on a narrow phone. */}
              <Text maxFontSizeMultiplier={1.35} style={[styles.text, { color: t.colors.ink }]}>
                {ch}
              </Text>
            </Key>
          ))}
          {i === rows.length - 1 ? (
            <Key ref={place(BACK)} label={tl('1文字消す')} onPress={() => onDelete(false)} style={styles.wide}>
              <Icon name="backspace" size={24} color={t.colors.ink} />
            </Key>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/**
 * One key. Fingers are the rows' matter (SecretKeys), VoiceOver's press too, as it is a touch in the key's middle. TalkBack
 * presses without one, and so does a keyboard on a cable: `onPress` is for them. A finger never brings about a click.
 */
function Key({ ref, label, onPress, style, children }: { ref: Ref<ViewInstance>; label: string; onPress: () => void; style: ViewStyle; children: ReactNode }) {
  return (
    <View ref={ref} accessible focusable accessibilityRole="button" accessibilityLabel={label} onClick={onPress} style={[styles.key, style]}>
      {children}
    </View>
  );
}

/** Whether this point of the screen is on the key, or in the room around it. `measure` answers at once (React Native's New Architecture). */
function isOn(view: ViewInstance, x: number, y: number): boolean {
  let on = false;
  view.measure((_x, _y, w, h, left, top) => {
    on = x >= left - REACH.left && x < left + w + REACH.right && y >= top - REACH.top && y < top + h + REACH.bottom;
  });
  return on;
}

const styles = StyleSheet.create({
  pad: { gap: 8, marginTop: 4 },
  row: { flexDirection: 'row', justifyContent: 'center', gap: 5 },
  key: { flexBasis: 0, flexGrow: 1, maxWidth: 40, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  wide: { maxWidth: 60, flexGrow: 1.5 },
  text: { fontSize: 20, fontWeight: '700' },
});
