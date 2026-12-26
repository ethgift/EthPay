import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, ScrollView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { AmountText } from '@/components/motion/AmountText';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { haptic } from '@/components/motion/haptics';
import { SwipeNext } from '@/components/motion/SwipeNext';
import { useShake } from '@/components/motion/useShake';
import { Button, Icon, NumberPad, Screen, Slider, usePadRoom } from '@/components/ui';
import { TokenBackdrop } from '@/components/wallet/TokenBackdrop';
import { useAmountInput } from '@/components/wallet/useAmountInput';
import type { Address } from 'viem';

import { activeAccount } from '@/core/accounts/accounts';
import { atRatio } from '@/core/chain/feeGuard';
import type { NetworkId } from '@/core/chain/networks';
import { amountAt, formatAmount, formatTyped, fractionOf, parseAmount, sliderStep, toDecimalString } from '@/core/tokens/amount';
import { balanceUnread, fetchBalances } from '@/core/tokens/balances';
import type { Token } from '@/core/tokens/registry';
import { maxSendable } from '@/core/tokens/transfer';
import { t as tl } from '@/i18n';
import { alpha, lighten, mixRamp, size as sizes, space, tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import {
  FEE_GAS_RESERVE,
  getClient,
  NATIVE_SEND_GAS,
  useBalances,
  useMaxFeePerGas,
  useNetwork,
  useTokens,
} from '@/wallet/chainState';
import { plainSendGas, tokenSendGas } from '@/wallet/feeQuote';
import { useFeeRatio } from '@/wallet/feeRatio';
import { useFlowSteps } from '@/wallet/flowSteps';
import { l1FeeMax } from '@/wallet/sendFunds';
import { offeredTokens, sendDraft, sendSymbol, useSendDraft } from '@/wallet/sendDraft';
import { findAnyToken } from '@/wallet/tokenState';
import { useCloseSend, useEndSend } from '@/wallet/useCloseSend';
import { useWallet } from '@/wallet/WalletProvider';

type Stop = { kind: 'fee' };

/**
 * 2-3 ② 金額: drag the slider under the balance (0 to everything), or type
 * the amount on the number pad below it. Swipe or use the arrows to change currency; the
 * screen takes that currency's colour. Too much turns red and shakes; a
 * missing fee stops here. What is typed is kept in the send draft as it is
 * typed, so the steps of sending can be gone through in either direction. (送金認証の設定 does not stop a send: it decides on the
 * next screen whether the swipe is enough.)
 */
export default function AmountScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const [network] = useNetwork();
  const shown = useTokens();
  const draft = useSendDraft();
  const close = useCloseSend();
  const end = useEndSend();
  const visited = useFlowSteps('send', 2);
  const account = activeAccount(wallet.accounts);
  const held = useBalances(account?.address);
  const { balances } = held;
  // At the ratio the next screen starts with, and signs at (audit A4, C296, C297).
  // Both as they are now, also after coming back from it (J28).
  const inView = useIsFocused();
  const maxFeeNow = useMaxFeePerGas(inView);
  const ratio = useFeeRatio(network.id);
  const maxFeePerGas = maxFeeNow === null ? null : atRatio(maxFeeNow, ratio);
  const { style: shakeStyle, shake } = useShake();
  const [stop, setStop] = useState<Stop | null>(null);
  const room = usePadRoom(2);

  // The currency a payment request asked for, when it is not among those shown (hidden, taken off the list, never
  // registered): offered first, for this send only (audit M15).
  const tokens = offeredTokens(shown, draft, network.id);
  const asked = tokens !== shown ? (draft.asked ?? null) : null;
  const found = tokens.findIndex((x) => x.id === draft.tokenId);
  // Never another currency in the place of the one the send is for (audit M15): one that is not here ends the send.
  // The first card only when no currency was chosen yet (a send begun by typing the recipient).
  const [lost] = useState(() => !!draft.tokenId && found < 0);
  useEffect(() => {
    if (lost) end();
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost]);
  // Gone since arrival: the wallet moved to another network under these screens (the browser over them). Nothing is put
  // in its place; coming back to the send screens ends the send (send/_layout, audit A2-L53), in an added network's own
  // currency too (send/_layout reads its network from its id).
  const stray = !lost && !!draft.tokenId && found < 0;
  // Blank as well once that send is closed (the draft cleared while these screens slide away): not drawn for a moment in
  // the new network's currency. Drawn again when the draft's currency is offered again (the network switched back).
  const [strayed, setStrayed] = useState(false);
  if (stray && !strayed) setStrayed(true);
  else if (strayed && found >= 0) setStrayed(false);
  const startIndex = found < 0 ? 0 : found;
  const [index, setIndex] = useState(startIndex);
  const halo = useSharedValue(startIndex);
  const token = tokens[Math.min(index, tokens.length - 1)];
  const c = tokenColor(token);
  const a = tokenAccent(c, t.scheme);
  // Ungrouped digits, as they are typed: the grouping mark differs by language (audit A4-L70).
  const input = useAmountInput(token.decimals, draft.amount ? toDecimalString(draft.amount, token.decimals) : '');

  const native = tokens.find((x) => !x.address)!;
  // The asked currency is not among those whose balances are read for Home: read on its own.
  const askedBalance = useOneBalance(network.id, account?.address, asked?.token ?? null);
  const balance = balances?.[token.id] ?? (token.id === asked?.token.id ? askedBalance : null);
  // A token the owner has not registered: its balance is said plainly (the owner's words, audit M15).
  const unregistered = token.id === asked?.token.id && !asked.registered;
  // What is held of the currency the fee is paid in, or null when that was not read: not 0, and a number from before
  // says nothing of now (audit A4-L38: a send was stopped with 「手数料の ETH が足りません」 for a balance the endpoint
  // did not give). Nothing is said to be short then; the next screen works the fee out with the network.
  const nativeBalance = balanceUnread(held, native.id) ? null : (balances?.[native.id] ?? null);
  // The gas a send of the network's own currency to this recipient needs: more than 21,000 to a contract wallet or an
  // EIP-7702 account, so the most that can be chosen leaves the fee for it (audit A2-L5, D131). Null until known.
  const sendGas = useSendGas(network.id, account?.address, draft.to);
  // The gas a send of this token to this recipient needs (more to one who holds none of it, and after EIP-8037 much
  // more: audit A4-M10); null until known, or when it cannot be estimated.
  const tokenGas = useTokenGas(network.id, account?.address, token, draft.to);
  /** What a send of this currency pays at most, as it is priced now; null until known. */
  const feeMost = maxFeePerGas === null ? null : token.address ? (tokenGas ?? FEE_GAS_RESERVE) * maxFeePerGas : sendGas === null ? null : sendGas.gas * maxFeePerGas + sendGas.l1;
  // With room for the price to go up before the next screen works it out again: without it, every second send of all
  // there is was turned away on Ethereum (audit A4, C296).
  const feeReserve = feeMost === null ? null : (feeMost * RESERVE_PERCENT) / 100n;
  // For the network's own currency, none until the recipient's gas is known (a moment): a "most" too high is never offered.
  const max = balance === null || (!token.address && feeReserve === null && maxFeePerGas !== null) ? null : maxSendable(token, balance, feeReserve);
  const value = input.value ?? 0n;
  // All there is, chosen with the slider: it stays all when the fee kept back changes (audit A4 J28). Never under the
  // next screen, which shows and signs the draft's amount. Kept in the draft too, for the screen opened anew from the
  // recipient: it came back at 100% with 「足りません」 once the price had gone up (audit A4-I185).
  const [all, setAll] = useState<bigint | null>(draft.all ? draft.amount : null);
  if (inView && max && all && value === all && max !== all) {
    setAll(max);
    input.setRaw(max);
  }
  const over = max !== null && value > max;
  // The currency the send was begun with, while a request's other currency is the one on this screen (D127).
  const switchedFrom = draft.switched && draft.switched.to === token.id ? ((tokens.find((x) => x.id === draft.switched?.from) ?? findAnyToken(draft.switched.from))?.symbol ?? null) : null;

  // The draft follows what is typed (and the currency chosen), so going back to the recipient and
  // coming here again finds both as they were left. "1." counts as 1.
  const typed = input.value ?? (input.text.endsWith('.') ? parseAmount(input.text.slice(0, -1), token.decimals) : null);
  const whole = all !== null && typed === all;
  useEffect(() => {
    if (!lost && !stray && !strayed) sendDraft.set({ tokenId: token.id, amount: typed, all: whole || undefined });
    // Not run again for `stray` alone: once the send is closed (the draft cleared), that would write tokens[index] back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost, token.id, typed, whole]);

  const go = (i: number) => {
    const next = Math.max(0, Math.min(tokens.length - 1, i));
    if (next === index) return;
    haptic.select();
    setIndex(next);
    halo.set(withTiming(next, { duration: 320 }));
    input.clear();
  };
  const swipe = usePanGesture({
    activeOffsetX: [-20, 20],
    failOffsetY: [-15, 15],
    onDeactivate: (e) => {
      if (e.translationX < -40) scheduleOnRN(go, index + 1);
      else if (e.translationX > 40) scheduleOnRN(go, index - 1);
    },
  });

  const step = max ? sliderStep(max, token.decimals) : 1n;
  const fraction = max ? fractionOf(value, max) : 0;
  const percent = Math.round(fraction * 100);

  // What the button and the swipe over the keys both wait for (audit A4, C315): an amount, and what was read of it.
  const ready = !!account && !!draft.to && value > 0n && balance !== null && (!!token.address || sendGas !== null);
  const next = () => {
    if (!ready) return;
    if (over) return shake();
    if (feeMost !== null && nativeBalance !== null && nativeBalance < feeMost + (token.address ? 0n : value)) {
      haptic.error();
      return setStop({ kind: 'fee' });
    }
    sendDraft.set({ tokenId: token.id, amount: value });
    router.push('/send/confirm');
  };

  if (lost || stray || strayed) return <View style={{ flex: 1, backgroundColor: t.colors.bg }} />;

  const amountText = input.text ? formatTyped(input.text) : '0';
  // Keys that are scrolled to take the amount out of view as it is typed: it stands over them then, small, where that
  // still leaves room for two rows of keys (audit A4, J32).
  const pinned = room.scrolls && room.view >= PINNED + 6 + 2 * sizes.touch;
  const size = pinned || amountText.length > 11 ? PINNED : amountText.length > 8 ? 52 : 68;
  const dark = t.scheme === 'dark';
  // The percentage takes the colour the slider has reached (lighter on the dark background, to stay readable).
  const pctColor = dark ? lighten(mixRamp(a.ramp, fraction), 0.45) : mixRamp(a.ramp, fraction);

  // Measured as a whole, with the amount over what scrolls or in it.
  const { style: pageStyle, onLayout: onPage, ...scroller } = room.page;
  const amountLine = (
    <Animated.View style={shakeStyle} accessibilityLiveRegion="polite">
      <AmountText
        text={amountText}
        color={over ? t.colors.danger : input.text ? t.colors.ink : t.colors.mute}
        style={{ ...t.type.amount, fontSize: size, lineHeight: size + 6 }}
      />
    </Animated.View>
  );
  const heldLine = (
    <Text style={[styles.balance, { color: over || (unregistered && balance === 0n) ? t.colors.danger : t.colors.sub }]}>
      {balance === null
        ? tl('もっている額を確かめています')
        : unregistered && balance === 0n
          ? tl('残高がありません')
          : over
            ? unregistered
              ? tl('残高が足りません')
              : tl('足りません（のこり {amount}）', { amount: formatAmount(max ?? 0n, token.decimals, 6) })
            : tl('もっている額 {amount}', { amount: formatAmount(balance, token.decimals, 6) })}
    </Text>
  );

  return (
    // The network this goes out on, always (audit L29), beside the steps: it takes hardly any height from the amount.
    <Screen title={tl('いくら送りますか？')} back onClose={close} step={[2, 3, visited]} tag={network.name} backdrop={<TokenBackdrop tokens={tokens} index={index} progress={halo} />}>
      <View testID="amount-room" style={pageStyle} onLayout={onPage}>
        {pinned ? <View style={styles.pinned}>{amountLine}</View> : null}
        <ScrollView testID="amount-page" {...scroller} style={styles.scroller}>
          <GestureDetector gesture={swipe}>
            <View style={styles.top}>
              <View onLayout={room.part('top')} style={styles.group}>
                {pinned ? null : amountLine}
                <View style={styles.switcher}>
                  <Pressable accessibilityRole="button" accessibilityLabel={tl('前の通貨')} onPress={() => go(index - 1)} style={[styles.arrow, index === 0 && styles.hidden]}>
                    <Icon name="back" size={22} color={t.colors.sub} />
                  </Pressable>
                  <View style={[styles.pill, { backgroundColor: dark ? alpha(a.main, 0.26) : a.main }]}>
                    <Text style={[t.type.num, styles.pillText, { color: dark ? a.light : a.on }]}>{sendSymbol(token, draft)}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={tl('次の通貨')}
                    onPress={() => go(index + 1)}
                    style={[styles.arrow, index === tokens.length - 1 && styles.hidden]}
                  >
                    <Icon name="chevronRight" size={22} color={t.colors.sub} />
                  </Pressable>
                </View>
                {room.scrolls ? null : heldLine}
                {/* A request opened this in another currency than the send was begun with (audit A2-L10, D127). */}
                {switchedFrom ? (
                  <Text testID="currency-switched" style={[styles.switched, { color: t.colors.warn }]}>
                    {tl('通貨が {from} から {to} に変わりました', { from: switchedFrom, to: sendSymbol(token, draft) })}
                  </Text>
                ) : null}
                {/* Which contract it is: its symbol is only what it calls itself (audit M15). */}
                {unregistered && token.address ? (
                  <Text style={[styles.balance, { color: t.colors.sub }]}>
                    {tl('{start} ・・ {end} のトークン', { start: token.address.slice(0, 6), end: token.address.slice(-4) })}
                  </Text>
                ) : null}
              </View>
            </View>
          </GestureDetector>

          <View onLayout={room.part('slider')} style={styles.sliderRow}>
            <View style={{ flex: 1 }}>
              <Slider
                value={fraction}
                ramp={a.ramp}
                accessibilityLabel={tl('もっている額に対する割合で金額を決める')}
                onChange={(f) => {
                  if (max === null) return;
                  setAll(f >= 1 ? max : null);
                  input.setRaw(amountAt(f, max, step));
                }}
              />
            </View>
            <Text style={[t.type.num, styles.pct, { color: percent > 0 ? pctColor : t.colors.sub }]}>{percent}%</Text>
          </View>
          {/* A swipe to the left over the keys goes on, like つぎへ. Not over the whole screen: across the amount it changes the currency, and the slider is dragged sideways. */}
          <SwipeNext onNext={ready ? next : undefined}>
            <View>
              <NumberPad onDigit={input.onDigit} onDelete={input.onDelete} extraKey="decimal" tint={a.main} height={room.pad} />
            </View>
          </SwipeNext>
        </ScrollView>
      </View>
      <View style={styles.end}>
        {/* A page that scrolls: 「足りません」 stands here, always in view (audit A4, C268). */}
        {room.scrolls ? heldLine : null}
        <Button label={tl('つぎへ')} trailingIcon="arrowRight" flow={tokenFlow(c)} coin={token} disabled={!ready} onPress={next} />
      </View>

      <BottomSheet visible={!!stop} onClose={() => setStop(null)} accessibilityLabel={tl('送れません')}>
        {stop?.kind === 'fee' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('手数料の {symbol} が足りません', { symbol: native.symbol })}</Text>
            <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
              {tl('送るときは、どの通貨でも手数料を {symbol} で払います。{symbol} を少し受け取ってから、もう一度送ってください。', { symbol: native.symbol })}
            </Text>
            <Button label={tl('{symbol} を受け取る', { symbol: native.symbol })} variant="secondary" fill={t.colors.bg} onPress={() => (setStop(null), router.push({ pathname: '/receive', params: { token: native.id } }))} />
            <Button label={tl('とじる')} onPress={() => setStop(null)} />
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

/** The size of the amount where it stays over the keys that scroll (and of a long one). */
const PINNED = 42;

/** What is kept back of the network's own currency, in percent of the most the send would pay now (audit A4, C296). */
const RESERVE_PERCENT = 120n;

/** How long the recipient's gas is waited for before 21,000 is taken (a quote of the confirm screen waits as long). */
const SEND_GAS_WAIT_MS = 4_000;

/**
 * The gas a plain send to `to` is quoted with (feeQuote.plainSendGas, audit A2-L5, D131), and what it pays beside its
 * gas (sendFunds.l1FeeMax, audit A4 C296), read once per recipient; null until it is known. 21,000 when no answer comes
 * within SEND_GAS_WAIT_MS.
 */
function useSendGas(networkId: NetworkId, from: Address | undefined, to: Address | null): { gas: bigint; l1: bigint } | null {
  const [got, setGot] = useState<{ key: string; value: { gas: bigint; l1: bigint } } | null>(null);
  const key = `${networkId}:${from}:${to}`;
  useEffect(() => {
    if (!from || !to) return;
    let live = true;
    // 21,000 after the wait, unless the estimate came; an estimate that comes later still counts.
    const id = setTimeout(() => live && setGot((g) => (g?.key === key ? g : { key, value: { gas: NATIVE_SEND_GAS, l1: 0n } })), SEND_GAS_WAIT_MS);
    Promise.all([plainSendGas(networkId, from, to), l1FeeMax(networkId)]).then(
      ([gas, l1]) => {
        clearTimeout(id);
        if (live) setGot({ key, value: { gas, l1 } });
      },
      () => {},
    );
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [key, networkId, from, to]);
  return got?.key === key ? got.value : null;
}

/** The gas a send of a token to `to` is quoted with (feeQuote.tokenSendGas), read once per token and recipient. */
function useTokenGas(networkId: NetworkId, from: Address | undefined, token: Token, to: Address | null): bigint | null {
  const [got, setGot] = useState<{ key: string; value: bigint | null } | null>(null);
  const key = `${networkId}:${from}:${token.id}:${to}`;
  useEffect(() => {
    if (!from || !to || !token.address) return;
    let live = true;
    void tokenSendGas(networkId, from, token, to).then((value) => live && setGot({ key, value }));
    return () => {
      live = false;
    };
    // `key` stands for all four.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return got?.key === key ? got.value : null;
}

/** The balance of one token that useBalances does not read (one not shown on Home), read once for this screen. */
function useOneBalance(networkId: NetworkId, owner: Address | undefined, token: Token | null): bigint | null {
  const [got, setGot] = useState<{ key: string; value: bigint } | null>(null);
  const key = `${networkId}:${owner}:${token?.id}`;
  useEffect(() => {
    if (!owner || !token) return;
    let live = true;
    fetchBalances(getClient(networkId), owner, [token]).then(
      (b) => {
        const value = b[token.id];
        if (live && value !== undefined) setGot({ key, value });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [key, networkId, owner, token]);
  return got?.key === key ? got.value : null;
}

const styles = StyleSheet.create({
  // The amount sits just above its slider: one group, with the open sky above it.
  top: { flexGrow: 1, justifyContent: 'flex-end' },
  group: { alignItems: 'center', gap: 8, paddingBottom: 6 },
  pinned: { paddingHorizontal: space.screen, paddingBottom: 8 },
  scroller: { flex: 1 },
  end: { gap: 8 },
  switcher: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  pill: { height: 40, paddingHorizontal: 18, borderRadius: 20, justifyContent: 'center' },
  pillText: { fontSize: 18 },
  balance: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  switched: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pct: { width: 52, textAlign: 'right', fontSize: 17 },
  sheetLine: { fontSize: 20, fontWeight: '800' },
  sheetSub: { fontSize: 16, fontWeight: '700', lineHeight: 25 },
});
