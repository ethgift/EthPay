import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { FadeIn, FadeInDown, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { useToast } from '@/components/motion/Toast';
import { CONTRACT_AWAKE_AFTER_MS, REGISTER_AWAKE_MS, StayAwake, useNowUntil } from '@/components/shop/StayAwake';
import { Button, Icon, Pill, Screen } from '@/components/ui';
import { screenEdges } from '@/components/ui/Screen';
import { KeepClear } from '@/components/ui/Sensitive';
import { AccountAvatar } from '@/components/wallet/AccountAvatar';
import { FeeRow } from '@/components/wallet/FeeRow';
import { QrCode } from '@/components/wallet/QrCode';
import { TokenMark } from '@/components/wallet/TokenMark';
import { activeAccount } from '@/core/accounts/accounts';
import { midAddress } from '@/core/accounts/addressText';
import type { Network } from '@/core/chain/networks';
import { useProtectedSurface } from '@/core/guard/protect';
import { encodePaymentRequest } from '@/core/payment/eip681';
import { rewardFor } from '@/core/shop/contract/chain';
import type { PayPayload } from '@/core/shop/contract/payload';
import { TICKET_LIMITS, type Use } from '@/core/shop/contract/ticket';
import { cartLines, couponMinimum, positiveUnits, sponsoredFor, tokenKey, type Shop } from '@/core/shop/shop';
import type { FeeCap } from '@/core/sponsored/feeCap';
import type { Order } from '@/core/sponsored/payment';
import { encodeSponsorRequest } from '@/core/sponsored/qr';
import type { Incoming } from '@/core/shop/watch';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { NOT_CHECKED_TEXT } from '@/core/vault/keyTrouble';
import { t as tl } from '@/i18n';
import { alpha, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { RECIPIENT_REASON } from '@/wallet/applyPayment';
import { useCouponSend, usePayerKind } from '@/wallet/couponSend';
import { makeOrder, menuDue, OrderNotMade, shopChange, TILL_STATUS_TEXT, useOrderWatch, useScanned, useShopView } from '@/wallet/shopChain';
import { SHOP_PROBLEM_TEXT, shopParts, shopSession, usePaymentWatch, useShop, useShopSession } from '@/wallet/shopState';
import { SUBMIT_REFUSAL_TEXT, useOverCapNow, useSponsoredSend, type SponsoredSendPhase } from '@/wallet/sponsoredSend';
import { checkSendTo } from '@/wallet/tokenState';
import { useAuthLabel } from '@/wallet/useAuthLabel';
import { useWallet } from '@/wallet/WalletProvider';

/** The QR a customer reads: its white square, its frame, and some room above and below it. */
const QR_SIZE = 268;
const QR_ROOM = QR_SIZE + 12 + 16;
/** Between what floats. */
const FLOAT_GAP = 10;

const short = (a: string) => tl('{start}・・・{end}', { start: a.slice(0, 6), end: a.slice(-4) });

/**
 * お店のレジ, the payment: a QR for exactly the order's total, to the
 * wallet's own address (EIP-681, read by EthPay's scanner and by other
 * wallets). The chain is looked at every few seconds; when a transfer of
 * exactly that amount is in a block, the screen turns to 「受け取りました」.
 * If the shop hands out a coupon, the swipe below sends it to whoever paid.
 */
export default function PayScreen() {
  const params = useLocalSearchParams<{ id?: string; amount?: string; uses?: string; token?: string }>();
  const shop = useShop(params.id);
  // Where this screen is, so that it is opened again after the app's lock (shopState: the register through the lock).
  useEffect(() => {
    const at = Object.fromEntries(Object.entries({ id: params.id, amount: params.amount, token: params.token, uses: params.uses }).filter((e): e is [string, string] => typeof e[1] === 'string'));
    shopSession.payScreen(at);
    return () => shopSession.payScreen(null);
  }, [params.id, params.amount, params.token, params.uses]);
  // A shop with its own contract is paid through it, with a signed ticket (docs/SHOP_CONTRACT.md).
  if (params.id && shop?.contract) return <ContractPay id={params.id} shop={shop} amountText={params.amount} usesText={params.uses} />;
  return <SimplePay />;
}

function SimplePay() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const params = useLocalSearchParams<{ id?: string; amount?: string; token?: string }>();
  const shop = useShop(params.id);
  // The customer is shown only an address derived again from the vault since the unlock (audit L31).
  const account = wallet.activeStatus === 'ok' ? activeAccount(wallet.accounts) : null;
  const found = shop ? shopParts(shop) : null;
  const amount = positiveUnits(params.amount);
  const parts = found?.ok ? found.parts : null;
  // The token the register chose for this order. One the shop does not take is refused: the amount
  // is a number of that token's units, and would mean something else in the main one.
  const token = !parts ? null : params.token ? (parts.tokens.find((x) => tokenKey(x.address) === params.token) ?? null) : parts.token;
  const watch = usePaymentWatch(token && parts ? parts.network : null, account?.address, token ? token.address : undefined, amount);
  const session = useShopSession();
  const toast = useToast();
  // The phone at the counter does not go dark while a customer is paying: only while the QR is up, and for five
  // minutes, which 「画面を点けたままにする」 lengthens by five at a time (audit A2-L71, decision D147).
  const [awakeUntil, setAwakeUntil] = useState(() => Date.now() + REGISTER_AWAKE_MS);
  // 「手数料はお店」 (docs/EIP7702.md §8): its QR comes first when the shop turned it on; a button turns to the ordinary
  // one, for customers of other wallets.
  const authLabel = useAuthLabel();
  const sponsorable = !!shop && !!token && sponsoredFor(shop, token.address);
  const order: Order | null = sponsorable && token?.address && account && amount ? { chainId: shop.chainId, token: token.address, amount, shop: account.address } : null;
  const [plain, setPlain] = useState(false);
  const sponsored = order && !plain ? order : null;
  const overNow = useOverCapNow(sponsored && parts ? parts.network : null, shop?.feeCap);
  const sp = useSponsoredSend(parts?.network ?? null, account, order, shop?.feeCap, !!sponsored, watch.phase !== 'starting');
  // The ordinary QR only once the watch has begun: what is paid before the first look came back is never found (audit
  // A4-L82). 「手数料はお店」 may show its QR before, as nothing is paid by it until this phone sends it; ②, which does, waits
  // for the watch in the same way (audit A4 J17).
  const starting = watch.phase === 'starting';
  const qrUp = !!sponsored || !starting;
  // The addresses this order's QR was up for. After a switch, a customer who read the earlier one pays an address that
  // is no longer watched, and going back begins a new watch: said for as long as the order is up (audit A4-L73).
  const [shownFor, setShownFor] = useState<Address[]>([]);
  const upFor = qrUp && amount && token && !watch.found ? account?.address : undefined;
  if (upFor && !shownFor.includes(upFor)) setShownFor([...shownFor, upFor]);
  const switched = shownFor.length > 1 || (shownFor.length === 1 && !!account && shownFor[0] !== account.address);
  // Leaving: 「戻る」 while a payment is being confirmed asks once, as the customer has paid (audit A4 C252). What takes the
  // screen away is done at the next draw, once nothing holds it back any more.
  const [leaving, setLeaving] = useState<'asked' | 'back' | 'next' | null>(null);
  // How high the screen is, and what may float over it: each the same wherever it is drawn, so nothing goes to and fro (J48).
  const insets = useSafeAreaInsets();
  const [high, setHigh] = useState({ screen: 0, line: 0, scan: 0 });
  const part = (name: keyof typeof high) => (e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height);
    setHigh((was) => (was[name] === h ? was : { ...was, [name]: h }));
  };
  const confirming = watch.phase === 'confirming' ? watch.confirmations : null;
  usePreventRemove(!!confirming && leaving !== 'back', () => setLeaving('asked'));
  const { id } = params;
  useEffect(() => {
    if (leaving === 'back') router.back();
    if (leaving === 'next') router.dismissTo({ pathname: '/register', params: { id } });
  }, [leaving, router, id]);

  if (!shop || !parts || !token || !account || !amount) {
    return (
      <Screen title={tl('お支払い')} back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {found && !found.ok ? tl(SHOP_PROBLEM_TEXT[found.problem]) : wallet.activeStatus === 'checking' ? tl('アドレスを確かめています…') : wallet.activeStatus === 'unread' ? tl(NOT_CHECKED_TEXT) : tl('お支払いの内容がありません。')}
        </Text>
      </Screen>
    );
  }

  const { network, coupon } = parts;
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const amountText = formatAmount(amount, token.decimals, 8);
  const amountsOf = (list: { amount: bigint; token?: Token }[]) => list.map((o) => `${formatAmount(o.amount, (o.token ?? token).decimals, 8)} ${(o.token ?? token).symbol}`).join(tl('、'));
  // What the register had sent for the order before, and came only now (audit A4 C276).
  const earlier = watch.earlier.length ? <News key="earlier" tone="info" icon="hourglass" text={tl('前の会計の支払いが、いま届きました：{amounts}', { amounts: amountsOf(watch.earlier) })} /> : null;

  if (watch.found) {
    return (
      <Paid
        payment={watch.found}
        again={watch.again}
        earlier={earlier}
        gone={watch.gone}
        single={watch.single}
        token={token}
        amountText={amountText}
        network={network}
        account={account}
        coupon={coupon}
        couponFrom={couponMinimum(shop, token.address)}
        perDay={shop.coupon?.perDay ?? 0}
        feeCap={shop.feeCap}
        held={session.held}
        leaving={leaving === 'next' || leaving === 'back'}
        onNext={() => {
          // The order is finished: whatever it found is no other's.
          shopSession.nextOrder();
          setLeaving('next');
        }}
      />
    );
  }

  if (watch.phase === 'no-coin') {
    // An address with code: what it does with the coin cannot be told from the payment (audit H4).
    return (
      <Screen title={tl('お支払い')} back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('このアドレスでは {symbol} の支払いを確かめられません。トークンで受け取ってください。', { symbol: token.symbol })}</Text>
      </Screen>
    );
  }

  const uri = sponsored ? encodeSponsorRequest({ ...sponsored, name: shop.name }) : encodePaymentRequest({ to: account.address, chainId: network.chain.id, token: token.address, amount });
  // What the order is for, from the register's menu: none for an amount that was typed.
  const items = shop.items.length ? cartLines(shop, session.cart, token.address) : [];
  const forWhat = items.map((l) => (l.quantity > 1 ? tl('{name} ×{n}', { name: l.item.name, n: l.quantity }) : l.item.name)).join(tl('、'));
  const scanBusy = sp.phase.kind === 'checking' || sp.phase.kind === 'sending';
  const card = [styles.menuCard, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }];
  const switchAccount = () => (session.held ? toast.show(tl('アカウントの切り替えは、レジを閉じてからできます')) : router.push('/manage/wallets'));
  const switchFee = () => {
    sp.reset();
    setPlain((v) => !v);
  };
  // On the ordinary QR too, as long as what was sent before may still arrive, or came: whoever reads it would pay twice
  // (C275, A4-J94).
  const sent: SponsoredSendPhase = sponsored || (sp.arriving && sp.phase.kind === 'sent') ? sp.phase : sp.arriving ? { kind: 'earlier' } : { kind: 'idle' };
  const line = sponsoredLine(sent);
  // These say themselves that something is waited for, with the turning ring (audit A4 J27).
  const waits = !!line && !line.bad;
  // What there is to say, the newest first: what came of the answer, then what came in, then what may still come.
  const [newest, ...rest] = [
    confirming ? (
      <News key="confirming" tone="busy" color={a.main} text={tl('支払いが届きました。確かめています（{have} / {need}）', { have: confirming.have, need: confirming.need })} />
    ) : line ? (
      <News key="line" tone={line.bad ? 'danger' : 'busy'} icon={line.bad ? 'warning' : undefined} color={a.main} text={line.text} />
    ) : null,
    watch.others.length ? <News key="others" tone="danger" icon="warning" text={tl('ちがう金額の入金がありました：{amounts}', { amounts: amountsOf(watch.others) })} /> : null,
    earlier,
    // Not beside the line that says it for the customer whose answer was read.
    watch.coming.length && sent.kind !== 'earlier' ? (
      <News key="coming" tone="info" icon="hourglass" text={tl('前の会計の支払いが、まだ届くかもしれません：{amounts}。同じお客さまには、はっきりするまで待ってもらってください。', { amounts: amountsOf(watch.coming) })} />
    ) : null,
  ].filter((x) => x !== null);
  // ② floats over the bottom of the screen (2026-12-16, the owner): the content scrolls under it. The newest line stands
  // right above it, in view whatever is scrolled, and there too when there is no ② (audit A4 C266). The others stand in
  // the page above the QR, red first. Where the QR would not fit whole between the bar and what floats (a low screen,
  // large text), the newest line stands there too. Where ② alone leaves too little, it stands under the QR, and what came
  // of its answer right above it: that is where the person who read it is looking (audit A4 J48).
  const edges = screenEdges(insets);
  const room = high.screen ? high.screen - edges.bar - edges.floating - (sponsored ? high.scan : 0) : Infinity;
  const scanFloats = room >= QR_ROOM;
  const lineFloats = room - FLOAT_GAP - high.line >= QR_ROOM;
  const byScan = !scanFloats && (!!confirming || !!line);
  const isRed = (x: typeof newest) => Number(x.props.tone === 'danger');
  const inPage = (lineFloats || byScan || !newest ? rest : [newest, ...rest]).sort((x, y) => isRed(y) - isRed(x));
  const measured = (x: typeof newest) => (x === newest ? <View key="newest" onLayout={part('line')}>{x}</View> : x);
  const scan = sponsored ? (
    <View key="scan" onLayout={part('scan')}>
      <Button label={tl('②お客さまの支払いQRを読み取る')} icon="scan" disabled={scanBusy || starting || !!confirming} onPress={() => router.push({ pathname: '/scan', params: { want: 'signed' } })} />
    </View>
  ) : null;
  const floating = [lineFloats && newest ? measured(newest) : null, scanFloats ? scan : null].filter((x) => x !== null);
  return (
    <Screen
      title={tl('お支払い')}
      back
      scroll
      backdrop={<View testID="pay-screen" pointerEvents="none" onLayout={part('screen')} style={StyleSheet.absoluteFill} />}
      floating={floating.length ? floating : undefined}
    >
      <StayAwake until={awakeUntil} />
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${amountText} ${token.symbol}`}>
          {amountText}
          <Text style={styles.symbol}> {token.symbol}</Text>
        </Text>
        {forWhat ? (
          <Text style={[styles.sub, { color: t.colors.sub }]} numberOfLines={2}>
            {tl('{items}の代金', { items: forWhat })}
          </Text>
        ) : null}
      </View>
      <Text style={[styles.step, { color: t.colors.ink }]}>{tl('①お客さまに\n請求情報を読み取ってもらう')}</Text>
      {inPage.length ? <View style={{ gap: FLOAT_GAP }}>{inPage.map(measured)}</View> : null}
      <View style={{ alignItems: 'center', gap: 8 }}>
        {qrUp ? (
          <Animated.View key={sponsored ? 'sponsored' : 'plain'} testID="pay-qr" entering={ZoomIn.springify().damping(16).stiffness(220)}>
            <QrCode value={uri} token={token} color={c} size={QR_SIZE} />
          </Animated.View>
        ) : (
          <View style={styles.noQr}>
            <DoneRing state="loading" size={48} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('QRコードを作っています')} />
            {/* Not drawn in the moment the first look usually takes, nor while one RPC alone is silent (audit A4-J203). */}
            <Animated.View entering={FadeIn.delay(2500).duration(220)}>
              <Text style={[styles.waitText, { flexShrink: 0, textAlign: 'center', color: t.colors.ink }]} accessibilityLiveRegion="polite">
                {tl('つながったら QR を出します')}
              </Text>
            </Animated.View>
          </View>
        )}
        {sponsored ? <Text style={[styles.note, { color: t.colors.sub }]}>{tl('EthPay専用のQRです。')}</Text> : null}
      </View>
      {scanFloats ? null : (
        <View style={{ gap: FLOAT_GAP }}>
          {byScan ? measured(newest) : null}
          {scan}
        </View>
      )}
      {/* Where the customer's money goes: the account's name, its address (0x + 8 … 8, audit R2-M3) and network small
          on one line, and a round button to switch (a held register says to close it first). */}
      <View style={card}>
        <Text style={[styles.menuLabel, { color: t.colors.sub }]}>{tl('受け取り先')}</Text>
        <View style={styles.menuRow}>
          <AccountAvatar icon={account.icon} color={account.color} size={32} />
          <Text style={[styles.menuName, { color: t.colors.ink }]} numberOfLines={1}>
            {account.name}
          </Text>
          <SwitchButton label={tl('ほかのアカウントに切り替える')} onPress={switchAccount} />
        </View>
        <Text style={[styles.menuSub, { color: t.colors.sub }]} accessibilityLabel={`${account.address} ${network.name}`}>
          {tl('{address}・{network}', { address: midAddress(account.address), network: network.name })}
        </Text>
        {switched ? (
          <Animated.View entering={FadeIn.duration(220)} accessibilityLiveRegion="polite">
            <Text style={[styles.otherText, { flex: 0, marginTop: 4, color: t.colors.danger }]}>{tl('前の QR を読んだお客さまには、読み直してもらってください。前の受け取り先に、ふつうの QR で届いた分は、ここには出ません。')}</Text>
          </Animated.View>
        ) : null}
      </View>
      {order ? (
        <View style={[card, styles.menuRow]}>
          <Text style={[styles.menuTitle, { color: sponsored ? t.colors.accent : t.colors.ink }]} numberOfLines={2}>
            {sponsored ? tl('手数料はお店負担') : tl('手数料はお客さま負担')}
          </Text>
          <SwitchButton label={sponsored ? tl('お客さま負担に切り替える') : tl('お店負担に切り替える')} onPress={switchFee} />
        </View>
      ) : null}
      {sponsored && overNow && overNow !== 'within' ? (
        <View style={[styles.other, { backgroundColor: t.colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.otherText, { color: t.colors.accent }]}>
            {overNow === 'over'
              ? tl('いまは手数料が高く、上限をこえそうです。送る前に、{auth}で確かめます。', { auth: authLabel })
              : tl('いまは手数料がいくらになるか分かりません。送る前に、{auth}で確かめることがあります。', { auth: authLabel })}
          </Text>
        </View>
      ) : null}
      {/* The ordinary QR waits for the payment itself. 「手数料はお店」 says so once an answer was read and did not go (the
          money may still come the ordinary way), or while the chain cannot be read. Not beside what says it already. */}
      {(qrUp && watch.offline) || (!confirming && !waits && ((!sponsored && qrUp) || sent.kind !== 'idle')) ? (
        <View style={[styles.wait, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={26} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('待っています')} />
          <Text style={[styles.waitText, { color: t.colors.ink }]}>{watch.offline ? tl('ネットワークにつながりません。つながるまで待ちます') : tl('お客さまの支払いを待っています')}</Text>
        </View>
      ) : null}
      <AwakeLine until={awakeUntil} onLonger={() => setAwakeUntil((u) => Math.max(u, Date.now()) + REGISTER_AWAKE_MS)} />
      <BottomSheet visible={leaving === 'asked'} onClose={() => setLeaving(null)} accessibilityLabel={tl('支払いを確かめているところです')}>
        <View style={{ gap: 16 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('支払いを確かめているところです')}
          </Text>
          <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('お客さまの支払いは届いています。もう一度払ってもらわないでください。レジにもどっても、同じ会計のQRコードを出すと、続きから確かめます。')}</Text>
          <Button label={tl('この画面で待つ')} onPress={() => setLeaving(null)} />
          <Button label={tl('レジにもどる')} variant="secondary" onPress={() => setLeaving('back')} />
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** A round button with the switch mark alone (2026-12-16, the owner); what it does is its label for screen readers. */
function SwitchButton({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.switch, { backgroundColor: t.colors.accentSoft, opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name="swap" size={20} color={t.colors.accent} strokeWidth={2.6} />
    </Pressable>
  );
}

/** One thing the person at the register has to see: `busy` with the turning ring, else with a mark. */
function News({ tone, icon, color, text }: { tone: 'danger' | 'info' | 'busy'; icon?: 'warning' | 'hourglass'; color?: string; text: string }) {
  const t = useTheme();
  const ink = tone === 'danger' ? t.colors.danger : tone === 'info' ? t.colors.accent : t.colors.ink;
  const ground = tone === 'danger' ? t.colors.dangerSoft : tone === 'info' ? t.colors.accentSoft : t.colors.surface;
  return (
    <Animated.View entering={FadeIn.duration(220)} style={[styles.other, { backgroundColor: ground, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
      {icon ? <Icon name={icon} size={22} color={ink} /> : <DoneRing state="loading" size={22} color={color ?? ink} trackColor={alpha(color ?? ink, 0.2)} accessibilityLabel={tl('待っています')} />}
      <Text style={[styles.otherText, { color: ink }]}>{text}</Text>
    </Animated.View>
  );
}

/** Where the customer's answer to 「手数料はお店」 stands: checked, sent, or why not (`bad`). */
function sponsoredLine(phase: SponsoredSendPhase): { text: string; bad: boolean } | null {
  const waiting = (text: string) => ({ text, bad: false });
  const bad = (text: string) => ({ text, bad: true });
  switch (phase.kind) {
    case 'idle':
      return null;
    case 'checking':
      return waiting(tl('お客さまの署名を確かめています'));
    case 'sending':
      return waiting(tl('送っています'));
    case 'sent':
      return waiting(tl('送りました。入金を確かめています'));
    case 'slow':
      return waiting(tl('送りました。ブロックに入るのを待っています'));
    case 'unknown':
      return waiting(tl('送れたか、まだ確かめられません。入金を待っています。'));
    case 'earlier':
      return waiting(tl('前に送った取引が、まだ入るかもしれません。入金を待ってください。払い直してもらわないでください。'));
    case 'no-money':
      return bad(tl('お金は届きませんでした。ふつうのQRで払ってもらってください。'));
    case 'refused':
      return bad(tl(SUBMIT_REFUSAL_TEXT[phase.reason]));
    case 'failed':
      // `turn`: kept, and goes in after the register account's earlier transaction (D161): not a failure.
      if (phase.turn) return waiting(tl('前の取引が入るのを待っています'));
      if (phase.reason === 'cancelled') return bad(tl('送りませんでした。お客さまには、ふつうのQRコードで払ってもらってください。'));
      if (phase.reason === 'reverted') return bad(tl('取り消されました。手数料だけかかっています。お客さまには、ふつうのQRコードで払ってもらってください。'));
      if (phase.reason === 'fee') return bad(tl('送れませんでした。手数料のための ETH が足りないか、このままでは通りません。ふつうのQRコードで払ってもらってください。'));
      return bad(tl('送れませんでした。もう一度読み取ってください。'));
  }
}

/** How long the screen stays on while the register waits, and the button that lengthens it by five minutes (D147). */
function AwakeLine({ until, onLonger }: { until: number; onLonger: () => void }) {
  const t = useTheme();
  const left = until - useNowUntil(until);
  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      <Text style={[styles.sub, { color: t.colors.sub }]}>
        {left > 0 ? tl('あと {n} 分で、画面がふつうどおり暗くなります', { n: Math.ceil(left / 60_000) }) : tl('画面は、ふつうどおり暗くなります')}
      </Text>
      <Pill label={tl('画面を点けたままにする')} icon="hourglass" size="sm" onPress={onLonger} />
    </View>
  );
}

/** The coupons an order hands in, as the register passed them on: only kinds this shop takes at the register, each once. */
function readUses(text: string | undefined, offs: Record<string, string>): Use[] | null {
  if (!text) return [];
  const out: Use[] = [];
  for (const part of text.split(',')) {
    const m = /^([1-9]\d{0,2})x([1-9]\d?)$/.exec(part);
    if (!m || !offs[m[1]] || out.some((u) => u.kind === Number(m[1]))) return null;
    out.push({ kind: Number(m[1]), amount: BigInt(m[2]) });
  }
  return out.length <= TICKET_LIMITS.uses ? out : null;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/**
 * The payment of a contract shop: this phone signs a ticket for the order
 * with its till key and shows it as a QR. The customer's wallet pays the
 * shop's contract with it. The screen turns to 「受け取りました」 when the
 * contract's own record has the order, which no other payment can bring
 * about. A ticket can be paid for ten minutes; after that a new one is
 * made for the same order.
 */
function ContractPay({ id, shop, amountText, usesText }: { id: string; shop: Shop; amountText: string | undefined; usesText: string | undefined }) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const found = shopParts(shop);
  const parts = found.ok ? found.parts : null;
  const contract = shop.contract!;
  const amount = amountText && /^(?:0|[1-9]\d{0,38})$/.test(amountText) ? BigInt(amountText) : null;
  const uses = readUses(usesText, contract.offs ?? {});
  const [turn, setTurn] = useState(0);
  const [order, setOrder] = useState<{ turn: number; made: (PayPayload & { text: string }) | null; why?: 'key' | 'offline' | 'clock' } | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  // A payment on an earlier QR that the person at the register took for this order.
  const [taken, setTaken] = useState<bigint | null>(null);
  const session = useShopSession();
  const valid = !!parts && amount !== null && !!uses;

  // An order that gives coupons, or takes them, names the customer who may pay it: otherwise whoever sees the QR or
  // the transaction could pay it first and take the coupons (audit L19). undefined: not asked yet; null: anyone.
  const view = useShopView(parts?.network ?? null, contract.address, parts ? parts.token.address : undefined);
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const [who, setWho] = useState<Address | null | undefined>(undefined);
  const gives = view.data?.shop && amount !== null ? rewardFor(view.data.rules, view.data.shop.kinds, amount, now).length > 0 : false;
  // A shop that could not be read may give coupons: the customer is asked for all the same.
  const couponOrder = !!uses?.length || gives || view.status === 'error';
  // The owner or the payout is not what this phone agreed to: no QR (audit R2-L15; the register says why).
  const change = shopChange(view.data?.shop, contract);
  // A staff phone whose owner published another menu since: this order was rung up from the old one (audit L22).
  const menuNew = menuDue(contract, view.data?.shop);
  const askWho = valid && !change && !menuNew && who === undefined && view.status !== 'loading' && couponOrder;
  const ready = valid && !change && !menuNew && (who !== undefined || (view.status !== 'loading' && !couponOrder));
  useScanned('address', (r) => setWho(r.address));

  useEffect(() => {
    if (!ready || !parts || amount === null || !uses) return;
    let on = true;
    makeOrder({ entryId: id, network: parts.network, shop: contract.address, till: contract.till, token: parts.token.address, amount, uses, payer: who ?? null }).then(
      (made) => {
        // From here on the QR may be paid, whatever this screen goes on to show.
        shopSession.issue({ id: made.ticket.id, deadline: made.ticket.deadline, amount: made.ticket.amount, till: made.ticket.till });
        if (on) setOrder({ turn, made });
      },
      (e) => on && setOrder({ turn, made: null, why: e instanceof OrderNotMade ? e.reason : 'key' }),
    );
    return () => {
      on = false;
    };
    // One ticket per turn: the order itself does not change while this screen is up, and who pays is chosen once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, ready]);

  const made = order && order.turn === turn ? order.made : undefined;
  const watch = useOrderWatch(
    parts?.network ?? null,
    contract.address,
    made ? { id: made.ticket.id, deadline: made.ticket.deadline, amount: made.ticket.amount, till: made.ticket.till } : null,
    session.issued,
  );
  // A ticket that is paid is done with, however this screen is left (the next order must not find it again):
  // this order's own as soon as it is seen paid, earlier ones once this screen, which showed them, is gone.
  const paidId = watch.phase === 'paid' && made ? made.ticket.id : null;
  useEffect(() => {
    if (paidId !== null) shopSession.settle([paidId]);
  }, [paidId]);
  const shown = useRef<bigint[]>([]);
  useEffect(() => {
    shown.current = watch.othersPaid.map((o) => o.id);
  });
  useEffect(() => () => shopSession.settle(shown.current), []);

  const deadline = made?.ticket.deadline;
  useEffect(() => {
    if (!deadline) return;
    const tick = () => setLeft(Math.max(0, deadline - Math.floor(Date.now() / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [deadline]);

  if (!parts || amount === null || !uses) {
    return (
      <Screen title={tl('お支払い')} back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{!found.ok ? tl(SHOP_PROBLEM_TEXT[found.problem]) : tl('お支払いの内容がありません。')}</Text>
      </Screen>
    );
  }

  const { token, network } = parts;
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const shownAmount = formatAmount(amount, token.decimals, 8);
  const next = () => {
    // What was paid is done with; the next order must not find it again. A ticket of this order that was not
    // paid (the customer paid an earlier one instead) can still be paid until its time is up: it stays watched.
    shopSession.settle([...(made && watch.phase === 'paid' ? [made.ticket.id] : []), ...watch.othersPaid.map((o) => o.id)]);
    shopSession.nextOrder();
    router.dismissTo({ pathname: '/register', params: { id } });
  };
  const again = () => {
    setTaken(null);
    setTurn((n) => n + 1);
  };
  const earlier = watch.othersPaid.filter((o) => o.id !== made?.ticket.id);
  // Only a ticket made for this same order can stand in for it: a payment on a QR of an order before this one is
  // some other customer's (late, or made twice), and is shown without that offer.
  const sameOrder = earlier.find((o) => o.amount === amount && session.issued.some((t) => t.id === o.id && t.order === session.orderNo));
  const earlierAmounts = earlier.map((o) => `${formatAmount(o.amount, token.decimals, 8)} ${token.symbol}`).join(tl('、'));
  const earlierNotice = earlier.length ? (
    <Animated.View entering={FadeIn.duration(220)} style={[styles.other, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
      <Icon name="warning" size={22} color={t.colors.danger} />
      <View style={{ flex: 1, gap: 10 }}>
        <Text style={[styles.otherText, { flex: 0, color: t.colors.danger }]}>
          {sameOrder
            ? tl('前に出したQRコードで、支払いがありました：{amounts}。この会計で出し直す前のQRコードです。同じお客さまなら、もう一度払ってもらう必要はありません。', { amounts: earlierAmounts })
            : tl('前に出したQRコードで、支払いがありました：{amounts}。前の会計のQRコードです。前のお客さまが、あとから（または 2 回）払ったのかもしれません。会計の記録で確かめてください。', { amounts: earlierAmounts })}
        </Text>
        {sameOrder && watch.phase !== 'paid' && taken === null ? <Button label={tl('この支払いで会計をすませる')} variant="secondary" onPress={() => setTaken(sameOrder.id)} /> : null}
      </View>
    </Animated.View>
  ) : null;

  if (change) {
    return (
      <Screen title={tl('お支払い')} back>
        <View style={[styles.other, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.otherText, { color: t.colors.danger }]} selectable>
            {change.kind === 'unconfirmed'
              ? `${tl(TILL_STATUS_TEXT.unconfirmed)}\n${tl('持ち主：{owner}\n届け先：{payout}', { owner: change.owner, payout: change.payout })}`
              : `${tl(TILL_STATUS_TEXT[change.kind])}\n${tl('いま：{now}', { now: change.now })}`}
          </Text>
        </View>
      </Screen>
    );
  }

  if (menuNew) {
    return (
      <Screen title={tl('お支払い')} back>
        <View style={[styles.other, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.otherText, { color: t.colors.danger }]}>{tl('お店のメニューが新しくなりました。この会計は前のメニューのものなので、QRコードを出しません。レジにもどって、変わった所を確かめてください。')}</Text>
        </View>
      </Screen>
    );
  }

  if (askWho || (valid && !ready)) {
    return (
      <Screen
        title={tl('お支払い')}
        back
        footer={
          askWho ? (
            <>
              <Button label={tl('お客さまのQRを読み取る')} icon="scan" onPress={() => router.push({ pathname: '/scan', params: { want: 'address' } })} />
              <Button label={tl('読み取らずにQRを出す')} variant="secondary" onPress={() => setWho(null)} />
            </>
          ) : undefined
        }
      >
        <View style={{ alignItems: 'center', gap: 4 }}>
          <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${shownAmount} ${token.symbol}`}>
            {shownAmount}
            <Text style={styles.symbol}> {token.symbol}</Text>
          </Text>
          <Text style={[styles.sub, { color: t.colors.sub }]}>{network.name}</Text>
        </View>
        {askWho ? (
          <Text style={[t.type.body, { color: t.colors.sub }]} accessibilityLiveRegion="polite">
            {tl('クーポンが付く会計です。お客さまの受け取りのQRコード（アドレス）を読み取ると、そのアドレスからしか払えないQRコードを出します。ほかの人に先に払われて、クーポンを取られることがありません。')}
          </Text>
        ) : (
          <View style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
            <DoneRing state="loading" size={48} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('お店を確かめています')} />
          </View>
        )}
      </Screen>
    );
  }

  if (made === null) {
    // Without the chain's clock no ticket is made (audit L21): the register could not see the payment either.
    if (order?.why === 'offline' || order?.why === 'clock') {
      return (
        <Screen title={tl('お支払い')} back footer={<Button label={tl('QRコードを出し直す')} icon="reload" onPress={again} />}>
          <Text style={[t.type.body, { color: t.colors.sub }]}>
            {order.why === 'clock'
              ? tl('スマホの時計が、チェーンの時刻と大きくずれています。時計を合わせてから、出し直してください。')
              : tl('ネットワークにつながらないので、QRコードを作れませんでした。つながってから、出し直してください。')}
          </Text>
        </Screen>
      );
    }
    return (
      <Screen title={tl('お支払い')} back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('この端末には、このお店の署名の鍵がありません。持ち主の端末で、端末を登録し直してください。')}</Text>
      </Screen>
    );
  }

  if (watch.phase === 'mismatch') {
    return (
      <Screen title={tl('お支払い')} back footer={<Button label={tl('QRコードを出し直す')} icon="reload" onPress={again} />}>
        <View style={styles.result}>
          <Icon name="warning" size={56} color={t.colors.danger} />
          <Text style={[styles.resultTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {tl('受け取っていません')}
          </Text>
          <Text style={[styles.waitText, { color: t.colors.danger, textAlign: 'center' }]}>
            {tl('この会計の番号で、ちがう内容の支払い（{amount} {symbol}・端末 {till}）が記録されています。この会計の代金は、受け取っていません。出し直して、もう一度払ってもらってください。くり返す時は、持ち主に知らせてください。', {
              amount: formatAmount(watch.order?.amount ?? 0n, token.decimals, 8),
              symbol: token.symbol,
              till: watch.order?.till ?? '?',
            })}
          </Text>
          {earlierNotice}
        </View>
      </Screen>
    );
  }

  if (watch.phase === 'paid' || taken !== null) {
    return (
      <Screen footer={<Button label={tl('つぎの会計へ')} trailingIcon="arrowRight" onPress={next} />}>
        <View style={styles.result}>
          <DoneRing state="done" size={120} color={a.main} onColor={a.on} accessibilityLabel={tl('受け取りました')} />
          <Text style={[styles.resultTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {tl('受け取りました')}
          </Text>
          <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
            {shownAmount}
            <Text style={styles.symbol}> {token.symbol}</Text>
          </Text>
          <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]}>
            {watch.phase === 'paid'
              ? watch.paid
                ? tl('{address} から・会計 {seq} 番・端末 {till}', { address: short(watch.paid.payer), seq: watch.order?.seq ?? '', till: contract.till })
                : tl('会計 {seq} 番・端末 {till}', { seq: watch.order?.seq ?? '', till: contract.till })
              : tl('前に出したQRコードでの支払いです')}
          </Text>
          {watch.phase === 'paid' && watch.single ? <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('（1 つの接続先だけで確かめました）')}</Text> : null}
          {watch.phase === 'paid' && watch.gone ? (
            <View style={[styles.other, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="assertive">
              <Icon name="warning" size={22} color={t.colors.danger} />
              <Text style={[styles.otherText, { color: t.colors.danger }]}>{tl('さっきの支払いが取り消されました。品物を渡していたら、お客さまに声をかけてください。')}</Text>
            </View>
          ) : null}
          {earlierNotice}
          {uses.length && watch.phase === 'paid' ? <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('クーポン {n} 枚を受け取りました', { n: uses.reduce((n, u) => n + Number(u.amount), 0) })}</Text> : null}
        </View>
      </Screen>
    );
  }

  if (watch.phase === 'expired') {
    return (
      <Screen
        title={tl('お支払い')}
        back
        footer={
          <>
            <Button label={tl('QRコードを出し直す')} icon="reload" onPress={again} />
          </>
        }
      >
        {earlierNotice}
        <View style={styles.result}>
          <Icon name="warning" size={56} color={t.colors.sub} />
          <Text style={[styles.resultTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {tl('期限が切れました')}
          </Text>
          <Text style={[styles.waitText, { color: t.colors.sub, textAlign: 'center' }]}>{tl('このQRコードの時間が切れました。まだ支払いが済んでいなければ、出し直してください。この画面のままでも、支払いが入れば「受け取りました」に変わります。')}</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen title={tl('お支払い')} back>
      {/* The phone at the counter does not go dark while the QR can be paid: until its deadline and a minute more (audit
          A2-L71, decision D147). Not before the QR, and not on 「受け取りました」, 期限が切れました or an error. */}
      {made ? <StayAwake until={made.ticket.deadline * 1000 + CONTRACT_AWAKE_AFTER_MS} /> : null}
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${shownAmount} ${token.symbol}`}>
          {shownAmount}
          <Text style={styles.symbol}> {token.symbol}</Text>
        </Text>
        <Text style={[styles.sub, { color: t.colors.sub }]}>
          {tl('{network}・EthPay で読み取ってください', { network: network.name })}
        </Text>
        {made?.ticket.payer ? <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]}>{tl('{address} だけが払えます', { address: short(made.ticket.payer) })}</Text> : null}
      </View>
      {made ? (
        <Animated.View entering={ZoomIn.springify().damping(16).stiffness(220)}>
          <QrCode value={made.text} token={token} color={c} size={292} />
        </Animated.View>
      ) : (
        <View style={{ height: 304, alignItems: 'center', justifyContent: 'center' }}>
          <DoneRing state="loading" size={48} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('QRコードを作っています')} />
        </View>
      )}
      <View style={[styles.wait, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
        <DoneRing state="loading" size={26} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('待っています')} />
        <Text style={[styles.waitText, { color: t.colors.ink }]}>
          {watch.offline
            ? tl('ネットワークにつながりません。つながるまで待ちます')
            : watch.phase === 'checking'
              ? watch.confirmations
                ? tl('支払いが届きました。確かめています（{have} / {need}）', { have: watch.confirmations.have, need: watch.confirmations.need })
                : tl('支払いを確かめています')
              : left !== null
                ? tl('お客さまの支払いを待っています（あと {time}）', { time: clock(left) })
                : tl('お客さまの支払いを待っています')}
        </Text>
      </View>
      {earlierNotice}
      {__DEV__ && made ? (
        <View style={{ alignItems: 'center' }}>
          <Pill
            label={tl('QRの中身をコピー（開発用）')}
            icon="copy"
            size="sm"
            onPress={async () => {
              await Clipboard.setStringAsync(made.text);
              toast.show(tl('コピーしました'));
            }}
          />
        </View>
      ) : null}
    </Screen>
  );
}

type PaidProps = {
  payment: Incoming;
  /** The same amount came once more, or more often (audit A4 C277). */
  again: Incoming[];
  /** The line on what came for the order before, if anything did. */
  earlier: React.ReactNode;
  /** The payment went away after it was found (audit L20). */
  gone: boolean;
  /** Only one RPC was asked: the network has no other. */
  single: boolean;
  /** The least payment a coupon is handed out for; null: none for a payment in this token (audit R2-L16). */
  couponFrom: bigint | null;
  /** Coupons a day that go out on the swipe alone (audit R2-L17). */
  perDay: number;
  /** The shop's cap for 「手数料はお店」, when it set one: a coupon whose fee is over it asks (audit A4-L75). */
  feeCap: FeeCap | undefined;
  /** The register faces customers. */
  held: boolean;
  token: Token;
  amountText: string;
  network: Network;
  account: { id: string; address: Address };
  coupon: { token: Token; amount: bigint } | null;
  /** On the way to the next order: nothing holds the screen back. */
  leaving: boolean;
  onNext: () => void;
};

/** 受け取りました: the amount, who paid, and the coupon to hand out when the shop has one. */
function Paid({ payment, again, earlier, gone, single, token, amountText, network, account, coupon, couponFrom, perDay, feeCap, held, leaving, onNext }: PaidProps) {
  const t = useTheme();
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const router = useRouter();
  // Other apps' windows kept off the swipe that hands the coupon out (audit L34, A4-L76).
  useProtectedSurface('confirm', !!coupon);
  // A payment of nearly nothing is not one a coupon is handed out for (audit R2-L16).
  const enough = couponFrom !== null && payment.amount >= couponFrom;
  // Where the coupon goes: the account that paid, when it is a plain one; else the address the customer shows (audit R2-L18).
  const [shown, setShown] = useState<Address | null>(null);
  // Held to the send screens' check itself (audit A4-I83, A4 J13): never the zero address, a token's own contract, or this register's
  // own address. Refused in the same words, with the way to read another left on the screen.
  const [refused, setRefused] = useState<string | null>(null);
  useScanned('address', (r) => {
    const c = checkSendTo(network.id, r.address, { self: account.address, asked: coupon?.token });
    setRefused(c.ok ? null : RECIPIENT_REASON[c.reason]);
    // Read again (audit A4 C365): one refused does not leave the one before it standing.
    setShown(c.ok ? c.address : null);
  });
  const payerKind = usePayerKind(network, payment.payer, !!coupon && enough && !gone && !shown);
  const sending = useCouponSend({ network, account, token: coupon?.token ?? token, to: shown ?? (payerKind === 'plain' ? payment.payer : null), payer: payment.payer, amount: coupon?.amount ?? 1n, perDay, held, order: payment.hash ?? `block-${payment.block}`, feeCap, estimate: !!coupon && enough && !gone });
  const phase = sending.phase.kind;
  const busy = phase === 'preparing' || phase === 'sending' || phase === 'waiting';
  // The signed coupon's own recipient, also after the app's lock, before one read here (audit A4 C364).
  const to = sending.to;
  const scan = () => router.push({ pathname: '/scan', params: { want: 'address' } });

  // 「戻る」 here is 「つぎの会計へ」: this order is paid (audit A4 C252). As that one, not while a coupon goes out.
  usePreventRemove(!leaving, () => {
    if (!busy) onNext();
  });
  const payers = again.map((x) => (x.payer ? short(x.payer) : '?')).join(tl('、'));

  return (
    <Screen scroll stagger={false} contentStyle={styles.paid} footer={<Button label={tl('つぎの会計へ')} trailingIcon="arrowRight" disabled={busy || leaving} onPress={onNext} />}>
      {/* First, above all else: with a coupon's card below, it was drawn under that on a small phone (audit A4 C321). */}
      {gone ? (
        <KeepClear testID="gone-clear" style={[styles.other, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="assertive">
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.otherText, { color: t.colors.danger }]}>{tl('さっきの支払いが取り消されました。品物を渡していたら、お客さまに声をかけてください。')}</Text>
        </KeepClear>
      ) : null}
      <View style={styles.paidResult}>
        <DoneRing state="done" size={120} color={a.main} onColor={a.on} accessibilityLabel={tl('受け取りました')} />
        <Text style={[styles.resultTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
          {tl('受け取りました')}
        </Text>
        <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
          {amountText}
          <Text style={styles.symbol}> {token.symbol}</Text>
        </Text>
        <Text style={[t.type.num, styles.sub, { color: t.colors.sub }]}>{payment.payer ? tl('{address} から', { address: short(payment.payer) }) : tl('送り主は、取引から読み取れませんでした')}</Text>
        {single ? <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('（1 つの接続先だけで確かめました）')}</Text> : null}
      </View>
      {again.length ? <News tone="danger" icon="warning" text={tl('同じ額の入金が、ほかに {n} 件ありました（{addresses} から）。お客さまに確かめてください。', { n: again.length, addresses: payers })} /> : null}
      {earlier}

      {coupon ? (
        <Animated.View entering={FadeInDown.delay(300).duration(380)} style={[styles.coupon, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          {/* The whole card, its notes and the address among it: other apps' floating windows are asked to keep clear (D142). */}
          <KeepClear testID="coupon-clear" style={styles.couponClear}>
            <View style={styles.couponHead}>
              <TokenMark token={coupon.token} size={44} room={12} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.couponLabel, { color: t.colors.sub }]}>{tl('クーポン')}</Text>
                <Text style={[t.type.num, styles.couponAmount, { color: t.colors.ink }]} numberOfLines={1}>
                  {formatAmount(coupon.amount, coupon.token.decimals, 8)} {coupon.token.symbol}
                </Text>
              </View>
            </View>
            {/* Whom it goes to, when that is not who paid: once, whatever has come of it. */}
            {to && (to === shown || to.toLowerCase() !== payment.payer?.toLowerCase()) ? (
              <View style={styles.couponTo}>
                <Text style={[t.type.num, styles.couponNote, { flexShrink: 1, color: t.colors.ink }]}>{tl('送り先：{address}（読み取ったアドレス）', { address: short(to) })}</Text>
                {!gone && !sending.signed && (phase === 'idle' || phase === 'failed') ? <Pill label={tl('読み直す')} icon="scan" size="sm" onPress={scan} /> : null}
              </View>
            ) : null}
            {!payment.payer ? (
              <Text style={[styles.couponNote, { color: t.colors.sub }]}>{tl('送り主がわからないので、このお支払いにはクーポンを配れません。')}</Text>
            ) : gone && (phase === 'idle' || phase === 'failed') ? (
              <Text style={[styles.couponNote, { color: t.colors.danger }]}>{tl('支払いが取り消されたので、クーポンは配れません。')}</Text>
            ) : !enough && phase === 'idle' ? (
              <Text style={[styles.couponNote, { color: t.colors.sub }]}>
                {couponFrom === null
                  ? tl('クーポンを配る、いちばん少ない支払いが決まっていないので、この支払いには配りません。レジの設定で決められます。')
                  : tl('クーポンは、{amount} {symbol} 以上の支払いに配ります。', { amount: formatAmount(couponFrom, token.decimals, 8), symbol: token.symbol })}
              </Text>
            ) : !to && (phase === 'idle' || phase === 'failed') ? (
              payerKind === 'checking' ? (
                <View style={styles.couponBusy} accessibilityLiveRegion="polite">
                  <DoneRing state="loading" size={26} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('確かめています')} />
                  <Text style={[styles.waitText, { color: t.colors.ink }]}>{tl('送り先を確かめています')}</Text>
                </View>
              ) : (
                <View style={{ gap: 12 }}>
                  <Text style={[styles.couponNote, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
                    {payerKind === 'code'
                      ? tl('クーポンの送り先を確かめてください。払ったアドレスはコントラクト（取引所やアプリの中継など）なので、そこに送ると、お客さまに届かないことがあります。お客さまの受け取りのQRコード（アドレス）を読み取ってください。')
                      : tl('クーポンの送り先を確かめてください。払ったアドレスを確かめられませんでした。お客さまの受け取りのQRコード（アドレス）を読み取ってください。')}
                  </Text>
                  {refused ? (
                    <Text style={[styles.couponNote, { color: t.colors.danger }]} accessibilityLiveRegion="assertive">
                      {tl(refused)}
                    </Text>
                  ) : null}
                  <Button label={tl('お客さまのQRを読み取る')} icon="scan" onPress={scan} />
                </View>
              )
            ) : phase === 'done' ? (
              <CouponLine icon="check" color={t.colors.accent} text={tl('配りました')} />
            ) : phase === 'slow' ? (
              // Not in a block yet: no check mark (audit R2-L19). Looking again sends the same coupon, never a second.
              <View style={{ gap: 8 }}>
                <CouponLine icon="hourglass" color={t.colors.accent} text={tl('送りました。まだ確定していません')} />
                <Button label={tl('もう一度確かめる')} variant="secondary" onPress={() => void sending.send()} />
              </View>
            ) : phase === 'reverted' ? (
              <CouponLine icon="warning" color={t.colors.danger} text={tl('配れませんでした。手数料だけかかっています')} />
            ) : phase === 'unsure' ? (
              <CouponLine icon="hourglass" color={t.colors.accent} text={tl('まだ確かめられません。もう一度配らないでください')} />
            ) : busy ? (
              <View style={styles.couponBusy} accessibilityLiveRegion="polite">
                <DoneRing state="loading" size={26} color={tokenAccent(tokenColor(coupon.token), t.scheme).main} trackColor={alpha(tokenAccent(tokenColor(coupon.token), t.scheme).main, 0.2)} accessibilityLabel={tl('配っています')} />
                <Text style={[styles.waitText, { color: t.colors.ink }]}>{phase === 'preparing' ? tl('準備しています') : tl('配っています')}</Text>
              </View>
            ) : (
              <>
                {sending.phase.kind === 'failed' ? (
                  <Text style={[styles.couponNote, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
                    {sending.phase.reason === 'fee'
                      ? tl('配れませんでした。クーポンの残りか、手数料のための残高が足りないようです。')
                      : sending.phase.reason === 'gas'
                        ? tl('このトークンは送る時に多くの手数料を使うため、送れません。')
                        : tl('送れませんでした。もう一度スワイプしてください（二重には配られません）。')}
                  </Text>
                ) : null}
                {/* What handing it out costs the shop, before the swipe (audit A4-L75). */}
                <FeeRow network={network} quote={sending.fee} ratio={1} symbol={nativeToken(network.id).symbol} error={sending.feeError} onRetry={sending.estimateAgain} />
                <SwipeToConfirm label={tl('スワイプで配る')} flow={tokenFlow(tokenColor(coupon.token))} coin={coupon.token} resetKey={sending.phase} assistPrompt={sending.question} onConfirm={(proof) => void sending.send(proof)} />
              </>
            )}
          </KeepClear>
        </Animated.View>
      ) : null}
    </Screen>
  );
}

function CouponLine({ icon, color, text }: { icon: 'check' | 'warning' | 'hourglass'; color: string; text: string }) {
  return (
    <View style={styles.couponBusy} accessibilityLiveRegion="polite">
      <Icon name={icon} size={24} color={color} strokeWidth={2.6} />
      <Text style={[styles.waitText, { color }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  amount: { fontSize: 44, lineHeight: 50, textAlign: 'center' },
  symbol: { fontSize: 20 },
  sub: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
  wait: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 26 },
  waitText: { flexShrink: 1, fontSize: 16, fontWeight: '800', lineHeight: 22 },
  other: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noQr: { height: QR_SIZE, alignItems: 'center', justifyContent: 'center', gap: 16 },
  step: { fontSize: 20, fontWeight: '800', lineHeight: 28, textAlign: 'left', alignSelf: 'stretch' },
  note: { fontSize: 13, fontWeight: '700', lineHeight: 19, textAlign: 'center' },
  menuCard: { borderRadius: 24, paddingVertical: 14, paddingHorizontal: 18, gap: 6 },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  menuLabel: { fontSize: 12, fontWeight: '800' },
  menuName: { flex: 1, fontSize: 17, fontWeight: '800', lineHeight: 23 },
  menuSub: { fontSize: 12, fontWeight: '700', lineHeight: 17 },
  menuTitle: { flex: 1, fontSize: 17, fontWeight: '800', lineHeight: 23 },
  switch: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  otherText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  // As tall as the room there is, and more when what it holds is: it scrolls then.
  paid: { flexGrow: 1, justifyContent: 'center' },
  paidResult: { alignItems: 'center', gap: 10 },
  result: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  resultTitle: { fontSize: 28, fontWeight: '800', marginTop: 8 },
  coupon: { borderRadius: 28, padding: 18 },
  couponClear: { gap: 14 },
  couponHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  couponLabel: { fontSize: 14, fontWeight: '800' },
  couponAmount: { fontSize: 22 },
  couponNote: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  couponTo: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  couponBusy: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60 },
});
