import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { TxRecord } from '@/core/activity/activity';
import { t as tl } from '@/i18n';
import { formatMonthDay } from '@/i18n/dates';
import { useTheme } from '@/theme';

import { TxRow } from './TxRow';

/** The day a transaction belongs under in the history. */
export function dayLabel(at: number, now: number): string {
  const day = (ms: number) => {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const back = Math.round((day(now) - day(at)) / 86_400_000);
  if (back <= 0) return tl('きょう');
  if (back === 1) return tl('きのう');
  return formatMonthDay(at);
}

type Props = {
  /** Finished transactions, newest first. */
  records: TxRecord[];
  linkOf: (r: TxRecord) => string | null;
  onOpenLink: (url: string) => void;
  /** The one a notice led to: its row is lit. */
  litId?: string | null;
  /** Shown on a screen's own background, not in a sheet (TxRow). */
  onScreen?: boolean;
  /** Where the lit row is, from the top of this list: for whoever scrolls the list, to bring it into view. */
  onLitLayout?: (y: number) => void;
};

/**
 * The finished transactions, each day's under its name (きょう, きのう,
 * then the date). The same list in the browser's wallet sheet and on the
 * history screen; whoever shows it does the scrolling.
 */
export function TxHistoryList({ records, linkOf, onOpenLink, litId, onLitLayout, onScreen }: Props) {
  const t = useTheme();
  // The day it is when the list is first shown.
  const [now] = useState(() => Date.now());
  return (
    <View style={styles.list}>
      {records.map((r, i) => {
        const day = dayLabel(r.at, now);
        const first = i === 0 || dayLabel(records[i - 1].at, now) !== day;
        const lit = r.id === litId;
        return (
          <View key={r.id} style={styles.item} onLayout={lit && onLitLayout ? (e) => onLitLayout(e.nativeEvent.layout.y) : undefined}>
            {first ? <Text style={[styles.day, { color: t.colors.sub }]}>{day}</Text> : null}
            <TxRow record={r} link={linkOf(r)} onLink={onOpenLink} lit={lit} onScreen={onScreen} />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  item: { gap: 8 },
  day: { fontSize: 13, fontWeight: '800', marginTop: 4 },
});
