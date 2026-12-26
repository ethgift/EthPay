import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/ui/Icon';
import { useObscuredTouch } from '@/core/guard/obscuredTouch';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';

export const OBSCURED_LINE = msg('ほかのアプリが画面に重なっているので、押せません。重ねて表示しているアプリを止めてください。');

/**
 * Said at the top of the screen for a few seconds after a touch was thrown away because another app's window lay
 * over the app's (audit L34; Android 11 and below, see core/guard/obscuredTouch). Drawn at the app's root and in
 * every sheet (a sheet is a window of its own and would cover the root's). Takes no touches.
 */
export function ObscuredTouchNotice() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const on = useObscuredTouch();
  if (!on) return null;
  return (
    <View pointerEvents="none" style={[styles.layer, { top: insets.top + 8 }]}>
      <View testID="obscured-touch" style={[styles.box, { backgroundColor: t.colors.warnSoft, boxShadow: t.shadows.float }]} accessibilityLiveRegion="assertive" accessibilityRole="alert">
        <Icon name="warning" size={22} color={t.colors.warn} />
        <Text style={[styles.text, { color: t.colors.warn }]}>{tl(OBSCURED_LINE)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 12, right: 12, zIndex: 30 },
  box: { borderRadius: 20, padding: 14, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  text: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
});
