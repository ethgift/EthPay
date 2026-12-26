import { StyleSheet, Text, View, type TextStyle } from 'react-native';

/** The size of a point's dot. */
const DOT = 4;

/**
 * The points of a note, each with a dot before it and read out on its own. The second line of a point stands under its
 * first, not under the dot. The dot is drawn, in the middle of the first line at any text size: an empty line of the same
 * style beside it gives the height. (`fontScale` times the line height does not: Android 14 and later let large text grow
 * by less than that.)
 */
export function Points({ items, color, style }: { items: readonly string[]; color: string; style: TextStyle & { lineHeight: number } }) {
  return items.map((text) => (
    <View key={text} accessible accessibilityLabel={text} style={styles.point}>
      <View style={styles.line}>
        <Text style={style}>{' '}</Text>
        <View testID="point" style={[styles.dot, { backgroundColor: color }]} />
      </View>
      <Text style={[style, styles.text, { color }]}>{text}</Text>
    </View>
  ));
}

const styles = StyleSheet.create({
  point: { flexDirection: 'row', gap: 6, marginLeft: 5 },
  // One line high, not as high as a point of two.
  line: { width: DOT, alignSelf: 'flex-start' },
  dot: { position: 'absolute', top: '50%', width: DOT, height: DOT, marginTop: -DOT / 2, borderRadius: DOT / 2 },
  text: { flex: 1 },
});
