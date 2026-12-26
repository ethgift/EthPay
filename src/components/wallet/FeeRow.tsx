import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Skeleton } from '@/components/motion/Skeleton';
import { Icon } from '@/components/ui';
import { priced } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { formatAmount } from '@/core/tokens/amount';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useFeeLevel } from '@/wallet/feeRatio';
import { useFiatFee } from '@/wallet/prices';

type Props = {
  network: Network;
  /** The fee at 1× (guardedQuote); null while it is being worked out. */
  quote: FeeQuote | null;
  /** The ratio chosen on the fee sheet: the row shows the fee at it. */
  ratio: number;
  symbol: string;
  /** Opens the fee sheet; without it the row is not a button (the fee is fixed at 1×). */
  onPress?: () => void;
  /** No fee could be worked out. */
  error?: boolean;
  onRetry?: () => void;
  /** 'screen' on the send screen, 'sheet' on a site's request (smaller, as the rest of that sheet). */
  variant?: 'screen' | 'sheet';
  /** Under the heading 「手数料」, beside what the site takes (Fees): it goes by where it goes, 「ネットワーク」. */
  among?: boolean;
};

/**
 * The heading over what the network and the site take. (Its key is one of its own, with a part that is always empty: 「手数料」
 * alone is the network's fee in the other languages.)
 */
export const feesTitle = (): string => tl('手数料{kinds}', { kinds: '' });
/** One of the rows under it as a screen reader says it, with the heading. */
export const feeSaid = (...parts: (string | null)[]): string => [feesTitle(), ...parts].filter(Boolean).join(tl('、'));

/**
 * The fee row (audit M12, the owner's shape): the fee it will likely cost at the chosen ratio, and a tap opens the
 * fee sheet. When the price of now is in the busiest fifth of the last 30 days the fee is red and larger, in the
 * quietest fifth green; no colour until the 30 days are read.
 */
export function FeeRow({ network, quote, ratio, symbol, onPress, error, onRetry, variant = 'screen', among }: Props) {
  const t = useTheme();
  const { level } = useFeeLevel(network, quote);
  const fiat = useFiatFee(network);
  const sheet = variant === 'sheet';
  const busy = level?.band === 4;
  const quiet = level?.band === 0;
  const color = busy ? t.colors.danger : quiet ? t.colors.ok : t.colors.ink;
  const size = (sheet ? 15 : 16) + (busy ? 4 : 0);
  const fee = quote ? priced(quote, ratio) : null;
  const text = fee ? tl('約 {amount} {symbol}', { amount: formatAmount(fee.likelyFee, 18, 6), symbol }) : null;
  // Under the fee, small: what it comes to in the display currency, when that can be told.
  const converted = fee ? fiat(fee.likelyFee) : null;
  const alone = converted ? tl('手数料 {fee}（{converted}）', { fee: text ?? '', converted }) : tl('手数料 {fee}', { fee: text ?? '' });
  const named = among ? feeSaid(tl('ネットワーク'), text, converted) : alone;
  // (Read by itself while there is no fee yet, or none can be told: the heading is not read.)
  const label = (
    <Text style={[sheet ? styles.labelSheet : styles.label, { color: t.colors.sub }]} accessibilityLabel={among ? feeSaid(tl('ネットワーク')) : undefined}>
      {among ? tl('ネットワーク') : tl('手数料')}
    </Text>
  );

  if (!fee) {
    return (
      <View style={styles.row}>
        {label}
        {error ? (
          <Pressable accessibilityRole="button" onPress={onRetry}>
            <Text style={[styles.value, { color: t.colors.danger }]}>{tl('見積もれませんでした')}</Text>
          </Pressable>
        ) : sheet ? (
          <Text style={[styles.labelSheet, { color: t.colors.ink }]}>{tl('見積もっています')}</Text>
        ) : (
          <Skeleton width={120} height={20} radius={8} />
        )}
      </View>
    );
  }

  return (
    <Pressable
      testID="fee-row"
      accessibilityRole={onPress ? 'button' : 'text'}
      // What the red says, said too (audit A4, C322).
      accessibilityLabel={busy ? `${named}\n${tl('手数料が高い時間です')}` : named}
      accessibilityHint={onPress ? tl('手数料を決める画面を開きます') : undefined}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
    >
      {label}
      <View style={styles.right}>
        <View style={styles.values}>
          <Text style={[t.type.num, styles.value, { color, fontSize: size, lineHeight: size + 6 }]}>{text}</Text>
          {converted ? <Text style={[styles.converted, { color: t.colors.sub }]}>{converted}</Text> : null}
        </View>
        {onPress ? <Icon name="chevronRight" size={18} color={t.colors.sub} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // What does not fit beside its label stands below it, whole: cut to one line, nothing was left of the fee in the phone's
  // larger texts (audit A4, D8).
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 6, minHeight: 44, columnGap: 12 },
  label: { fontSize: 16, fontWeight: '700' },
  labelSheet: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  values: { alignItems: 'flex-end', flexShrink: 1 },
  value: { fontSize: 16 },
  converted: { fontSize: 13, fontWeight: '700' },
});
