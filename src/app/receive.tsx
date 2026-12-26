import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useSharedValue, withTiming, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AmountText } from '@/components/motion/AmountText';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { haptic } from '@/components/motion/haptics';
import { Button, Icon, NumberPad, Screen } from '@/components/ui';
import { OwnAddressCard } from '@/components/wallet/OwnAddressCard';
import { QrCode } from '@/components/wallet/QrCode';
import { TokenBackdrop } from '@/components/wallet/TokenBackdrop';
import { useAmountInput } from '@/components/wallet/useAmountInput';
import { activeAccount } from '@/core/accounts/accounts';
import { encodePaymentRequest } from '@/core/payment/eip681';
import { formatAmount, formatTyped } from '@/core/tokens/amount';
import { NOT_CHECKED_TEXT } from '@/core/vault/keyTrouble';
import { t as tl, tr } from '@/i18n';
import { fonts, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { useNetwork, useTokens } from '@/wallet/chainState';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * The QR's width, and the least it gives way to on a low screen. The address alone keeps 216: below that the mark in the
 * middle hides more of its few squares. Of a request, with 45 squares a side or more, 208 hides hardly more than 216.
 */
const QR = { most: 268, least: { plain: 216, amount: 208, token: 208 } };
/**
 * What is to stay in view beside the QR, in px at the ordinary text size: the bar, the currency and the card with the
 * whole address; with an amount, that too; with a token's, the words under the card, four lines of them. Whoever holds the
 * phone up to be read does not scroll (the owner's decisions D13 and D14 of 2026-12-24).
 */
const READ = { plain: 314, amount: 360, token: 453 };
/** What the buttons under it take where they are pinned: both with the address alone, else the one that copies it. */
const PINNED = { plain: 168, amount: 98, token: 98 };

/**
 * 2-2 受け取る: pick the currency (swipe or arrows), show the address as a
 * QR in that currency's colour, copy or share it. 「金額を決めて請求する」
 * draws up the number pad; the QR then carries token, amount and chain
 * (EIP-681).
 *
 * A token's request starts with the token's own address, the owner's comes after it: a wallet that does not know the
 * form could take the first one for the recipient, and what is paid there is lost (audit A4-I119). So the words under
 * the card ask for a look at the address, in the owner's words (D13). Ether's starts with the owner's: no words.
 */
export default function ReceiveScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const [network] = useNetwork();
  const tokens = useTokens();
  const account = activeAccount(wallet.accounts);
  // The currency it was opened for (Home's card showing, the fee currency from 送る); else the first.
  const { token: opened } = useLocalSearchParams<{ token?: string }>();
  const [index, setIndex] = useState(() => Math.max(0, tokens.findIndex((x) => x.id === opened)));
  const [amount, setAmount] = useState<bigint | null>(null);
  const [entering, setEntering] = useState(false);
  const [copied, setCopied] = useState(false);
  const halo = useSharedValue(index);
  const token = tokens[Math.min(index, tokens.length - 1)];
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  const input = useAmountInput(token.decimals);
  const { height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const kind = amount === null ? 'plain' : token.address ? 'token' : 'amount';
  /** What is left for the QR beside so much, which large text makes higher. */
  const left = (beside: number) => Math.round(height - insets.top - insets.bottom - beside * Math.max(1, fontScale));
  // Where even the least QR would leave some of it under the buttons (a low screen, large text), these are not pinned but
  // come after it: what does not fit on the screen is then a button first, not the address or the words about it.
  const pins = left(READ[kind] + PINNED[kind]) >= QR.least[kind];
  const qrSize = Math.max(QR.least[kind], Math.min(QR.most, left(READ[kind] + (pins ? PINNED[kind] : 0))));

  const go = (i: number) => {
    const next = Math.max(0, Math.min(tokens.length - 1, i));
    if (next === index) return;
    haptic.select();
    setIndex(next);
    halo.set(withTiming(next, { duration: 320 }));
    setAmount(null);
  };
  const swipe = usePanGesture({
    activeOffsetX: [-15, 15],
    failOffsetY: [-15, 15],
    onDeactivate: (e) => {
      if (e.translationX < -40) scheduleOnRN(go, index + 1);
      else if (e.translationX > 40) scheduleOnRN(go, index - 1);
    },
  });

  // Only an address derived again from the vault since the unlock is shown to be paid to (audit L31).
  if (!account || wallet.activeStatus !== 'ok') {
    const bad = wallet.activeStatus === 'bad';
    return (
      <Screen title={tl('受け取る')} back="close">
        {bad ? (
          <View style={[styles.problem, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
            <Icon name="warning" color={t.colors.danger} />
            <Text style={[styles.problemText, { color: t.colors.danger }]}>{tl('このアドレスは確かめられませんでした。ウォレットの画面を開いてください。')}</Text>
          </View>
        ) : account ? (
          <Text style={[styles.note, { color: t.colors.sub, marginTop: 24 }]} accessibilityLiveRegion="polite">
            {wallet.activeStatus === 'unread' ? tl(NOT_CHECKED_TEXT) : tl('アドレスを確かめています…')}
          </Text>
        ) : null}
        {bad ? <Button label={tl('ウォレットの画面へ')} variant="secondary" onPress={() => router.push('/manage/wallets')} /> : null}
      </Screen>
    );
  }

  const uri = encodePaymentRequest({
    to: account.address,
    chainId: network.chain.id,
    token: token.address,
    amount: amount ?? undefined,
  });
  // With no amount the plain address is easier for other wallets to read.
  const qrValue = amount === null ? account.address : uri;

  const change = () => {
    input.clear();
    setEntering(true);
  };
  const copy = async () => {
    await Clipboard.setStringAsync(account.address);
    haptic.success();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const copyButton = <Button label={copied ? tl('コピーしました') : tl('アドレスをコピー')} icon={copied ? 'check' : 'copy'} flow={tokenFlow(c)} coin={token} onPress={() => void copy()} />;
  const amountButton = <Button label={amount === null ? tl('金額を決めて請求する') : tl('金額を変える')} variant="secondary" onPress={change} />;

  return (
    <Screen
      title={tl('受け取る')}
      back="close"
      // Scrolls: with an amount set, the name and address went under the buttons on a short phone (owner, 2026-12-17).
      scroll
      backdrop={<TokenBackdrop tokens={tokens} index={index} progress={halo} />}
      footer={
        pins ? (
          <>
            {copyButton}
            {amount === null ? amountButton : null}
          </>
        ) : undefined
      }
    >
      <GestureDetector gesture={swipe}>
        <View style={{ gap: 16 }}>
          <View style={styles.switcher}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('前の通貨')}
              disabled={index === 0}
              onPress={() => go(index - 1)}
              style={[styles.arrow, index === 0 && styles.hidden]}
            >
              <Icon name="back" color={t.colors.ink} />
            </Pressable>
            <View style={{ alignItems: 'center', gap: 8 }}>
              <Animated.Text key={token.id} entering={FadeIn.duration(220)} style={[styles.name, { color: t.colors.ink }]}>
                {token.symbol}
              </Animated.Text>
              <View style={styles.dots}>
                {tokens.map((x, i) => (
                  <View
                    key={x.id}
                    style={[styles.dot, i === index && styles.dotOn, { backgroundColor: i === index ? a.main : t.colors.mute }]}
                  />
                ))}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('次の通貨')}
              disabled={index === tokens.length - 1}
              onPress={() => go(index + 1)}
              style={[styles.arrow, index === tokens.length - 1 && styles.hidden]}
            >
              <Icon name="chevronRight" color={t.colors.ink} />
            </Pressable>
          </View>
          {/* A new QR pops in when the currency or the amount changes. */}
          <Animated.View key={`${token.id}:${amount ?? ''}`} entering={ZoomIn.springify().damping(16).stiffness(220)} exiting={FadeOut.duration(120)}>
            <QrCode value={qrValue} token={token} color={c} size={qrSize} />
          </Animated.View>
        </View>
      </GestureDetector>

      {amount !== null ? (
        <Animated.Text entering={FadeIn.duration(220)} style={[t.type.num, styles.request, { color: t.colors.ink }]}>
          {/* The amount as large as ever; the words around it smaller (requestSuffix). */}
          <Text style={styles.requestSuffix}>
            {tr('{amount} を請求', {
              amount: (
                <Text style={[t.type.num, styles.request, { fontWeight: 'normal' }]}>
                  {formatAmount(amount, token.decimals, 8)} {token.symbol}
                </Text>
              ),
            })}
          </Text>
        </Animated.Text>
      ) : null}
      {/* Whose and which: the name and the whole address, so a look-alike address cannot pass (audit R2-M3, D14). */}
      <OwnAddressCard
        whole
        account={account}
        imported={wallet.accounts.wallets.find((w) => w.id === account.walletId)?.kind === 'privateKey'}
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tl('アドレスを共有する')}
            hitSlop={6}
            onPress={() => void Share.share({ message: amount === null ? account.address : uri })}
            style={[styles.share, { backgroundColor: t.colors.raise }]}
          >
            <Icon name="share" size={22} color={t.colors.ink} />
          </Pressable>
        }
      />
      {kind === 'token' ? (
        <Text style={[styles.look, { color: t.colors.ink }]}>
          {tl('このQRを正しく読めないウォレットもあるため、送り手のウォレットがEthPay以外の場合は、送金先アドレスが上記の通りになっているか確認してもらってください。')}
        </Text>
      ) : null}
      <Text style={[styles.note, { color: t.colors.sub }]}>{tl('{network} で受け取れます', { network: network.name })}</Text>
      {/* 「金額を変える」 is never pinned: the room at the bottom is for the address and the words about it. */}
      {pins && amount === null ? null : (
        <View style={styles.buttons}>
          {pins ? null : copyButton}
          {amountButton}
        </View>
      )}

      <BottomSheet visible={entering} onClose={() => setEntering(false)} accessibilityLabel={tl('請求する金額')}>
        <View style={{ gap: 14 }}>
          <Text style={[t.type.title, { color: t.colors.ink, textAlign: 'center' }]}>{tl('いくら請求しますか？')}</Text>
          <View style={styles.amountBox}>
            <AmountText
              text={input.text ? formatTyped(input.text) : '0'}
              color={input.text ? t.colors.ink : t.colors.mute}
              style={{ ...t.type.amount, fontSize: 56, lineHeight: 62 }}
            />
            <Text style={[styles.symbol, { color: t.colors.sub }]}>{token.symbol}</Text>
          </View>
          <NumberPad tone="sheet" tint={a.main} onDigit={input.onDigit} onDelete={input.onDelete} extraKey="decimal" />
          {/* The request is for this currency: its colour and its sign, as the copy button below the QR. */}
          <Button
            label={tl('この金額で請求する')}
            flow={tokenFlow(c)}
            coin={token}
            disabled={!input.value}
            onPress={() => {
              setAmount(input.value);
              setEntering(false);
            }}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  switcher: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  name: { fontSize: 30, fontFamily: fonts.numeric, letterSpacing: 0.3 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  dotOn: { width: 26 },
  request: { textAlign: 'center', fontSize: 22 },
  requestSuffix: { fontSize: 16, fontWeight: '800' },
  share: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  note: { textAlign: 'center', fontSize: 14, fontWeight: '700', marginTop: -8 },
  // As far apart as pinned ones.
  buttons: { gap: 12 },
  look: { marginHorizontal: 4, marginTop: -8, fontSize: 14, lineHeight: 21, fontWeight: '700', textAlign: 'left' },
  problem: { borderRadius: 18, padding: 14, flexDirection: 'row', gap: 10 },
  problemText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
  amountBox: { alignItems: 'center', gap: 2, paddingVertical: 6 },
  symbol: { fontSize: 18, fontFamily: fonts.latinBold },
});
