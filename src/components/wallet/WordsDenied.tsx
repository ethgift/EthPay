import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/**
 * In place of the secret words, when the owner was not confirmed: also by leaving the app while the PIN was asked for,
 * which counts as a no (C289). The question comes again on the button only (audit A4-J184: the check of the words was
 * an empty screen). Without a wallet there is nothing to ask for again.
 */
export function WordsDenied({ retry }: { retry?: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.box}>
      <Text style={[t.type.body, { color: t.colors.danger }]}>{tl('本人確認ができなかったので表示できません')}</Text>
      {retry ? <Button label={tl('もう一度ためす')} variant="secondary" onPress={retry} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ box: { gap: 14 } });
