// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { Button, Icon, Pill, Screen } from '@/components/ui';
import { KeepClear } from '@/components/ui/Sensitive';
import { TokenBackdrop } from '@/components/wallet/TokenBackdrop';
import { activeAccount } from '@/core/accounts/accounts';
import { useProtectedSurface } from '@/core/guard/protect';
import { payTx } from '@/core/shop/contract/calls';
import { setHidden } from '@/core/shop/contract/known';
import type { PayPayload } from '@/core/shop/contract/payload';
import type { Use } from '@/core/shop/contract/ticket';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken } from '@/core/tokens/registry';
import { alpha, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { getKnownShopsStore } from '@/wallet/protectedStores';
import { shopPayDraft, useShopPayDraft } from '@/wallet/shopChain';
import { payBusy, payQuestion, REFUSAL_TEXT, useShopPay, type Ready } from '@/wallet/shopPay';
import { useFeeQuote } from '@/wallet/shopTx';
import { useWallet } from '@/wallet/WalletProvider';

const short = (a: string) => `${a.slice(0, 6)}・・・${a.slice(-4)}`;

/**
 * お店に支払う (docs/SHOP_CONTRACT.md): the order a shop's QR carried.
 * The screen only offers the swipe once the wallet has made sure of the
 * contract, the till's signature, the token and the coupons (shopPay.ts).
 * It says what will leave the wallet, to which shop, what coupons go in
 * and what is expected back, and whether the wallet has paid here before.
 */
export default function ShopPayScreen() {
  const t = useTheme();
  // Other apps' windows kept off the swipe that pays (audit L34, A4-L76).
  useProtectedSurface('confirm');
  const router = useRouter();
  const wallet = useWallet();
  const account = activeAccount(wallet.accounts);
  const payload = useShopPayDraft();
  const { check, phase, pay, recheck } = useShopPay(payload, account);
  const [more, setMore] = useState(false);

  // The order belongs to this visit: leaving the screen forgets it.
  useEffect(() => () => shopPayDraft.set(null), []);

  const close = () => router.dismissTo('/');

  if (!payload || !account) {
    return (
      <Screen title="お店に支払う" back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>お支払いの内容がありません。お店のQRコードを、もう一度読み取ってください。</Text>
      </Screen>
    );
  }

  // A payment that is out stays "sent" until the chain says how it ended: nothing read meanwhile takes that screen away.
  if (phase.kind === 'slow' && phase.step === 'pay' && check.kind !== 'ready') {
    return (
      <Screen
        footer={
          <>
            <Button label="もう一度たしかめる" variant="secondary" icon="reload" onPress={() => void recheck()} />
            <Button label="ホームへ" onPress={close} />
          </>
        }
      >
        <View style={styles.center}>
          <DoneRing state="loading" size={96} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="送りました" />
          <Text style={[styles.centerTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            送りました
          </Text>
          <Text style={[styles.body, { color: t.colors.sub, textAlign: 'center' }]}>
            支払いの取引は出ていますが、まだブロックに入ったことを確かめられていません。お店の画面が「受け取りました」になるか、少し待ってから、もう一度たしかめてください。もう一度払う必要はありません。
          </Text>
        </View>
      </Screen>
    );
  }

  if (check.kind === 'loading') {
    return (
      <Screen title="お店に支払う" back="close">
        <View style={styles.center} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={72} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="確かめています" />
          <Text style={[styles.centerText, { color: t.colors.ink }]}>お店を確かめています</Text>
        </View>
      </Screen>
    );
  }

  if (check.kind === 'refused') {
    return (
      <Screen
        title="お店に支払う"
        back="close"
        footer={
          <>
            {check.reason === 'offline' ? <Button label="もう一度たしかめる" icon="reload" onPress={() => void recheck()} /> : null}
            {check.reason === 'hidden' ? <Button label="隠したお店を見る" variant="secondary" onPress={() => router.replace({ pathname: '/coupons', params: { hidden: '1' } })} /> : null}
            <Button label="とじる" variant={check.reason === 'offline' ? 'secondary' : 'primary'} onPress={close} />
          </>
        }
      >
        <View style={styles.center}>
          <View style={[styles.stop, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={44} color={t.colors.danger} />
          </View>
          <Text style={[styles.centerTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            払えません
          </Text>
          {check.name ? <Text style={[styles.sub, { color: t.colors.sub, textAlign: 'center' }]}>お店の名前：{check.name}</Text> : null}
          <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]}>{REFUSAL_TEXT[check.reason]}</Text>
        </View>
      </Screen>
    );
  }

  const ready = check.ready;
  const { token, view, network } = ready;
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  // To the last digit: what is shown is exactly what is signed for.
  const amountText = formatAmount(payload.ticket.amount, token.decimals, token.decimals);
  const kindName = (kind: number) => ready.kinds.get(kind)?.name || `クーポン ${kind}`;

  // Only the payment itself: an allowance that is slow is not a payment that was sent.
  if (phase.kind === 'done' || (phase.kind === 'slow' && phase.step === 'pay')) {
    const done = phase.kind === 'done' ? phase.outcome : null;
    return (
      <Screen
        footer={
          <>
            {!done ? <Button label="もう一度たしかめる" variant="secondary" icon="reload" onPress={() => void recheck()} /> : null}
            {done?.coupons.length ? (
              <Button label="クーポンを見る" variant="secondary" icon="heart" onPress={() => router.replace({ pathname: '/coupons/shop', params: { chain: String(payload.chainId), address: payload.shop } })} />
            ) : null}
            <Button label="ホームへ" onPress={close} />
          </>
        }
      >
        <View style={styles.center}>
          <DoneRing state={done ? 'done' : 'loading'} size={120} color={a.main} onColor={a.on} trackColor={alpha(a.main, 0.2)} accessibilityLabel={done ? '支払いました' : '送りました'} />
          <Text style={[styles.centerTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {done ? '支払いました' : '送りました'}
          </Text>
          <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
            {amountText}
            <Text style={styles.symbol}> {token.symbol}</Text>
          </Text>
          <Text style={[styles.sub, { color: t.colors.sub }]}>{view.name}</Text>
          {!done ? <Text style={[styles.body, { color: t.colors.sub, textAlign: 'center' }]}>完了まで少し時間がかかっています。お店の画面が「受け取りました」になるまで、少し待ってください。もう一度払う必要はありません。</Text> : null}
        </View>
        {done?.coupons.length ? (
          <Animated.View entering={FadeInDown.delay(250).duration(360)} style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <Text style={[styles.cardLabel, { color: t.colors.sub }]}>もらったクーポン</Text>
            <CouponLines uses={done.coupons} name={kindName} />
          </Animated.View>
        ) : null}
        {done?.couponsSkipped ? <Text style={[styles.sub, { color: t.colors.sub }]}>このアカウントはクーポンを受け取れなかったため、クーポンは出ませんでした。支払いは済んでいます。</Text> : null}
      </Screen>
    );
  }

  const busy = payBusy(phase);
  return (
    <Screen title="お店に支払う" back="close" scroll backdrop={<TokenBackdrop tokens={[token]} />}>
      <KeepClear style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <View style={styles.shopRow}>
          <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
            <Icon name="shop" size={26} color={t.colors.accent} strokeWidth={2.4} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.shopName, { color: t.colors.ink }]} numberOfLines={2}>
              {view.name || '（名前のないお店）'}
            </Text>
            <Text style={[t.type.num, styles.address, { color: t.colors.sub }]}>
              {short(payload.shop)}・{network.name}
            </Text>
          </View>
          <Pill label="…" size="sm" onPress={() => (payBusy(phase) ? undefined : setMore(true))} />
        </View>
        <View style={[styles.badge, { backgroundColor: ready.known ? t.colors.accentSoft : t.colors.raise }]}>
          <Text style={[styles.badgeText, { color: ready.known ? t.colors.accent : t.colors.ink }]}>
            {ready.known ? `前に ${ready.known.count} 回払ったお店です` : ready.formerName !== undefined ? '前に払った時とは、名前がちがいます' : 'はじめて払うお店です。名前は、お店が自分でつけたものです'}
          </Text>
        </View>
      </KeepClear>

      {ready.formerName !== undefined ? (
        <KeepClear style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>
            前は『{ready.formerName || '名前なし'}』という名前でした。名前を変えて、ほかのお店のふりをしているのかもしれません。お店の人に確かめてから払ってください。
          </Text>
        </KeepClear>
      ) : null}

      {ready.lookalike ? (
        <KeepClear style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>
            同じ名前のお店に、別のアドレス（{short(ready.lookalike.address)}）で払ったことがあります。にせのお店かもしれません。お店の人に確かめてから払ってください。
          </Text>
        </KeepClear>
      ) : null}

      <KeepClear style={{ alignItems: 'center', gap: 2 }}>
        <Text style={[styles.cardLabel, { color: t.colors.sub }]}>支払う金額</Text>
        <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${amountText} ${token.symbol}`}>
          {amountText}
          <Text style={styles.symbol}> {token.symbol}</Text>
        </Text>
      </KeepClear>

      {payload.ticket.uses.length ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.cardLabel, { color: t.colors.sub }]}>この支払いで使うクーポン（なくなります）</Text>
          <CouponLines uses={payload.ticket.uses} name={kindName} />
        </View>
      ) : null}
      {ready.reward.length ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.cardLabel, { color: t.colors.sub }]}>もらえる予定のクーポン</Text>
          <CouponLines uses={ready.reward} name={kindName} />
          {view.payerHasCode ? <Text style={[styles.sub, { color: t.colors.sub }]}>このアカウントは、クーポンを受け取れないことがあります。その時も、支払いは通ります。</Text> : null}
        </View>
      ) : null}

      <How ready={ready} payload={payload} amountText={`${amountText} ${token.symbol}`} from={account.address} />

      {phase.kind === 'slow' ? (
        <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>
            許可を送りましたが、まだブロックに入っていません。支払いは、まだ済んでいません。少し待ってから、もう一度スワイプすると、続きから進みます（許可が二重になることはありません）。
          </Text>
        </View>
      ) : null}
      {phase.kind === 'failed' ? (
        // `turn`: kept, and goes in after the account's earlier transaction (D161): not a failure.
        <Text style={[styles.body, { color: phase.turn ? t.colors.sub : t.colors.danger }]} accessibilityLiveRegion="polite">
          {phase.turn
            ? '前の取引が入るのを待っています'
            : phase.reason === 'reverted'
            ? `${phase.step === 'allow' ? '許可' : '支払い'}が取り消されました。手数料だけかかっています。もう一度ためすときは、スワイプしてください。`
            : phase.reason === 'fee'
              ? '払えませんでした。手数料のための残高が足りないか、お店の側で会計が変わったようです。'
              : '送れませんでした。もう一度スワイプすると、続きから送り直します（二重には払われません）。'}
        </Text>
      ) : null}

      {busy ? (
        <View style={[styles.busy, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={28} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel="送っています" />
          <Text style={[styles.busyText, { color: t.colors.ink }]}>{phase.kind === 'preparing' ? '準備しています' : phase.kind === 'allowing' ? '許可を送っています' : '支払っています'}</Text>
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <SwipeToConfirm label="スワイプで支払う" flow={tokenFlow(c)} coin={token} danger={!!ready.lookalike || ready.formerName !== undefined} resetKey={phase} assistPrompt={payQuestion(ready.view.name, `${amountText} ${token.symbol}`)} onConfirm={(proof) => void pay(proof)} />
          <Text style={[styles.cannot, { color: t.colors.sub }]}>払ったあとは取り消せません。返金は、お店に相談してください。</Text>
        </View>
      )}

      <BottomSheet visible={more} onClose={() => setMore(false)} accessibilityLabel="このお店について">
        <View style={{ gap: 14 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>このお店について</Text>
          <Text style={[styles.body, { color: t.colors.sub }]}>
            お店の名前とクーポンの名前は、お店が自分で書いたものです。EthPay は、中身を確かめていません。{'\n'}コントラクトのアドレス：{payload.shop}
          </Text>
          <Button
            label="このお店を隠す"
            variant="danger"
            onPress={() => {
              getKnownShopsStore().update((l) => setHidden(l, { chainId: payload.chainId, address: payload.shop, name: view.name, now: Date.now() }, true));
              setMore(false);
              void recheck();
            }}
          />
          <Text style={[styles.sub, { color: t.colors.sub }]}>隠すと、このお店のQRコードでは払えなくなり、クーポンの一覧にも出なくなります。あとで戻せます。</Text>
          <Button label="とじる" variant="secondary" onPress={() => setMore(false)} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

function CouponLines({ uses, name }: { uses: Use[]; name: (kind: number) => string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {uses.map((u) => (
        <View key={u.kind} style={styles.couponLine}>
          <Icon name="heart" size={20} color={t.colors.accent} strokeWidth={2.4} />
          <Text style={[styles.couponName, { color: t.colors.ink }]} numberOfLines={2}>
            {name(u.kind)}
          </Text>
          <Text style={[t.type.num, styles.couponCount, { color: t.colors.ink }]}>× {u.amount.toString()}</Text>
        </View>
      ))}
    </View>
  );
}

/** What the wallet will sign and send, in plain words, with the fee where it can be worked out beforehand. */
function How({ ready, payload, amountText, from }: { ready: Ready; payload: PayPayload; amountText: string; from: `0x${string}` }) {
  const t = useTheme();
  const { route, network } = ready;
  // An allowance left by a payment that did not finish is taken away first (one more transaction).
  const leftover = ready.allowance > 0n;
  // The payment can only be estimated when nothing has to be allowed first.
  const direct = route === 'coin' || route === 'allowed';
  const { fee } = useFeeQuote(network, direct ? payTx(from, payload.shop, payload.ticket, payload.signature) : null);
  const coin = nativeToken(network.id);
  return (
    <View style={{ gap: 8, paddingHorizontal: 6 }}>
      {route === 'permit' ? (
        <Text style={[styles.sub, { color: t.colors.sub }]}>
          お店のコントラクトに、ちょうど {amountText} を動かす許可を、署名で出します（署名に手数料はかかりません）。そのあと、支払いの取引を 1 回送ります。
        </Text>
      ) : null}
      {route === 'approve' && !leftover ? (
        <Text style={[styles.sub, { color: t.colors.sub }]}>
          取引を 2 回送ります。①お店のコントラクトに、ちょうど {amountText} を動かす許可　②支払い。許可は、この金額ちょうどで、支払いで使い切ります。
        </Text>
      ) : null}
      {route === 'approve' && leftover ? (
        <Text style={[styles.sub, { color: t.colors.sub }]}>
          取引を 3 回送ります。①前の支払いで残った許可を消す　②お店のコントラクトに、ちょうど {amountText} を動かす許可　③支払い。許可は、この金額ちょうどで、支払いで使い切ります。
        </Text>
      ) : null}
      <View style={styles.feeRow}>
        <Text style={[styles.feeLabel, { color: t.colors.sub }]}>ネットワーク手数料{'\n'}（運営は受け取りません）</Text>
        <Text style={[t.type.num, styles.feeValue, { color: t.colors.ink }]}>{fee ? `約 ${formatAmount(fee.likelyFee, 18, 6)} ${coin.symbol}` : direct ? '…' : route === 'approve' ? `${coin.symbol} で ${leftover ? 3 : 2} 回分` : `${coin.symbol} で 1 回分`}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  centerText: { fontSize: 18, fontWeight: '800' },
  centerTitle: { fontSize: 28, fontWeight: '800' },
  stop: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: 16, fontWeight: '700', lineHeight: 25 },
  sub: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  card: { borderRadius: 28, padding: 18, gap: 12 },
  cardLabel: { fontSize: 14, fontWeight: '800' },
  shopRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 52, height: 52, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  shopName: { fontSize: 22, fontWeight: '800', lineHeight: 29 },
  address: { fontSize: 13 },
  badge: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  badgeText: { fontSize: 14, fontWeight: '800', lineHeight: 20 },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  amount: { fontSize: 48, lineHeight: 54, textAlign: 'center' },
  symbol: { fontSize: 22 },
  couponLine: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  couponName: { flex: 1, fontSize: 17, fontWeight: '800', lineHeight: 24 },
  couponCount: { fontSize: 18 },
  feeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  feeLabel: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  feeValue: { fontSize: 15 },
  busy: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 22, borderRadius: 30 },
  busyText: { fontSize: 16, fontWeight: '800' },
  cannot: { textAlign: 'center', fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
