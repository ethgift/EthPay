import { Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import { gemFlow, useTheme } from '@/theme';
import { bioNotice, useBioNotice } from '@/wallet/bioNotice';
import { useWeakPinNotice } from '@/wallet/weakPinNotice';

/** Whether this sheet is due (the one-time sheets after it wait for it). */
export const useBioChangedDue = useBioNotice;

/**
 * Once, on the home screen, after the phone dropped EthPay's biometric key because its fingerprints or faces
 * changed: says that biometric unlock was stopped, and how to turn it on again (with the app PIN, audit L3).
 */
export function BioChangedSheet() {
  const t = useTheme();
  const changed = useBioChangedDue();
  // Not on top of the other one-time question.
  const weakPinDue = useWeakPinNotice();
  return (
    <BottomSheet outline={gemFlow} visible={changed && !weakPinDue} onClose={bioNotice.answered} accessibilityLabel={tl('指紋・顔での解除を止めました')}>
      <View style={{ gap: 18 }}>
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 26, textAlign: 'center' }]} accessibilityRole="header">
          {tl('指紋・顔での解除を\n止めました')}
        </Text>
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {tl('スマホの指紋や顔の登録が変わったので、指紋・顔での解除を止めました。心当たりがなければ、スマホの登録を確かめてください。使うには、設定でもう一度オンにしてください（パスコードが要ります）。')}
        </Text>
        <Button label={tl('わかりました')} onPress={bioNotice.answered} />
      </View>
    </BottomSheet>
  );
}
