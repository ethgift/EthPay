import { useRouter } from 'expo-router';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

import { DoneRing } from '@/components/motion/DoneRing';
import { haptic } from '@/components/motion/haptics';
import { useToast } from '@/components/motion/Toast';
import { usePress } from '@/components/motion/usePress';
import { useShake } from '@/components/motion/useShake';
import { BackButton, Button, Icon, Screen, StepBar } from '@/components/ui';
import { Sensitive } from '@/components/ui/Sensitive';
import { A11yBlocked } from '@/components/wallet/A11yBlocked';
import { WordsDenied } from '@/components/wallet/WordsDenied';
import { WordsUnread } from '@/components/wallet/WordsUnread';
import { makeWordQuiz } from '@/core/wallet/mnemonic';
import { t as tl, tr } from '@/i18n';
import { flowGlow, flowGradient, fonts, useTheme } from '@/theme';
import { useA11yGuard } from '@/wallet/a11yGuard';
import { trySave } from '@/wallet/trySave';
import { useBackupTarget, useWallet } from '@/wallet/WalletProvider';
import { useSecretWords } from '@/wallet/useSecretWords';

/**
 * Word check after the paper backup: three random positions, four choices
 * each. A small map of the word sheet shows which place is being asked
 * (the same rows of three as on the sheet), so the place can be found by
 * eye. A right answer turns green and the map ticks that place off; a
 * wrong one turns red, shakes, and goes back to the words to look again.
 * Three right answers mark the wallet as backed up on paper.
 */
export default function WordCheckScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const toast = useToast();
  const walletId = useBackupTarget();
  const secret = useSecretWords(walletId);
  const quiz = useMemo(() => (secret.status === 'ready' ? makeWordQuiz(secret.words) : []), [secret]);
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { style: shakeStyle, shake } = useShake();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const answer = (word: string) => {
    const q = quiz[step];
    if (!q || !walletId || picked) return;
    setPicked(word);
    if (word !== q.answer) {
      shake();
      timer.current = setTimeout(() => router.back(), 700);
      return;
    }
    haptic.tap();
    // Show the green answer for a moment before moving on.
    timer.current = setTimeout(async () => {
      setPicked(null);
      if (step + 1 < quiz.length) return setStep(step + 1);
      if (await trySave(toast, () => wallet.markBackedUp(walletId, 'paper'))) setDone(true);
    }, 520);
  };

  if (secret.status === 'blocked') return <A11yBlocked title={tl('いまは言葉を出せません')} names={secret.names} />;

  if (done) {
    return (
      <Screen footer={<Button label={tl('ホームへ')} onPress={() => router.dismissTo('/')} />}>
        <View style={styles.center}>
          <DoneRing state="done" color={t.colors.okFill} onColor="#FFFFFF" accessibilityLabel={tl('バックアップ完了')} />
          <Text style={[styles.doneText, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('バックアップ完了')}
          </Text>
        </View>
      </Screen>
    );
  }

  const q = quiz[step];
  const count = secret.status === 'ready' ? secret.words.length : 12;
  return (
    <Screen stagger={false}>
      <View style={styles.header}>
        <BackButton />
        <StepBar step={[step + 2, quiz.length + 1]} />
        <View style={{ width: 48 }} />
      </View>
      {q ? (
        <>
          <View style={styles.question} accessible accessibilityRole="header" accessibilityLabel={tl('{n}番目の言葉は？', { n: q.position + 1 })}>
            {/* The big number and the words beside it, in the order the language puts them. */}
            {tr('{n}番目の言葉は？', {
              n: (
                <Animated.Text key={q.position} entering={ZoomIn.springify().damping(13).stiffness(220)} style={[styles.num, { color: t.colors.accent }]}>
                  {q.position + 1}
                </Animated.Text>
              ),
            }).map((piece, k) => (
              <Fragment key={k}>{typeof piece === 'string' ? <Text style={[t.type.h1, { color: t.colors.ink }]}>{piece}</Text> : piece}</Fragment>
            ))}
          </View>
          <SlotMap
            count={count}
            asked={q.position}
            cleared={quiz.slice(0, step + (picked === q.answer ? 1 : 0)).map((x) => x.position)}
          />
          <Animated.View key={step} entering={FadeIn.duration(220)} style={[styles.choices, shakeStyle]}>
            {/* Only accessibility tools may read the words (Android 14+; audit R2-M1). */}
            <Sensitive style={styles.rows}>
              {[q.choices.slice(0, 2), q.choices.slice(2, 4)].map((row, r) => (
                <View key={r} style={styles.row}>
                  {row.map((w, c) => (
                    <Choice key={w} word={w} n={r * 2 + c + 1} state={picked !== w ? 'rest' : w === q.answer ? 'right' : 'wrong'} onPress={() => answer(w)} />
                  ))}
                </View>
              ))}
            </Sensitive>
          </Animated.View>
        </>
      ) : secret.status === 'unread' ? (
        <WordsUnread retry={secret.retry} />
      ) : secret.status === 'denied' && secret.retry ? (
        <WordsDenied retry={secret.retry} />
      ) : null}
    </Screen>
  );
}

/**
 * The word sheet in small: one slot per word, three to a row like the
 * sheet. The asked place glows blue with its number; places already
 * answered show a green tick.
 */
function SlotMap({ count, asked, cleared }: { count: number; asked: number; cleared: number[] }) {
  const t = useTheme();
  const small = count > 12;
  const rows: number[][] = [];
  for (let i = 0; i < count; i += 3) rows.push([i, i + 1, i + 2].filter((x) => x < count));
  return (
    <View style={[styles.map, { gap: small ? 6 : 8 }]} aria-hidden>
      {rows.map((row, r) => (
        <View key={r} style={[styles.mapRow, { gap: small ? 6 : 8 }]}>
          {row.map((i) => {
            const size = { height: small ? 20 : 34, borderRadius: small ? 7 : 11 };
            if (i === asked && !cleared.includes(i)) {
              return (
                <Animated.View
                  key={`asked-${i}`}
                  entering={ZoomIn.springify().damping(12).stiffness(240)}
                  style={[styles.slot, size, { backgroundImage: flowGradient(t.flow.brand, 135), boxShadow: flowGlow(t.flow.brand, t.scheme) }]}
                >
                  {small ? null : <Text style={[styles.slotNum, { color: t.flow.brand.on }]}>{i + 1}</Text>}
                </Animated.View>
              );
            }
            if (cleared.includes(i)) {
              return (
                <Animated.View
                  key={`ok-${i}`}
                  entering={ZoomIn.springify().damping(12).stiffness(240)}
                  style={[styles.slot, size, { backgroundColor: t.colors.okSoft }]}
                >
                  <Icon name="check" size={small ? 14 : 20} color={t.colors.ok} strokeWidth={3} />
                </Animated.View>
              );
            }
            return <View key={i} style={[styles.slot, size, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} />;
          })}
        </View>
      ))}
    </View>
  );
}

function Choice({ word, n, state, onPress }: { word: string; n: number; state: 'rest' | 'right' | 'wrong'; onPress: () => void }) {
  const t = useTheme();
  // The word goes into the label only for someone who listens to the screen (audit R2-M1).
  const listening = useA11yGuard().assistOn;
  const press = usePress('scale');
  const bg = state === 'right' ? t.colors.okSoft : state === 'wrong' ? t.colors.dangerSoft : t.colors.surface;
  const fg = state === 'right' ? t.colors.ok : state === 'wrong' ? t.colors.danger : t.colors.ink;
  return (
    <Animated.View style={[{ flex: 1 }, press.animatedStyle]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={listening ? word : tl('{n}番目の候補', { n })}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[styles.choice, { backgroundColor: bg, boxShadow: state === 'rest' ? t.shadows.soft : t.shadows.none }]}
      >
        <Text style={[styles.choiceText, { color: fg }]} numberOfLines={1} adjustsFontSizeToFit>
          {word}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  question: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  num: { fontSize: 100, lineHeight: 112, fontFamily: fonts.numeric },
  map: { alignSelf: 'center', width: 216, marginTop: 'auto' },
  mapRow: { flexDirection: 'row' },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  slotNum: { fontSize: 16, fontFamily: fonts.numeric },
  choices: { marginTop: 'auto' },
  rows: { gap: 14 },
  row: { flexDirection: 'row', gap: 14 },
  choice: { height: 96, borderRadius: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  choiceText: { fontSize: 26, fontFamily: fonts.latinBold, letterSpacing: 0.2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 28 },
  doneText: { fontSize: 28, fontWeight: '800' },
});
