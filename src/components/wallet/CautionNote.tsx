import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/ui';
import { useTheme } from '@/theme';

/** One sentence in the caution colour, with the warning mark: something to stop and think about before going on. */
export function CautionNote({ text, testID, style }: { text: string; testID?: string; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View testID={testID} style={[styles.box, { backgroundColor: t.colors.warnSoft }, style]}>
      <Icon name="warning" size={22} color={t.colors.warn} />
      <Text style={[styles.text, { color: t.colors.warn }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 20, padding: 14, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  text: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
});
