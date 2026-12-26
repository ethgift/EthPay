import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useMotion } from '@/components/motion/useMotion';
import { inProgressState, type TxRecord } from '@/core/activity/activity';
import { t as tl } from '@/i18n';
import { easing, useTheme } from '@/theme';

import { TxRow } from './TxRow';

type Props = {
  /** The account's unfinished transactions, in the order they go out. */
  records: TxRecord[];
  /** Every record: how one that has just left `records` ended is read from here. */
  all: TxRecord[];
  linkOf: (r: TxRecord) => string | null;
  onOpenLink: (url: string) => void;
  /**
   * A row was tapped: what can be done about that transaction. Not one that is not in `all` (an own send whose number is
   * still asked for): nothing can be done about it yet, and its card would come up by itself later (J16).
   */
  onPick: (id: string) => void;
};

/** The space between two rows; a row that closes takes it along. */
const GAP = 8;
/** How long a row that has ended shows how it ended before it closes, in ms. */
const SHOWS_END = 1500;
const FLASH = 420;
const SHUT = 380;

/**
 * 「進行中」: the transactions that are not finished, under their count.
 * Draws nothing when there are none.
 *
 * One that ends while the list is in view does not just vanish. Its row
 * turns to the colour of how it ended (green and a check for 完了, red
 * for 失敗, grey for the rest) under a flash of light, stays a moment,
 * then closes upward and fades; the rows under it move up into its place.
 */
export function TxProgress({ records, all, linkOf, onOpenLink, onPick }: Props) {
  const t = useTheme();
  const ids = records.map((r) => r.id);
  const [seen, setSeen] = useState(ids);
  const [closing, setClosing] = useState<string[]>([]);
  if (ids.length !== seen.length || ids.some((id, i) => id !== seen[i])) {
    setSeen(ids);
    const ended = seen.filter((id) => !ids.includes(id) && all.some((x) => x.id === id && !inProgressState(x.state)));
    if (ended.length) setClosing((c) => [...c, ...ended.filter((id) => !c.includes(id))]);
  }
  const closers = closing.map((id) => all.find((x) => x.id === id)).filter((x): x is TxRecord => !!x && !inProgressState(x.state));
  if (!records.length && !closers.length) return null;
  return (
    <View style={styles.list}>
      <Text accessibilityRole="header" style={[styles.section, { color: t.colors.sub }]}>
        {records.length ? tl('進行中 {n}', { n: records.length }) : tl('進行中')}
      </Text>
      {closers.map((r) => (
        <ClosingRow key={r.id} record={r} link={linkOf(r)} onLink={onOpenLink} onGone={() => setClosing((c) => c.filter((id) => id !== r.id))} />
      ))}
      {records.map((r) => (
        <TxRow key={r.id} record={r} link={linkOf(r)} onLink={onOpenLink} onPress={all.some((x) => x.id === r.id) ? () => onPick(r.id) : undefined} />
      ))}
    </View>
  );
}

/** A row in the moment its transaction ended: it shows how, then closes. */
function ClosingRow({ record, link, onLink, onGone }: { record: TxRecord; link: string | null; onLink: (url: string) => void; onGone: () => void }) {
  const { ms } = useMotion();
  const [height, setHeight] = useState<number | null>(null);
  const flash = useSharedValue(1);
  const shut = useSharedValue(0);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });
  const flashMs = ms(FLASH);
  const shutMs = ms(SHUT);
  useEffect(() => {
    const done = () => gone.current();
    flash.set(withTiming(0, { duration: flashMs, easing: easing.out }));
    shut.set(withDelay(SHOWS_END, withTiming(1, { duration: shutMs, easing: easing.standard }, (finished) => finished && scheduleOnRN(done))));
  }, [flash, flashMs, shut, shutMs]);
  const box = useAnimatedStyle(() => ({
    opacity: 1 - shut.value,
    marginBottom: -GAP * shut.value,
    ...(height === null ? null : { height: height * (1 - shut.value) }),
  }));
  const light = useAnimatedStyle(() => ({ opacity: 0.6 * flash.value }));
  return (
    <Animated.View testID={`closing-${record.id}`} style={[styles.closing, box]}>
      <View onLayout={(e) => height === null && setHeight(e.nativeEvent.layout.height)}>
        <TxRow record={record} link={link} onLink={onLink} ended />
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, light]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  list: { gap: GAP },
  section: { fontSize: 14, fontWeight: '800' },
  closing: { overflow: 'hidden' },
  flash: { borderRadius: 18, backgroundColor: '#FFFFFF' },
});
