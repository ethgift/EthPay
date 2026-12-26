import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import { gemFlow, useTheme } from '@/theme';
import { useWeakPinNotice, weakPinNotice } from '@/wallet/weakPinNotice';

/** D54: once, after an unlock with a PIN that is easy to guess, asks whether to change it. */
export function WeakPinSheet() {
  const t = useTheme();
  const router = useRouter();
  const due = useWeakPinNotice();
  return (
    <BottomSheet outline={gemFlow} visible={due} onClose={() => weakPinNotice.answered()} accessibilityLabel={tl('パスコードを変えませんか')}>
      <View style={{ gap: 18 }}>
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 26, textAlign: 'center' }]} accessibilityRole="header">
          {tl('パスコードを変えませんか？')}
        </Text>
        <Text style={[t.type.body, { color: t.colors.sub, textAlign: 'center' }]}>
          {tl('いまの番号は、同じ数字、順番の数字、日付に見える番号などで、当てられやすい番号です。')}
        </Text>
        <Button
          label={tl('変える')}
          onPress={() => {
            weakPinNotice.answered();
            router.push('/settings/pin');
          }}
        />
        <Button label={tl('あとで')} variant="secondary" onPress={() => weakPinNotice.answered()} />
      </View>
    </BottomSheet>
  );
}
