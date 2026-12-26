import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Hourglass } from '@/components/motion/Hourglass';
import { Icon } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';

/**
 * Home: this account has transactions on their way or waiting on this network (the send screen's, sites', coupons',
 * a shop's: one line for all of them). A card above 最近の送金 says how many; tapping it opens 2-5 履歴, where each can
 * be looked at, made faster or cancelled. Its hourglass runs and turns over while they are under way. Nothing when
 * there are none.
 */
export function InProgressCard({ count, onPress }: { count: number; onPress: () => void }) {
  const t = useTheme();
  if (count <= 0) return null;
  const text = tl('進行中の取引があります（{n} 件）', { n: count });
  return (
    <Pressable
      testID="in-progress-card"
      accessibilityRole="button"
      accessibilityLabel={text}
      onPress={onPress}
      style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <View style={[styles.icon, { backgroundColor: t.colors.accentSoft }]}>
        <Hourglass size={22} color={t.colors.accent} strokeWidth={2.6} />
      </View>
      <Text style={[styles.text, { color: t.colors.ink }]} numberOfLines={2}>
        {text}
      </Text>
      <Icon name="chevronRight" size={20} color={t.colors.sub} strokeWidth={2.6} />
    </Pressable>
  );
}

/**
 * Home: a 「手数料はお店」 payment this account signed is waiting for the shop to send it (2026-12-16, the owner). The
 * watch goes on whatever screen is open; the card goes away when the payment is in a block (it is then among the
 * latest sends) or the signature can no longer be used. One card for each such payment, with its amount and symbol,
 * and until when not to pay again (audit A4-L72: the closing screen says so, but not when the lock closed it).
 * `from`: which address paid, and where, when it is not the one on the screen.
 * `onPress`: opens its answer QR again (there is one while the app has not been started again since it was signed).
 */
export function ShopPaymentCard({ amount, until, from, onPress }: { amount: string; until: string; from?: string; onPress?: () => void }) {
  const t = useTheme();
  const title = tl('お店への支払いが進行中です');
  const wait = tl('{time} まで、払い直さないでください', { time: until });
  const sub = onPress ? tl('タップすると、支払いQRコードをもう一度出せます') : tl('お店が送ると、自動で支払い済みになります');
  return (
    <Pressable
      testID="shop-payment-card"
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={[title, amount, from, wait].filter(Boolean).join(' ')}
      accessibilityHint={sub}
      accessibilityLiveRegion="polite"
      disabled={!onPress}
      onPress={onPress}
      style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <View style={[styles.icon, { backgroundColor: t.colors.accentSoft }]}>
        <Hourglass size={22} color={t.colors.accent} strokeWidth={2.6} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.text, { color: t.colors.ink }]} numberOfLines={2}>
          {title}
        </Text>
        <Text style={[styles.amount, { color: t.colors.ink }]} numberOfLines={1}>
          {amount}
        </Text>
        {from ? (
          <Text style={[styles.sub, { color: t.colors.ink }]} numberOfLines={1}>
            {from}
          </Text>
        ) : null}
        <Text style={[styles.sub, { color: t.colors.warn }]}>{wait}</Text>
        <Text style={[styles.sub, { color: t.colors.sub }]} numberOfLines={2}>
          {sub}
        </Text>
      </View>
      {onPress ? <Icon name="chevronRight" size={20} color={t.colors.sub} strokeWidth={2.6} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { minHeight: 64, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 32, flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, fontSize: 16, fontWeight: '700', lineHeight: 22 },
  amount: { fontSize: 15, fontWeight: '800', lineHeight: 20 },
  sub: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
});
