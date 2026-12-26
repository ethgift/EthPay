import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/** In place of the secret words, when the owner was confirmed but the phone did not give them (audit A4-I47). */
export function WordsUnread({ retry }: { retry: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.box}>
      <Text style={[t.type.body, { color: t.colors.danger }]}>{tl('いまは言葉を読み出せませんでした。もう一度ためしてください。')}</Text>
      <Button label={tl('もう一度ためす')} variant="secondary" onPress={retry} />
    </View>
  );
}

const styles = StyleSheet.create({ box: { gap: 14 } });
