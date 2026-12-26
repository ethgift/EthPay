import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { Button, Icon, Screen } from '@/components/ui';
import { QrCode } from '@/components/wallet/QrCode';
import { LookalikeText } from '@/components/wallet/RecipientNote';
import { SCREEN_GAP, screenEdges } from '@/components/ui/Screen';
import { KeepClear } from '@/components/ui/Sensitive';
import { TokenBackdrop } from '@/components/wallet/TokenBackdrop';
import { activeAccount } from '@/core/accounts/accounts';
import { midAddress } from '@/core/accounts/addressText';
import type { Network } from '@/core/chain/networks';
import { groupedLines, paidHere, recipientKind } from '@/core/contacts/lookalike';
import { useProtectedSurface } from '@/core/guard/protect';
import { NOT_CHECKED_TEXT } from '@/core/vault/keyTrouble';
import { formatTime } from '@/i18n/dates';
import { useJsonStore } from '@/store/jsonStore';
import { getHistoryStore } from '@/wallet/chainState';
import { useKnownAddresses } from '@/wallet/knownRecipients';
import { t as tl } from '@/i18n';
import { alpha, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { removalNote, useDelegationRemoval } from '@/wallet/delegationRemoval';
import { useLeftoverRemoval } from '@/wallet/leftoverRemoval';
import { namedPayer, signQuestion, sponsorDraft, sponsoredNetwork, SPONSORED_REFUSAL_TEXT, useSponsorDraft, useSponsoredPay } from '@/wallet/sponsoredPay';
import { twinText } from '@/wallet/twinText';
import { useTwin } from '@/wallet/useTwin';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * お店のレジの「手数料はお店」 (docs/EIP7702.md §8), the customer's screen: the amount and the shop, one swipe to sign,
 * then the answer as a QR for the register. The register sends it and pays the fee; this screen turns to 「支払いました」
 * once it is in a block. An account with keys or settings left by an earlier use of Calibur is not paid from this way
 * (D153): the ordinary QR, and 「残った鍵を消す」 by a transaction of its own (offered only where an endpoint searches the
 * account's events that far back: never with public RPCs alone, 2026-12-16).
 */
export default function SponsoredPayScreen() {
  const t = useTheme();
  // Other apps' windows kept off the swipe that signs, as on the send confirmation (audit L34, A4-L76).
  useProtectedSurface('confirm');
  const router = useRouter();
  const wallet = useWallet();
  const account = wallet.activeStatus === 'ok' ? activeAccount(wallet.accounts) : null;
  const order = useSponsorDraft();
  const { check, phase, pay, again } = useSponsoredPay(order, account);
  const history = useJsonStore(getHistoryStore());
  const twinTo = useTwin(history);
  const known = useKnownAddresses();
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // How high the screen is and what stands on it, each the same wherever the notice and the swipe are drawn (J30).
  // `shop`: from the top of the shop's card to the end of its name (`withTop`).
  const [high, setHigh] = useState({ screen: 0, amount: 0, shop: 0, notice: 0, act: 0 });
  const part = (name: keyof typeof high, withTop = false) => (e: LayoutChangeEvent) => {
    const h = Math.ceil(e.nativeEvent.layout.height + (withTop ? e.nativeEvent.layout.y : 0));
    setHigh((was) => (was[name] === h ? was : { ...was, [name]: h }));
  };
  /** Closing while the answer may still be used: said first, once (D155 2), in a sheet; the screen goes once the sheet has gone. */
  const [closing, setClosing] = useState<'no' | 'asked' | 'leaving' | 'go'>('no');
  const answering = phase.kind === 'answer';
  // Asked over that answer only: the next one begins without the sheet (audit A4-I183). On its way out, it goes, as meant.
  const [asking, setAsking] = useState(answering);
  if (asking !== answering) {
    setAsking(answering);
    if (!answering && closing !== 'go') setClosing(closing === 'leaving' ? 'go' : 'no');
  }
  usePreventRemove(answering && closing !== 'go', () => setClosing('asked'));
  useEffect(() => {
    if (closing === 'go') router.dismissTo('/');
  }, [closing, router]);

  // The order belongs to this visit: leaving the screen forgets it.
  useEffect(() => () => sponsorDraft.set(null), []);
  const close = () => (answering && closing !== 'go' ? setClosing('asked') : router.dismissTo('/'));
  const title = tl('お店に支払う');

  if (!order || !account) {
    return (
      <Screen title={title} back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>{order && wallet.activeStatus === 'unread' ? tl(NOT_CHECKED_TEXT) : tl('お支払いの内容がありません。お店のQRコードを、もう一度読み取ってください。')}</Text>
      </Screen>
    );
  }

  if (check.kind === 'loading' || phase.kind === 'checking') {
    // Its time is over and the chain has not said yet whether the shop was paid (audit A4-L84): no QR any more.
    const text = phase.kind === 'checking' ? tl('期限が切れました。お店に届いたかどうかを確かめています。') : tl('確かめています');
    return (
      <Screen title={title} back="close">
        <View style={styles.center} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={72} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel={text} />
          <Text style={[styles.centerText, { color: t.colors.ink }]}>{text}</Text>
        </View>
      </Screen>
    );
  }

  if (check.kind === 'refused') {
    return (
      <Screen title={title} back="close" scroll={check.reason === 'leftovers'} footer={<Button label={tl('とじる')} onPress={close} />}>
        <View style={styles.center}>
          <View style={[styles.stop, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={44} color={t.colors.danger} />
          </View>
          <Text style={[styles.centerTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {tl('このQRでは払えません')}
          </Text>
          <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]}>{tl(SPONSORED_REFUSAL_TEXT[check.reason])}</Text>
          {check.reason !== 'self' ? <Text style={[styles.sub, { color: t.colors.sub, textAlign: 'center' }]}>{tl('お店の人に、ふつうのQRコードに切り替えてもらってください。')}</Text> : null}
        </View>
        {check.reason === 'leftovers' && check.removable && sponsoredNetwork(order.chainId) ? <LeftoverRemoval network={sponsoredNetwork(order.chainId)!} account={account} /> : null}
      </Screen>
    );
  }

  const { token, amountText, network } = check.ready;
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const payer = namedPayer(account, wallet.accounts.accounts);

  if (phase.kind === 'done') {
    return (
      <Screen footer={<Button label={tl('ホームへ')} onPress={close} />}>
        <View style={styles.center}>
          <DoneRing state="done" size={120} color={a.main} onColor={a.on} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('支払いました')} />
          <Text style={[styles.centerTitle, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            {tl('支払いました')}
          </Text>
          <Amount text={amountText} symbol={token.symbol} />
          <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('手数料は、お店が払いました')}</Text>
        </View>
      </Screen>
    );
  }

  if (phase.kind === 'gone') {
    return (
      <Screen title={title} back="close" footer={<Button label={tl('とじる')} onPress={close} />}>
        <View style={styles.center}>
          <View style={[styles.stop, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={44} color={t.colors.danger} />
          </View>
          <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]} accessibilityLiveRegion="polite">
            {tl('この署名は使えなくなりました。お店の人に、入金を確かめてもらってください。')}
          </Text>
        </View>
      </Screen>
    );
  }

  if (phase.kind === 'answer') {
    return (
      <Screen title={title} back="close" onBack={close} scroll stagger={false}>
        <Amount text={amountText} symbol={token.symbol} />
        <Text style={[styles.body, { color: t.colors.ink, textAlign: 'center' }]}>{tl('支払いQRコードです。\nお店の人に読み取ってもらってください。')}</Text>
        {/* Drawn at once, with no zoom and no fade (stagger off above): twice on the emulator check (2026-12-14) the
            zoom stopped at its first frame and the QR stayed blank until the screen was drawn again (question 2,
            owner's decision 2026-12-15). */}
        <View>
          {/* The token's own mark and colour, as the register's QR (2026-12-16, the owner). */}
          <QrCode value={phase.text} token={token} color={c} size={300} />
        </View>
        <View style={[styles.wait, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={26} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('待っています')} />
          <Text style={[styles.waitText, { color: t.colors.ink }]}>{tl('お店が送るのを待っています')}</Text>
        </View>
        <View style={{ gap: 2 }}>
          {phase.long ? (
            // Not ten minutes: the endpoint's block time was far ahead (audit A4-I31). Once closing is asked, the sheet says it.
            closing !== 'no' ? null : (
              <Text style={[styles.sub, { color: t.colors.sub }]}>
                {tl('この署名は {time} まで使えます。お店が送らなかったと言っても、それまでは払い直さないでください。', { time: formatTime(Number(phase.deadline) * 1000) })}
              </Text>
            )
          ) : (
            <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('この署名は、10分間のみ有効です。')}</Text>
          )}
          <Text style={[styles.sub, { color: t.colors.sub }]}>{tl('ネットワーク手数料はお店負担です。')}</Text>
        </View>
        {/* A sheet, seen at once: under the QR it was below the screen on a short phone, and × seemed to do nothing (audit A4, C267). */}
        <BottomSheet
          visible={closing === 'asked'}
          onClose={() => setClosing('no')}
          onClosed={() => setClosing((was) => (was === 'leaving' ? 'go' : was))}
          accessibilityLabel={tl('とじる')}
        >
          <View style={{ gap: 14 }}>
            <Text style={[styles.body, { color: t.colors.warn }]}>
              {tl('この署名は {time} まで使えます。お店が送らなかったと言っても、それまでは払い直さないでください。', { time: formatTime(Number(phase.deadline) * 1000) })}
            </Text>
            <Text style={[styles.sub, { color: t.colors.ink }]}>{tl('とじても、ウォレットの画面の「お店への支払いが進行中です」から、もう一度出せます。')}</Text>
            <Button label={tl('とじる')} onPress={() => setClosing('leaving')} />
            <Button label={tl('もどる')} variant="secondary" onPress={() => setClosing('no')} />
          </View>
        </BottomSheet>
      </Screen>
    );
  }

  const busy = phase.kind === 'signing';
  // The shop's address as on the ordinary send screen (D157, audit A3B-L5): one that looks like an address the owner
  // knows without being it (red), and a payment to it a moment ago, or a signature a shop may still send (yellow, D155,
  // audit A4-L72).
  // Either way Face ID or the PIN, whatever the amount.
  const who = recipientKind(order.shop, known);
  const lookalike = who.kind === 'lookalike' ? who.like : undefined;
  // Not of the very signature this screen says ran out before it reached the shop (audit A4-I182), unless nobody but the
  // usual endpoint could say so (audit A4 C367).
  const twin = twinTo(order.shop, network.id, phase.kind === 'expired' && !phase.unsettled ? phase.digest : null);
  const warn = { lookalike: !!lookalike, twin: !!twin };
  // Paid this address before from this account, on this network, or it is one the owner knows. Only a payment in a block:
  // not a signature the shop never used, an allowance, a send a site asked for, or a row in doubt (audit A4-I131).
  const shopKey = order.shop.toLowerCase();
  const firstTime = who.kind === 'first' && !history.some((s) => s.network === network.id && s.from.toLowerCase() === account.address.toLowerCase() && s.to.toLowerCase() === shopKey && paidHere(s) && !s.doubt);
  // The swipe stays at the bottom of the screen (2026-12-16, the owner), the notice right above it (audit A4, C267). Only
  // where the notice would take more than a third of the screen, or leave less of the page than its bar, the amount and
  // the shop's name (a low screen, a split one, large text), the three stand at the end of the page instead: the amount,
  // the shop and every warning are passed on the way to the swipe (J30, J49).
  const warned = !!lookalike || !!twin;
  const noticeMax = windowHeight / 3;
  const edges = screenEdges(insets);
  const pinned = edges.footer + (warned ? high.notice + 12 : 0) + high.act;
  const inPage =
    high.screen > 0 && high.act > 0 && ((warned && high.notice > noticeMax) || high.screen - pinned < edges.bar + high.amount + SCREEN_GAP + high.shop);
  const notice = warned ? (
    <View onLayout={part('notice')} style={{ gap: 10 }}>
      {lookalike ? (
        <KeepClear testID="lookalike-warning" style={[styles.card, { backgroundColor: t.colors.dangerSoft }]}>
          <LookalikeText like={lookalike} address={order.shop} showOwn={!!order.name} style={[styles.body, { color: t.colors.danger }]} />
        </KeepClear>
      ) : null}
      {twin ? (
        <KeepClear testID="twin-warning" style={[styles.card, { backgroundColor: t.colors.warnSoft }]}>
          <Text style={[styles.body, { color: t.colors.warn }]}>{twinText(twin)}</Text>
        </KeepClear>
      ) : null}
    </View>
  ) : null;
  const act = busy ? (
    <View style={[styles.wait, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
      <DoneRing state="loading" size={28} color={a.main} trackColor={alpha(a.main, 0.2)} accessibilityLabel={tl('署名しています')} />
      <Text style={[styles.waitText, { color: t.colors.ink }]}>{tl('署名しています')}</Text>
    </View>
  ) : (
    <View style={{ gap: 12 }}>
      {notice && !inPage ? (
        // At its own height: all of it fits, once it is measured.
        <ScrollView testID="pay-warnings" style={{ flexGrow: 0, maxHeight: noticeMax }} persistentScrollbar>
          {notice}
        </ScrollView>
      ) : (
        notice
      )}
      <View onLayout={part('act')} style={{ gap: 12 }}>
        <SwipeToConfirm
          label={tl('支払いQRコードを作成')}
          flow={tokenFlow(c)}
          coin={token}
          resetKey={phase}
          assistPrompt={signQuestion(amountText, token.symbol, payer, warn)}
          onConfirm={(proof) => {
            if (phase.kind === 'expired') again();
            void pay(proof, warn);
          }}
        />
        <Text style={[styles.sub, { color: t.colors.sub, textAlign: 'center' }]}>{tl('作成したQRコードはお店以外に見られないようにご注意ください。')}</Text>
      </View>
    </View>
  );
  return (
    <Screen
      title={title}
      back="close"
      scroll
      backdrop={
        <>
          <TokenBackdrop tokens={[token]} />
          <View testID="pay-screen" pointerEvents="none" onLayout={part('screen')} style={StyleSheet.absoluteFill} />
        </>
      }
      footer={inPage ? undefined : act}
    >
      {/* The amount and the shop: other apps' floating windows are asked to keep clear of them, as of the warnings and
          the swipe below (D142, audit A4-L76). */}
      <KeepClear testID="amount-clear" onLayout={part('amount')} style={{ alignItems: 'center', gap: 2 }}>
        <Text style={[styles.cardLabel, { color: t.colors.sub }]}>{tl('支払う金額')}</Text>
        <Amount text={amountText} symbol={token.symbol} />
        {/* Which address pays, as on the ordinary send screen, only where there is another (audit A4-I89). */}
        {payer ? (
          <View testID="payer" accessible accessibilityLabel={`${tl('あなた')} ${payer.name} ${payer.address}`} style={styles.meRow}>
            <View style={[styles.meChip, { backgroundColor: t.colors.surface }]}>
              <Text style={[styles.meChipText, { color: t.colors.sub }]}>{tl('あなた')}</Text>
            </View>
            {/* Large text takes a second line: the address's end is not cut (audit A4, J34). */}
            <Text style={[styles.meText, { color: t.colors.ink }]}>
              {tl('{name}　{start} ・・ {end}', { name: payer.name, start: payer.address.slice(0, 6), end: payer.address.slice(-4) })}
            </Text>
          </View>
        ) : null}
      </KeepClear>
      <KeepClear testID="shop-clear">
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.cardLabel, { color: t.colors.sub }]}>{tl('支払い先')}</Text>
          {order.name ? (
            <Text onLayout={part('shop', true)} style={[styles.shopName, { color: t.colors.ink }]} numberOfLines={2}>
              {order.name}
            </Text>
          ) : null}
          {/* The address shortened (0x + 8 … 8) and the network on one small line under the name (2026-12-16, the owner);
              a QR without a name has only this, in the ink colour. Large text takes a second line: nothing of it is cut
              (audit A4, C323). While there is a look-alike, the shop's whole address stands once (J31, J52): in the
              notice under a name, with only the network here, and here without one. */}
          <Text
            onLayout={order.name ? undefined : part('shop', true)}
            style={[order.name ? styles.addressSub : styles.address, { color: order.name ? t.colors.sub : t.colors.ink }]}
            accessibilityLabel={order.name && lookalike ? network.name : `${order.shop} ${network.name}`}
          >
            {lookalike ? (order.name ? network.name : `${groupedLines(order.shop).join('\n')}\n${network.name}`) : tl('{address}・{network}', { address: midAddress(order.shop), network: network.name })}
          </Text>
          {/* The register's name is the shop's own word: said so until the customer has paid this address (2026-12-16). */}
          {order.name && firstTime ? (
            <View style={[styles.badge, { backgroundColor: t.colors.raise }]}>
              <Text style={[styles.badgeText, { color: t.colors.ink }]}>{tl('はじめて払うお店です。名前は、お店が自分でつけたものです')}</Text>
            </View>
          ) : null}
          <View style={[styles.badge, { backgroundColor: t.colors.accentSoft }]}>
            <Text style={[styles.badgeText, { color: t.colors.accent }]}>{tl('ネットワーク手数料は、お店が払います')}</Text>
          </View>
        </View>
      </KeepClear>

      {phase.kind === 'failed' ? (
        <Text style={[styles.body, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
          {tl('署名できませんでした。もう一度スワイプしてください。')}
        </Text>
      ) : null}
      {phase.kind === 'expired' ? (
        <Text style={[styles.body, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
          {phase.unsettled ? tl('この署名は使えなくなりました。お店の人に、入金を確かめてもらってください。') : tl('期限が切れました。お店には届いていません。もう一度払うときは、スワイプしてください。')}
        </Text>
      ) : null}

      {inPage ? act : null}
    </Screen>
  );
}

/**
 * 「残った鍵を消す」 (D153): one transaction of the account's own, fee in ETH from the account, Face ID or the PIN.
 * Should it be turned back in its block (it is never sent unless other endpoints ran it through), the delegation may be
 * on with the old keys alive: 「委任を取り消す」 is offered at once.
 */
function LeftoverRemoval({ network, account }: { network: Network; account: { id: string; address: `0x${string}` } }) {
  const t = useTheme();
  const { phase, remove } = useLeftoverRemoval(network, account);
  const undo = useDelegationRemoval(network, account);
  const undoNote = removalNote(undo.phase);
  const card = [styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }];
  if (phase.kind === 'working' || phase.kind === 'pending') {
    const label = phase.kind === 'pending' ? tl('消す取引を送りました。ブロックに入るのを待っています。この取引は取り消せません。入るまで、このアドレスをほかのウォレットで使わないでください。') : tl('消しています');
    return (
      <View style={[styles.wait, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
        <DoneRing state="loading" size={28} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel={label} />
        <Text style={[styles.waitText, { color: t.colors.ink }]}>{label}</Text>
      </View>
    );
  }
  if (phase.kind === 'done') {
    return (
      <Animated.View entering={FadeIn.duration(220)} style={card} accessibilityLiveRegion="polite">
        <Text style={[styles.body, { color: t.colors.ink }]}>{tl('残っていた鍵や設定を消しました。次のお会計から、手数料をお店が払う支払いができます。')}</Text>
      </Animated.View>
    );
  }
  if (phase.kind === 'failed' && phase.reason === 'reverted') {
    return (
      <Animated.View entering={FadeIn.duration(220)} style={[styles.card, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="assertive">
        <Text style={[styles.body, { color: t.colors.danger }]}>{tl('消す取引が、ブロックの中で失敗しました。残っていた鍵が使える状態かもしれません。すぐに委任を取り消してください。')}</Text>
        {undo.phase.kind === 'done' ? (
          <Text style={[styles.sub, { color: t.colors.ink }]}>{tl('委任を取り消しました。')}</Text>
        ) : (
          <Button label={tl('委任を取り消す')} variant="danger" disabled={undo.phase.kind === 'working'} onPress={() => void undo.remove()} />
        )}
        {undoNote ? <Text style={[styles.sub, { color: t.colors.ink }]}>{undoNote}</Text> : undo.phase.kind === 'failed' ? <Text style={[styles.sub, { color: t.colors.danger }]}>{tl('取り消せませんでした。ネットワークを {network} にして、設定の「ウォレットの管理」でこのアドレスを開き、もう一度ためしてください。', { network: network.name })}</Text> : null}
      </Animated.View>
    );
  }
  const why =
    phase.kind !== 'failed'
      ? null
      : phase.reason === 'fee'
        ? tl('手数料の ETH が足りないため、消せませんでした。')
        : phase.reason === 'too-many'
          ? tl('残っている鍵や許しが多すぎて、ここでは消せません。')
          : phase.reason === 'still'
            ? tl('消したあとも、まだ残っているものがあります。もう一度ためしてください。')
            : phase.reason === 'turn'
              ? tl('前の取引が入るのを待っています')
              : phase.reason === 'unread'
                ? tl('取引は通りました。消えたかどうかは、まだ確かめられません。')
                : phase.reason === 'unknown'
                  ? tl('送れたか、まだ確かめられません。もう一度ためしてください（二重にはなりません）。')
                  : tl('消せませんでした。電波のよいところで、もう一度ためしてください。');
  const grey = phase.kind === 'failed' && (phase.reason === 'turn' || phase.reason === 'unread' || phase.reason === 'unknown');
  return (
    <Animated.View entering={FadeIn.duration(220)} style={card}>
      <Text style={[styles.sub, { color: t.colors.ink }]}>{tl('残っている鍵や設定は、このアカウントから取引を送って消せます。手数料は、このアカウントの ETH で払います。消すと、次からは手数料をお店が払う支払いができます。')}</Text>
      {why ? (
        <Text style={[styles.sub, { color: grey ? t.colors.sub : t.colors.danger }]} accessibilityLiveRegion="polite">
          {why}
        </Text>
      ) : null}
      <Button label={tl('残った鍵を消す')} variant="secondary" onPress={() => void remove()} />
    </Animated.View>
  );
}

function Amount({ text, symbol }: { text: string; symbol: string }) {
  const t = useTheme();
  return (
    <Text style={[t.type.amount, styles.amount, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`${text} ${symbol}`}>
      {text}
      <Text style={styles.symbol}> {symbol}</Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  centerText: { fontSize: 18, fontWeight: '800', textAlign: 'center' },
  centerTitle: { fontSize: 28, fontWeight: '800', textAlign: 'center' },
  stop: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  body: { fontSize: 16, fontWeight: '700', lineHeight: 25 },
  sub: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  card: { borderRadius: 28, padding: 18, gap: 12 },
  cardLabel: { fontSize: 14, fontWeight: '800' },
  meRow: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%', marginTop: 6 },
  meChip: { minHeight: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: 'center' },
  meChipText: { fontSize: 12, fontWeight: '800' },
  meText: { fontSize: 14, fontWeight: '800', flexShrink: 1 },
  address: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  addressSub: { fontSize: 12, fontWeight: '700', lineHeight: 17 },
  shopName: { fontSize: 24, fontWeight: '800', lineHeight: 31 },
  badge: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  badgeText: { fontSize: 14, fontWeight: '800', lineHeight: 20 },
  amount: { fontSize: 48, lineHeight: 54, textAlign: 'center' },
  symbol: { fontSize: 22 },
  wait: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 22, borderRadius: 30 },
  waitText: { fontSize: 16, fontWeight: '800' },
});
