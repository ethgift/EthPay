import { StyleSheet, Text } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

type Props = {
  onPress: () => void;
  /** `tile`: on a pale red tile (the tab tree, the wallet sheet). `text`: the red words alone (under the bar). */
  look?: 'tile' | 'text';
};

/**
 * 3-1 「ブラウザを終了」: leaves the browser for the screen it was opened
 * from. The open tabs stay as they are until the app is closed. It is in
 * three places, always in red and always in the same words: fixed at the
 * bottom of the tab tree, fixed at the bottom of the wallet sheet, and
 * under the bar when the bar is flicked up.
 */
export function QuitBrowser({ onPress, look = 'tile' }: Props) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={tl('ブラウザを終了')}
      onPress={onPress}
      style={[styles.button, look === 'tile' ? { backgroundColor: t.colors.dangerSoft } : null]}
    >
      <Text style={[styles.text, { color: t.colors.danger }]}>{tl('ブラウザを終了')}</Text>
    </PressableScale>
  );
}

/** How tall the button is: the bar lifts by this much to show it. */
export const QUIT_HEIGHT = 48;

const styles = StyleSheet.create({
  button: { height: QUIT_HEIGHT, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 16, fontWeight: '800' },
});
