import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Icon } from '@/components/ui';
import { DISPLAY_CURRENCIES, type DisplayCurrency } from '@/core/chain/priceFeeds';
import { t as tl } from '@/i18n';
import { useSetting } from '@/store/settings';
import { useTheme } from '@/theme';
import { trySave } from '@/wallet/trySave';

/** The label of the display currency, for the settings row. */
export function currencyLabel(c: DisplayCurrency): string {
  return DISPLAY_CURRENCIES.find((x) => x.value === c)?.label ?? '';
}

/**
 * 「表示する通貨」: 円 (the default), ドル, ユーロ, or ETH (no conversion). Fees are also shown in it, from Chainlink's
 * prices read on Ethereum through the app's own connection; on a test network, or where the fee is not paid in
 * ETH, nothing is converted.
 */
export function CurrencySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const toast = useToast();
  const [currency, setCurrency] = useSetting('displayCurrency');
  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={tl('表示する通貨')}>
      <View style={{ gap: 10 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('表示する通貨')}</Text>
        {DISPLAY_CURRENCIES.map((c) => {
          const on = c.value === currency;
          return (
            <Pressable
              key={c.value}
              role="radio"
              aria-checked={on}
              onPress={() => {
                onClose();
                void trySave(toast, () => setCurrency(c.value));
              }}
              style={[styles.choice, { backgroundColor: on ? t.colors.accentSoft : t.colors.bg }]}
            >
              <Text style={[styles.label, { color: on ? t.colors.accent : t.colors.ink }]}>{tl(c.label)}</Text>
              {on ? <Icon name="check" color={t.colors.accent} /> : null}
            </Pressable>
          );
        })}
        <Text style={[styles.note, { color: t.colors.sub }]}>{tl('手数料をこの通貨でも表示します。ETH は換算しません。')}</Text>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  choice: { height: 60, borderRadius: 20, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center' },
  label: { flex: 1, fontSize: 18, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
