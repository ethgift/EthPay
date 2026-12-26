import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import type { Hex } from 'viem';

import { DoneRing } from '@/components/motion/DoneRing';
import { Button, Icon, Screen } from '@/components/ui';
import { QrCode } from '@/components/wallet/QrCode';
import { formatAmount } from '@/core/tokens/amount';
import { formatTime } from '@/i18n/dates';
import { t as tl } from '@/i18n';
import { alpha, tokenAccent, tokenColor, useTheme } from '@/theme';
import { answerOf, useWaitingPayments, useWatchState, watchedOf } from '@/wallet/sponsoredWatch';

/**
 * A 「手数料はお店」 payment QR opened again from the home screen's 「お店への支払いが進行中です」 (2026-12-16, the
 * owner): the customer closed it before the register read it. The same QR while the signature may still be used, and
 * what came of it once it is used or has run out (the watch, sponsoredWatch, goes on whatever screen is open). Only
 * what this run of the app kept in memory is shown: nothing is signed here.
 */
export default function SponsoredAnswerScreen() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ digest?: string }>();
  const digest = typeof params.digest === 'string' && /^0x[0-9a-fA-F]{64}$/.test(params.digest) ? (params.digest as Hex) : null;
  // Read again whenever a watch changes (its answer is dropped once the signature is used or runs out).
  useWaitingPayments();
  const state = useWatchState(digest);
  const w = digest ? watchedOf(digest) : null;
  const text = digest ? answerOf(digest) : null;
  const title = tl('お店に支払う');
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!digest || !w) {
    return (
      <Screen title={title} back="close" onBack={close} footer={<Button label={tl('とじる')} onPress={close} />}>
        <Text style={[styles.body, { color: t.colors.sub }]}>{tl('この支払いQRコードは、もう出せません。')}</Text>
      </Screen>
    );
  }

  const { token, order } = w;
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const amountText = formatAmount(order.amount, token.decimals, token.decimals);
  const amount = (
    <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${amountText} ${token.symbol}`}>
      {amountText}
      <Text style={styles.symbol}> {token.symbol}</Text>
    </Text>
  );

  if (state.kind === 'done') {
    return (
      <Screen footer={<Button label={tl('ホームへ')} onPress={close} />}>
        <View style={styles.center}>
          <DoneRing state="done" size={120} color={a.main} onColor={a.on} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('支払いました')} />
          <Text style={[styles.centerTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {tl('支払いました')}
          </Text>
          {amount}
          <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('手数料は、お店が払いました')}</Text>
        </View>
      </Screen>
    );
  }

  if (state.kind === 'checking') {
    // Its time is over and the chain has not said yet whether the shop was paid (audit A4-L84): no QR any more.
    const checking = tl('期限が切れました。お店に届いたかどうかを確かめています。');
    return (
      <Screen title={title} back="close" onBack={close}>
        <View style={styles.center} accessibilityLiveRegion="polite">
          {amount}
          <DoneRing state="loading" size={72} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={checking} />
          <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]}>{checking}</Text>
        </View>
      </Screen>
    );
  }

  if (state.kind === 'gone' || state.kind === 'expired') {
    return (
      <Screen title={title} back="close" onBack={close} footer={<Button label={tl('とじる')} onPress={close} />}>
        <View style={styles.center}>
          <View style={[styles.stop, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={44} color={t.colors.danger} />
          </View>
          <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]} accessibilityLiveRegion="polite">
            {state.kind === 'gone' || state.unsettled ? tl('この署名は使えなくなりました。お店の人に、入金を確かめてもらってください。') : tl('期限が切れました。お店には届いていません。')}
          </Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen title={title} back="close" onBack={close} scroll stagger={false}>
      {amount}
      {text ? (
        <>
          <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]}>{tl('支払いQRコードです。\nお店の人に読み取ってもらってください。')}</Text>
          {/* Drawn at once, as on the payment screen (no entering animation that could stop on a blank frame). */}
          <View>
            <QrCode value={text} token={token} color={c} size={300} />
          </View>
        </>
      ) : (
        <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]}>{tl('アプリを開き直したため、この支払いQRコードはもう出せません。')}</Text>
      )}
      <View style={[styles.wait, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
        <DoneRing state="loading" size={26} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('待っています')} />
        <Text style={[styles.waitText, { color: t.colors.ink }]}>{tl('お店が送るのを待っています')}</Text>
      </View>
      <Text style={[styles.sub, { color: t.colors.sub, textAlign: 'center' }]}>
        {tl('この署名は {time} まで使えます。お店が送らなかったと言っても、それまでは払い直さないでください。', { time: formatTime(Number(w.deadline) * 1000) })}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  centerTitle: { fontSize: 28, fontWeight: '800', textAlign: 'center' },
  stop: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: 16, fontWeight: '700', lineHeight: 25 },
  sub: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  amount: { fontSize: 48, lineHeight: 54, textAlign: 'center' },
  symbol: { fontSize: 22 },
  wait: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 22, borderRadius: 30 },
  waitText: { fontSize: 16, fontWeight: '800' },
});
