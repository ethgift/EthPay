import { StyleSheet, Text, View } from 'react-native';

import { CheckMark } from '@/components/motion/CheckMark';
import { PressableScale } from '@/components/motion/PressableScale';
import { useTheme } from '@/theme';

type Props = {
  label: string;
  ticked: boolean;
  onChange: (ticked: boolean) => void;
  /** For a whole sentence, a little smaller than a word or two. */
  sentence?: boolean;
};

/** A box to tick before going on, with what is agreed to beside it: the whole row is the checkbox. */
export function TickRow({ label, ticked, onChange, sentence }: Props) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="checkbox"
      accessibilityState={{ checked: ticked }}
      accessibilityLabel={label}
      onPress={() => onChange(!ticked)}
      style={[styles.tick, { backgroundColor: ticked ? t.colors.accentSoft : t.colors.bg }]}
    >
      {/* The row is the checkbox; the drawing in it is not a second one. */}
      <View aria-hidden style={[styles.box, { borderColor: ticked ? t.colors.accent : t.colors.sub }]}>
        <CheckMark checked={ticked} size={28} />
      </View>
      <Text style={[styles.text, sentence && styles.sentence, { color: t.colors.ink }]}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  tick: { minHeight: 60, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 14 },
  // A line round the box: empty, it must still read as a box to tick.
  box: { width: 32, height: 32, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, fontSize: 18, fontWeight: '800' },
  sentence: { fontSize: 16, lineHeight: 23 },
});
