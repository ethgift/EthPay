import { useRouter, type Href } from 'expo-router';
import { useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';

export type SettingsRowProps = {
  icon: IconName;
  label: string;
  value?: string;
  /** A small grey line under the name, saying what a press does. */
  note?: string;
  href?: Href;
  onPress?: () => void;
  /** A tile of the app icon's glass for the management rows; plain rows get a soft circle. */
  pane?: string;
  /** Shown instead of the icon, e.g. the app's own mark. */
  leading?: ReactNode;
};

/**
 * One row of the settings list: an icon, the name, and the value at the right. In a long language (German, French)
 * a name and value that do not fit side by side are not cut: the name wraps, and the value goes to its own line
 * under the name (question 1 of the 2026-12-14 emulator check, owner's decision 2026-12-15). Which it is, is read
 * from where the value was laid out: below the name, it is on a line of its own.
 */
export function SettingsRow({ icon, label, value, note, href, onPress, pane, leading }: SettingsRowProps) {
  const t = useTheme();
  const router = useRouter();
  const go = onPress ?? (href ? () => router.push(href) : undefined);
  const [stacked, setStacked] = useState(false);
  const labelBottom = useRef<number | null>(null);
  const valueTop = useRef<number | null>(null);
  const decide = () => {
    if (labelBottom.current === null || valueTop.current === null) return;
    // Side by side the two are centred on one line, a few points apart at most; wrapped, the value starts below.
    setStacked(valueTop.current >= labelBottom.current - 4);
  };
  const onLabel = (e: LayoutChangeEvent) => {
    labelBottom.current = e.nativeEvent.layout.y + e.nativeEvent.layout.height;
    decide();
  };
  const onValue = (e: LayoutChangeEvent) => {
    valueTop.current = e.nativeEvent.layout.y;
    decide();
  };
  return (
    <Pressable
      accessibilityRole={go ? 'button' : 'text'}
      disabled={!go}
      onPress={go}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.colors.raise }]}
    >
      {leading ?? (
        <View style={[styles.icon, pane ? { backgroundImage: pane, borderRadius: 15 } : { backgroundColor: t.colors.raise }]}>
          <Icon name={icon} size={24} color={pane ? '#FFFFFF' : t.colors.ink} strokeWidth={2.4} />
        </View>
      )}
      <View style={styles.texts}>
        <Text style={[styles.label, { color: t.colors.ink }]} onLayout={onLabel}>
          {label}
        </Text>
        {value ? (
          <Text style={[styles.value, stacked ? styles.valueUnder : styles.valueBeside, { color: t.colors.sub }]} numberOfLines={stacked ? 2 : 1} onLayout={onValue}>
            {value}
          </Text>
        ) : null}
        {note ? <Text style={[styles.note, { color: t.colors.sub }]}>{note}</Text> : null}
      </View>
      {go ? <Icon name="chevronRight" size={20} color={t.colors.sub} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 68, paddingHorizontal: 20, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 14 },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  // The name and the value share a line while both fit; the value wraps under the name when they do not.
  texts: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 2 },
  label: { fontSize: 18, fontWeight: '800', lineHeight: 24, flexShrink: 1 },
  value: { flexShrink: 1, fontSize: 16, fontWeight: '700', lineHeight: 22 },
  valueBeside: { marginLeft: 'auto', textAlign: 'right' },
  valueUnder: { marginLeft: 0, textAlign: 'left' },
  // As wide as the row's words: always on a line of its own.
  note: { width: '100%', fontSize: 13, fontWeight: '700', lineHeight: 18 },
});
