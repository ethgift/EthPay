import { StyleSheet, Text, View } from 'react-native';

import { bandOf, percentileRank } from '@/core/chain/gasStats';
import { language, localeTag, t as tl } from '@/i18n';
import { useTheme } from '@/theme';

import { BAND_COLORS } from './gasColors';

/** Monday first, as a Japanese calendar reads; weekHeat's rows start on Sunday. */
const ROWS = [
  { day: 1, label: '月' }, // i18n: skip
  { day: 2, label: '火' }, // i18n: skip
  { day: 3, label: '水' }, // i18n: skip
  { day: 4, label: '木' }, // i18n: skip
  { day: 5, label: '金' }, // i18n: skip
  { day: 6, label: '土' }, // i18n: skip
  { day: 0, label: '日' }, // i18n: skip
] as const;

/** A weekday's short name as the row shows it: the Japanese one above (also the row's testID), else Intl's in the app's language. */
function dayName(day: number, label: string): string {
  if (language() === 'ja') return label;
  // 1 January 2023 was a Sunday.
  return new Intl.DateTimeFormat(localeTag(), { weekday: 'short' }).format(new Date(2023, 0, 1 + day));
}

type Props = {
  /** weekHeat: the average price for each weekday (0 Sunday) and hour of the last four weeks; null where none. */
  heat: readonly (readonly (number | null)[])[];
};

/**
 * 「曜日と時刻ごとの混み具合」: a row for each weekday and a cell for each hour, coloured by which fifth of the cells
 * its average falls in (the meter's five colours: quiet green to busy red). On the phone's own clock.
 */
export function GasHeatmap({ heat }: Props) {
  const t = useTheme();
  const values = heat.flat().filter((v): v is number => v !== null);
  return (
    <View style={styles.wrap} accessible accessibilityRole="image" accessibilityLabel={tl('曜日と時刻ごとの混み具合の表')}>
      <View style={styles.row}>
        <View style={styles.dayCell} />
        <View style={styles.hours}>
          {[0, 6, 12, 18].map((h) => (
            <Text key={h} style={[styles.hourText, styles.hourMark, { color: t.colors.sub, left: `${(h / 24) * 100}%` }]}>
              {h}
            </Text>
          ))}
        </View>
      </View>
      {ROWS.map(({ day, label }) => (
        <View key={day} style={styles.row} testID={`heat-${label}`}>
          <Text style={[styles.dayCell, styles.dayText, { color: t.colors.sub }]}>{dayName(day, label)}</Text>
          <View style={styles.cells}>
            {(heat[day] ?? []).map((v, h) => (
              <View key={h} style={[styles.cell, { backgroundColor: v === null ? t.colors.raise : BAND_COLORS[bandOf(percentileRank(values, v))] }]} />
            ))}
          </View>
        </View>
      ))}
      <View style={styles.legend}>
        <Text style={[styles.hourText, { color: t.colors.sub }]}>{tl('空いている')}</Text>
        {BAND_COLORS.map((c) => (
          <View key={c} style={[styles.swatch, { backgroundColor: c }]} />
        ))}
        <Text style={[styles.hourText, { color: t.colors.sub }]}>{tl('混んでいる')}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 3 },
  row: { flexDirection: 'row', alignItems: 'center' },
  dayCell: { width: 22 },
  dayText: { fontSize: 12, fontWeight: '800' },
  hours: { flex: 1, height: 16 },
  hourText: { fontSize: 11, fontWeight: '700' },
  hourMark: { position: 'absolute', top: 0 },
  cells: { flex: 1, flexDirection: 'row', gap: 2 },
  cell: { flex: 1, height: 14, borderRadius: 3 },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 6 },
  swatch: { width: 16, height: 10, borderRadius: 3 },
});
