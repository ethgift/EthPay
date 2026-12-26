import { usePreventRemove, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Hex } from 'viem';

import { DoneRing } from '@/components/motion/DoneRing';
import { haptic } from '@/components/motion/haptics';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { useMotion } from '@/components/motion/useMotion';
import { Button, Icon, Pill, Screen, Spoken } from '@/components/ui';
import { KeepClear } from '@/components/ui/Sensitive';
import { AccountAvatar } from '@/components/wallet/AccountAvatar';
import { FeeRow } from '@/components/wallet/FeeRow';
import { FeeSheet } from '@/components/wallet/FeePanel';
import { LookalikeText } from '@/components/wallet/RecipientNote';
import { TokenBackdrop } from '@/components/wallet/TokenBackdrop';
import { activeAccount } from '@/core/accounts/accounts';
import { priced, quoteOld, stillEnough, TokenGasTooHigh, type QuotedAt } from '@/core/chain/feeGuard';
import type { FeeQuote } from '@/core/chain/fees';
import { explorerTxUrl } from '@/core/chain/networks';
import { refusalOf, refused } from '@/core/chain/sendErrors';
import { findContact } from '@/core/contacts/contacts';
import { groupedLines, isKnown, recipientKind } from '@/core/contacts/lookalike';
import { monotonicNow } from '@/core/guard/clock';
import { useProtectedSurface } from '@/core/guard/protect';
import { addSend, keptName, setStatus, type SendRecord } from '@/core/history/history';
import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { formatAmount } from '@/core/tokens/amount';
import { isAdded, nativeToken } from '@/core/tokens/registry';
import { buildTransfer } from '@/core/tokens/transfer';
import { t as tl } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { CoinWatermark } from '@/components/ui/CoinWatermark';
import { alpha, edgeOn, fonts, space, tokenAccent, tokenColor, tokenFace, tokenFlow, type TokenFace, useTheme } from '@/theme';
import { useAuthorize } from '@/wallet/AuthProvider';
import { mustAuthorize, type ConfirmProof } from '@/wallet/humanCheck';
import { RpcBadge } from '@/components/wallet/RpcBadge';
import { useStrictGuard } from '@/wallet/a11yGuard';
import { authPrompts } from '@/wallet/authPrompts';
import { waitAndSettle } from '@/wallet/outcome';
import { setRpcUrl } from '@/wallet/rpcKeys';
import { useRpcDisagreed } from '@/wallet/rpcTrust';
import { STRICT_LINE } from '@/components/wallet/A11yNotice';
import { getHistoryStore, useNetwork } from '@/wallet/chainState';
import { ELSEWHERE, useWaitsElsewhere } from '@/wallet/elsewhere';
import { guardedQuote, RecipientGasTooHigh } from '@/wallet/feeQuote';
import { feeRatioFor, setFeeRatio } from '@/wallet/feeRatio';
import { useFlowSteps } from '@/wallet/flowSteps';
import { useKnownAddresses } from '@/wallet/knownRecipients';
import { getContactsStore } from '@/wallet/protectedStores';
import { useOwnSends } from '@/wallet/reserved';
import { sendFunds } from '@/wallet/sendFunds';
import { sendSymbol, unregisteredOf, useSendDraft } from '@/wallet/sendDraft';
import { needsAuthNow, sentAt } from '@/wallet/spending';
import { sendNow, useActivity, type Sent } from '@/wallet/txActivity';
import { twinText } from '@/wallet/twinText';
import { useCloseSend } from '@/wallet/useCloseSend';
import { useFeeAgain } from '@/wallet/useFeeAgain';
import { useTwin } from '@/wallet/useTwin';
import { findAnyToken } from '@/wallet/tokenState';
import { useWallet } from '@/wallet/WalletProvider';

/** failed: not sent (an error before it went out). reverted / unsure: sent, and what became of it (audit H3). */
type Phase = 'idle' | 'sending' | 'done' | 'failed' | 'reverted' | 'unsure' | 'slow';

/** A fee and when it was worked out (at 1×; the row shows it at the owner's ratio). */
type Quote = { fee: FeeQuote; at: QuotedAt };

/** How long after a finger came down on the swipe it is taken to be still there, when the phone does not say it was lifted. */
const SWIPE_MS = 10_000;

/**
 * 2-4 送金の確認: recipient on top, an arrow, the sender's card in the
 * currency's colour below (sending goes from here, up, to there), the fee,
 * and swipe to send. The key leaves the vault only after Face ID / the PIN,
 * for this one signature. Then the currency's colour washes over the whole
 * screen: sending → sent, or back to a plain screen if it failed.
 */
export default function ConfirmScreen() {
  const t = useTheme();
  // Other apps' windows kept off the swipe that sends (audit L34).
  useProtectedSurface('confirm');
  const strict = useStrictGuard();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const [network] = useNetwork();
  const draft = useSendDraft();
  const close = useCloseSend();
  const visited = useFlowSteps('send', 3);
  const contacts = useJsonStore(getContactsStore());
  const known = useKnownAddresses();
  const activity = useActivity();
  // Sent a moment ago and not signed yet (audit A4-L71): out as well, for the line below.
  const awaiting = useOwnSends();
  const twinTo = useTwin(useJsonStore(getHistoryStore()));
  const router = useRouter();
  const account = activeAccount(wallet.accounts);
  // A currency a payment request asked for that is not on the owner's list is only in the draft (audit M15).
  const token = draft.tokenId ? (draft.asked?.token.id === draft.tokenId ? draft.asked.token : findAnyToken(draft.tokenId)) : undefined;
  // The fee on the row and when it was worked out (audit A4-J195), as one value: what a confirmed swipe holds is judged
  // by its own age, also when the row was worked out anew meanwhile, behind a screen reader's PIN (audit A4-J211).
  const [quote, setQuote] = useState<Quote | null>(null);
  const fee = quote?.fee ?? null;
  const [feeError, setFeeError] = useState(false);
  // How often the fee was asked for anew: a tap on 「見積もれませんでした」, another endpoint (audit A4-I121), or the one
  // on the row a minute old (audit A4-J195).
  const [asks, setAsks] = useState(0);
  // At the swipe the fee shown was no longer enough: the new one is on the row, nothing was signed, and it is said.
  const [feeMoved, setFeeMoved] = useState(false);
  // The recipient would use more gas to take this send than the ceiling (audit A3-L6, D168), or the token more to be
  // sent (audit A4-M10): it cannot be sent.
  const [gasTooHigh, setGasTooHigh] = useState<'recipient' | 'token' | null>(null);
  // What there is to pay with, read with the fee (audit A4, C296); null while it is not known.
  const [funds, setFunds] = useState<Awaited<ReturnType<typeof sendFunds>>>(null);
  // The ratio to the current gas price (the fee sheet; the network's default from last time, audit M12).
  const [ratio, setRatio] = useState(() => feeRatioFor(network.id));
  const [feeSheet, setFeeSheet] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const disagreed = useRpcDisagreed(network.id);
  const [hash, setHash] = useState<Hex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  // Held at once, before any draw, from the swipe on: one confirmation sends once (audit A4-L50).
  const started = useRef(false);

  // A token of another network than the one the wallet is on is never sent on this one (audit L29).
  const ready = account && token && token.network === network.id && draft.to && draft.amount;
  const tx = ready ? buildTransfer(token, account.address, draft.to!, draft.amount!) : null;
  const txKey = tx ? `${tx.to}:${tx.value}:${tx.data ?? ''}` : '';
  // The send this screen is for now; none once it is closed. For what comes back after a wait.
  const sendingNow = useRef('');
  useEffect(() => {
    sendingNow.current = txKey;
    return () => {
      sendingNow.current = '';
    };
  }, [txKey]);
  // A finger on the swipe (audit A4-J195): the fee does not change under it. The gesture takes the touch over, and then
  // nobody here is told that it was lifted: for a moment after it came down.
  const touched = useRef<number | null>(null);
  const swiping = () => started.current || (touched.current !== null && monotonicNow().ms - touched.current < SWIPE_MS);

  // One sent from another phone or wallet with the same words that is not in a block yet goes first (audit C295).
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  // Too low for the whole result at this text size: without its mark, or with a small ring, the words come into view (J35).
  const low = height < 600 * fontScale;
  // The room <Screen> leaves above its footer: the result may scroll through it.
  const under = 16 + insets.bottom;

  const elsewhere = useWaitsElsewhere({ network: network.id, from: account?.address, off: !ready || phase !== 'idle' });

  /** The amount and the most `q` can come to, against what there is; false while that is not known (audit A4, C296). */
  const tooMuch = (q: FeeQuote | null) => !!tx && !!funds && tx.value + (q ? priced(q, ratio).maxFee + funds.l1 : 0n) > funds.held;
  /**
   * A new quote has come. It goes on the row, but where the send could not pay it while the fee shown is still enough
   * (a send of all there is, the price a little up): that one stays, and is signed (audits A4-J194, A4-J195).
   */
  const quoted = (q: FeeQuote) => {
    setFeeError(false);
    setGasTooHigh(null);
    const stays = fee && tooMuch(q) && !tooMuch(fee) && stillEnough(priced(fee, ratio), q, ratio);
    setQuote({ fee: stays ? fee : q, at: monotonicNow() });
  };
  const notQuoted = (e: unknown) => {
    // A recipient that would use more gas to take it than a plain send may (audit A3-L6, D168), or a token that
    // needs more than a transfer may (audit A4-M10): no fee, so no swipe, and one line instead of the fee row.
    // Never "send anyway".
    const why = e instanceof RecipientGasTooHigh ? 'recipient' : e instanceof TokenGasTooHigh ? 'token' : null;
    // One that stands on the row stays there when nothing answered; not when the chain refuses the send by now.
    if (why || refused(e)) setQuote(null);
    if (why) setGasTooHigh(why);
    setFeeError(true);
  };
  // One that comes under a swipe, or behind the fee sheet, changes nothing there: it is asked for again later (A4-J195).
  const onQuote = useEffectEvent((q: FeeQuote) => {
    if (!fee || !(swiping() || feeSheet)) quoted(q);
  });
  const onNoQuote = useEffectEvent((e: unknown) => {
    if (!fee || !(swiping() || feeSheet)) notQuoted(e);
  });
  useEffect(() => {
    if (!tx) return;
    let live = true;
    // (Not known this time: what was read before stands.)
    void sendFunds(network.id, tx).then((f) => live && setFunds((was) => f ?? was));
    guardedQuote(network, tx).then(
      (q) => live && onQuote(q),
      (e) => live && onNoQuote(e),
    );
    return () => {
      live = false;
    };
    // Re-quote only when the transaction itself changes, or when asked to (requote, useFeeAgain).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txKey, network.id, asks]);
  const requote = () => {
    setQuote(null);
    setFeeError(false);
    setFeeMoved(false);
    setAsks((n) => n + 1);
  };
  // Left open, the row keeps up with the price: about once a minute, the one shown staying until the new one is there.
  useFeeAgain(
    phase === 'idle' && !!fee && !feeSheet,
    () => quote?.at,
    () => {
      if (swiping()) return false;
      setAsks((n) => n + 1);
      return true;
    },
  );

  // Come to with nothing to send (the draft was cleared, or the way here was not the app's own): home, never a form
  // (audit L9).
  const [cameEmpty] = useState(() => !ready);
  useEffect(() => {
    if (cameEmpty) close();
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameEmpty]);
  // Once a send was tried, this screen is left only for home, and what was sent is forgotten: the back button, a
  // gesture or the phone's own back never lead to the filled form again (audit L9).
  const [leaving, setLeaving] = useState(false);
  usePreventRemove(phase !== 'idle' && !leaving, () => setLeaving(true));
  // The next draw, with the guard off.
  useEffect(() => {
    if (leaving) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);

  // (Also while leaving: the draft is cleared on the way out.)
  if (!ready || !tx) return <View style={{ flex: 1, backgroundColor: t.colors.bg }} />;

  const to = draft.to!;
  const amount = draft.amount!;
  const c = tokenColor(token);
  const contact = findContact(contacts, to);
  // Not a contact, not an own account, never sent to from this app (audit M16; a send counts once it is in a block,
  // from these screens and more than a trifle: A2-L2, D126); or an address swap: an address that looks like one the
  // owner knows without being it, or one of a pair warned about since the app was opened. Either way the whole address
  // is shown to be compared.
  const firstTime = !isKnown(to, known);
  const who = recipientKind(to, known);
  const lookalike = who.kind === 'lookalike' ? who.like : undefined;
  const whole = firstTime || !!lookalike;
  // Paid the same recipient on this network a moment ago, or about to, or a 「手数料はお店」 payment to any shop (audit
  // A4-L72; recentTwin says what counts): said in yellow, the swipe says so, and Face ID or the PIN is asked whatever the amount (audit M10, D85).
  const twin = twinTo(to, network.id);
  // Paid a moment ago, as the yellow notice says: then not called a first-time recipient beside it, only to be compared
  // (audit A4-I186; a site's request words it so too, J06). A small send still makes nobody known (A4-L48).
  const paidJustNow = [twin, twin?.next].some((x) => x && !x.other && !x.refused);
  // Already out from this account on this network and not in a block yet: this one goes after them (one number line,
  // docs/security/fixes/clock-send.md §4), and is said to.
  const mine = (x: { network: string; from: string }) => x.network === network.id && x.from.toLowerCase() === account.address.toLowerCase();
  const ahead = activity.filter((x) => x.state === 'sent' && mine(x)).length + awaiting.filter((o) => mine(o.row)).length;
  const fees = nativeToken(network.id);
  // The amount and the most the fee can be come to more than there is: said here, before the swipe (audit A4, C296).
  const short = tooMuch(fee);
  const amountText = formatAmount(amount, token.decimals, 8);
  const face = tokenFace(c);
  const a = tokenAccent(c, t.scheme);

  const symbol = sendSymbol(token, draft);
  // A token the owner has not registered has no 送金認証の設定: Face ID or the PIN every time (audit M15). One whose
  // row was changed outside the app counts as such (audit A4-L30).
  const unregistered = unregisteredOf(draft)?.id === token.id || !!token.unsure;
  // A token neither listed nor registered has its decimals from its contract, read through RPCs: the amount is said in
  // its smallest unit too, with the contract, here and in what is confirmed (audit A2-L33, D128). Decimals made up by a
  // lying RPC cannot then make 5,000 USDC look like nothing.
  const units =
    unregistered && token.address && isAdded(token)
      ? tl('{amount}（{start} ・・ {end} のトークンの最小単位）', { amount: amount.toString(), start: token.address.slice(0, 6), end: token.address.slice(-4) })
      : null;
  const question = units
    ? tl('{amount} {symbol} を送金します。量は {units}です。', { amount: amountText, symbol, units })
    : tl('{amount} {symbol} を送金します。', { amount: amountText, symbol });
  /**
   * Whether the fee on the row may be signed as it is shown (audit A4-J195). One older than a minute (the app was away,
   * no endpoint answered, or the PIN was left open) is looked at again: still enough, it is signed (audit A4-J194); not
   * enough, the new one goes on the row, with the slider back, and the owner decides again. Given back: the same fee,
   * as good as from now; null when it may not be signed.
   */
  const feeHolds = async (shown: Quote): Promise<Quote | null> => {
    if (!quoteOld(shown.at)) return shown;
    let now: FeeQuote;
    try {
      now = await guardedQuote(network, tx);
    } catch (e) {
      if (sendingNow.current !== txKey) return null;
      setQuote(null);
      notQuoted(e);
      return null;
    }
    // Closed meanwhile: nothing is asked or sent any more.
    if (sendingNow.current !== txKey) return null;
    const holds = stillEnough(priced(shown.fee, ratio), now, ratio);
    const next = { fee: holds ? shown.fee : now, at: monotonicNow() };
    // (Where it holds too: what is signed is what the row shows.)
    setQuote(next);
    if (holds) return next;
    haptic.error();
    setFeeMoved(true);
    return null;
  };
  const send = async (proof: ConfirmProof) => {
    if (started.current || !quote || gasTooHigh || short) return;
    started.current = true;
    setFeeMoved(false);
    // 送金認証の設定, asked at the moment of the swipe: past it (at 0, every time) Face ID or the PIN. After a
    // send to the same recipient a moment ago, every time (audit M10); for a token that is not registered (M15); and
    // to an address that looks like a known one (M16).
    let ok = false;
    let held: Quote | null = null;
    try {
      held = await feeHolds(quote);
      if (held) {
        const policy = needsAuthNow({ tokenId: token.id, to, amount }) || !!twin || unregistered || !!lookalike;
        ok = !mustAuthorize(policy, proof) || (await authorize(question, undefined, { high: policy }));
        // The question can stand open for minutes too.
        if (ok) held = await feeHolds(held);
        ok = ok && !!held;
      }
    } finally {
      // Not confirmed, or it could not be asked: nothing was sent, and the owner may swipe again.
      if (!ok) {
        started.current = false;
        setResetKey((k) => k + 1);
      }
    }
    if (!ok || !held) return;
    setPhase('sending');
    let out: Sent;
    const row = (hash: Hex): SendRecord => ({ hash, network: network.id, tokenId: token.id, from: account.address, to, amount: amount.toString(), ...sentAt(), status: 'pending', ...keptName(token, unregistered) });
    try {
      // The number from the account's one line, signed, written down (the history, and the list where it can be made
      // faster or cancelled), and only then sent (docs/security/fixes/clock-send.md §4, audit M10).
      out = await sendNow({
        signer: wallet,
        accountId: account.id,
        from: account.address,
        networkId: network.id,
        tx,
        // At the ratio the row shows: what was shown is what is signed.
        fee: priced(held.fee, ratio),
        fn: token.address ? 'transfer' : '送金', // i18n: skip
        site: null,
        kind: 'send',
        record: (hash) => getHistoryStore().update((l) => addSend(l, row(hash))),
        awaiting: row('0x'),
      });
    } catch (e) {
      // Nothing was signed or nothing written: nothing went out.
      haptic.error();
      setError(notSentReason(e));
      setPhase('failed');
      return;
    }
    const sent = out.hash;
    setHash(sent);
    if (out.outcome === 'refused') {
      // Every RPC turned it away for what it is: it is in no pool.
      haptic.error();
      setError(refusedReason(out.errors));
      setPhase('failed');
      return;
    }
    // No RPC said it has it: it may be out (audit M10). Said at once, and never "send again"; a receipt may still come.
    if (out.outcome === 'unknown') {
      haptic.error();
      setPhase('unsure');
    }
    // "Turned back" from one endpoint is asked again of the public ones before it is said (audit H3).
    const outcome = await waitAndSettle(network, sent);
    if (outcome !== 'pending') {
      try {
        getHistoryStore().update((l) => setStatus(l, sent, outcome));
      } catch {
        // Not written (the phone is full): what came of the send is said all the same (audit A4 C302).
      }
    }
    if (out.outcome === 'unknown' && (outcome === 'pending' || outcome === 'unsure')) return;
    if (outcome === 'failed' || outcome === 'unsure') haptic.error();
    setPhase(outcome === 'confirmed' ? 'done' : outcome === 'failed' ? 'reverted' : outcome === 'unsure' ? 'unsure' : 'slow');
  };

  const standardRpc = async () => {
    if (!(await authorize(authPrompts.rpcRemove(network.name), 'rpc.remove'))) return;
    await setRpcUrl(network.id, null);
    // The fee was the other endpoint's word.
    requote();
  };

  // 「ホームへ」 after a send leaves the same way as the ×.
  const home = () => setLeaving(true);
  const url = hash ? explorerTxUrl(network, hash) : null;

  if (phase === 'failed' || phase === 'reverted' || phase === 'unsure') {
    // Unsure: a yellow hourglass, and never a word that invites sending again (audit H3).
    const unsure = phase === 'unsure';
    const title = phase === 'failed' ? tl('送れませんでした') : unsure ? tl('まだ確かめられません') : tl('失敗しました');
    const body =
      phase === 'failed'
        ? error
        : unsure
          ? tl('もう一度送らないでください。届いていることがあります。「くわしく見る」か、少したってからホームの送金の一覧で確かめてください。')
          : tl('お金は相手に届いていません。手数料だけかかりました。');
    return (
      <Screen
        footer={
          <>
            {url ? <Button label={tl('くわしく見る')} variant="secondary" icon="link" onPress={() => void Linking.openURL(url)} /> : null}
            <Button label={tl('ホームへ')} onPress={home} />
          </>
        }
      >
        {/* Scrolls where large text needs more than there is above the buttons (audit A4, J35). */}
        <ScrollView testID="send-result" style={[styles.resultPage, { marginBottom: -under }]} contentContainerStyle={[styles.result, { paddingBottom: under }]}>
          <Animated.View entering={FadeIn.duration(250)} style={styles.words}>
            {low ? null : (
              <View testID="result-mark" style={[styles.failIcon, { backgroundColor: unsure ? t.colors.accentSoft : t.colors.dangerSoft }]}>
                <Icon name={unsure ? 'hourglass' : 'close'} size={48} color={unsure ? t.colors.accent : t.colors.danger} />
              </View>
            )}
            {/* Heard as one, 「もう一度送らないでください」 too. Turned back in its block: TxNoticeHost says so (audit A4, C272). */}
            <Spoken text={[title, body].filter(Boolean).join('\n')} quiet={phase === 'reverted'} style={styles.words}>
              <Text maxFontSizeMultiplier={1.35} style={[styles.resultTitle, { color: t.colors.ink }]}>
                {title}
              </Text>
              {body ? <Text style={[styles.resultSub, { color: t.colors.sub }]}>{body}</Text> : null}
            </Spoken>
          </Animated.View>
        </ScrollView>
      </Screen>
    );
  }

  if (phase !== 'idle') {
    const sending = phase === 'sending';
    const title = sending ? tl('送っています') : phase === 'done' ? tl('送りました') : tl('送信しました');
    const slow = phase === 'slow' ? tl('完了まで少し時間がかかっています。ホームの送金の一覧で確かめられます。') : null;
    return (
      <Wash face={face} token={token}>
        <ScrollView testID="send-result" style={styles.resultPage} contentContainerStyle={styles.result}>
          <DoneRing
            state={phase === 'done' ? 'done' : 'loading'}
            size={low ? 64 : 132}
            color={face.on}
            onColor={face.main}
            trackColor={alpha(face.patch.color, 0.22)}
            accessibilityLabel={sending ? tl('送金中') : tl('送りました')}
          />
          {/* The end of a send is said by TxNoticeHost, not here too; the iPhone is told results only (audit A4, C272). */}
          <Spoken text={slow ? `${title}\n${slow}` : title} quiet={phase === 'done' || (sending && Platform.OS === 'ios')}>
            <Text style={[styles.resultTitle, { color: face.on }]}>{title}</Text>
          </Spoken>
          <Text style={[t.type.amount, { fontSize: 46, lineHeight: 52, color: face.on }]} numberOfLines={1} adjustsFontSizeToFit>
            {amountText} <Text style={{ fontSize: 22 }}>{symbol}</Text>
          </Text>
          {/* Seen here, read aloud with the title above: not a second time (audit A4, J36). */}
          {slow ? (
            <Text aria-hidden style={[styles.resultSub, { color: face.on }]}>
              {slow}
            </Text>
          ) : null}
          {phase === 'done' && disagreed ? (
            // The owner's endpoint said turned back; the public ones said it went through (audit H3).
            <View style={[styles.disagree, { backgroundColor: t.colors.dangerSoft }]}>
              <Text style={[styles.disagreeText, { color: t.colors.danger }]}>{tl('自分の接続先の答えが、ほかと合いませんでした。接続先を標準にもどすことをおすすめします。')}</Text>
              <Button label={tl('標準にもどす')} variant="secondary" onPress={() => void standardRpc()} />
            </View>
          ) : null}
        </ScrollView>
        {!sending ? (
          <Animated.View entering={FadeInDown.delay(350).duration(380)} style={styles.washFooter}>
            {url ? <Button label={tl('くわしく見る')} variant="ghost" ink={face.on} icon="link" onPress={() => void Linking.openURL(url)} /> : null}
            <Button label={tl('ホームへ')} fill={face.on} ink={face.onOn} onPress={home} />
          </Animated.View>
        ) : null}
      </Wash>
    );
  }

  return (
    <Screen title={tl('これで送りますか？')} back onClose={close} step={[3, 3, visited]} scroll backdrop={<TokenBackdrop tokens={[token]} />}>
      {/* The network this goes out on, always (audit L29). */}
      <View style={styles.network}>
        <Pill label={network.name} size="sm" />
      </View>
      {/* The recipient and the amount: other apps' picture-in-picture windows are asked to keep clear of them (Android
          13+; D142, audit A2-L59), as of the warnings below and the swipe. */}
      <KeepClear>
        <View style={[styles.toCard, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <View style={[styles.badge, { backgroundColor: t.colors.raise }]}>
            <Text style={[styles.badgeText, { color: t.colors.ink }]}>{tl('送り先')}</Text>
          </View>
          <View style={styles.toRow}>
            {contact ? (
              <AccountAvatar icon={contact.icon} color={contact.color} size={56} />
            ) : (
              <View style={[styles.blank, { backgroundColor: t.colors.raise }]}>
                <Icon name="user" size={28} color={t.colors.sub} />
              </View>
            )}
            <View style={{ flex: 1, gap: 2 }}>
              {contact ? <Text style={[styles.toName, { color: t.colors.ink }]}>{contact.name}</Text> : null}
              {whole ? (
                // The whole address, by fours, on two lines: a swapped address shares its head and tail (audit M16).
                <View accessible accessibilityLabel={to}>
                  {groupedLines(to).map((line) => (
                    // Each line stays one line, made smaller where the screen is narrow: a line that wraps breaks the fours.
                    <Text key={line} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[t.type.num, styles.toWhole, { color: t.colors.ink }]}>
                      {line}
                    </Text>
                  ))}
                </View>
              ) : (
                <Text style={[t.type.num, styles.toShort, { color: t.colors.ink }]}>
                  {to.slice(0, 6)}
                  <Text style={{ color: t.colors.mute }}>{ADDRESS_GAP}</Text>
                  {to.slice(-4)}
                </Text>
              )}
            </View>
          </View>
          {whole ? null : (
            <Text style={[t.type.num, styles.full, { color: t.colors.sub }]} selectable>
              {to}
            </Text>
          )}
        </View>

        <View style={[styles.arrow, { backgroundColor: a.main, borderColor: t.colors.bg }]} aria-hidden>
          <Icon name="arrowUp" size={26} color={a.on} strokeWidth={2.8} />
        </View>

        <View style={[styles.hero, { backgroundImage: face.gradient, boxShadow: t.scheme === 'dark' ? t.shadows.none : face.glow }]}>
          <View style={styles.heroClip}>
            <View style={styles.heroCoin}>
              <CoinWatermark token={token} size={214} color={face.sign.color} opacity={face.sign.card} />
            </View>
          </View>
          {edgeOn(t.scheme, face.edge) ? <View pointerEvents="none" style={[styles.heroEdge, { borderColor: face.edge }]} /> : null}
          <Text style={[styles.heroSymbol, { color: face.on }]}>{symbol}</Text>
          <Text style={[t.type.amount, { color: face.on }]} numberOfLines={1} adjustsFontSizeToFit>
            {amountText}
          </Text>
          <View style={styles.meRow}>
            <View style={[styles.meChip, { backgroundColor: alpha(face.patch.color, face.patch.opacity + 0.02) }]}>
              <Text style={[styles.meChipText, { color: face.on }]}>{tl('あなた')}</Text>
            </View>
            {/* Large text takes a second line: the address's end is not cut (audit A4, J34). */}
            <Text style={[styles.meText, { color: face.on }]}>
              {tl('{name}　{start} ・・ {end}', { name: account.name, start: account.address.slice(0, 6), end: account.address.slice(-4) })}
            </Text>
          </View>
        </View>
      </KeepClear>

      {units ? (
        <Text testID="smallest-units" style={[t.type.num, styles.units, { color: t.colors.ink }]} selectable>
          {units}
        </Text>
      ) : null}
      {/* The fee at the chosen ratio; a tap opens the fee sheet (audit M12). */}
      {gasTooHigh ? (
        <Text testID={`${gasTooHigh}-gas-line`} accessibilityRole="alert" style={[styles.gasLine, { color: t.colors.danger }]}>
          {gasTooHigh === 'token' ? tl('このトークンは送る時に多くの手数料を使うため、送れません。') : tl('この相手は受け取る時に多くの手数料を使うため、送れません。')}
        </Text>
      ) : (
        <FeeRow
          network={network}
          quote={fee}
          ratio={ratio}
          symbol={fees.symbol}
          error={feeError}
          onRetry={requote}
          onPress={() => {
            // Not once it was swiped: the ratio stays the one that is signed.
            if (!started.current) setFeeSheet(true);
          }}
        />
      )}
      {feeMoved && fee ? (
        <Text testID="fee-moved-line" accessibilityRole="alert" style={[styles.gasLine, { color: t.colors.danger }]}>
          {tl('手数料の相場が変わりました。')}
        </Text>
      ) : null}
      {short ? (
        <Text testID="short-line" accessibilityRole="alert" style={[styles.gasLine, { color: t.colors.danger }]}>
          {token.address ? tl('手数料の {symbol} が足りません', { symbol: fees.symbol }) : tl('手数料をふくめると、残高が足りません。')}
        </Text>
      ) : null}
      {/* The owner's own endpoint answers for this send: said, by host (audit H3, auth-gates-rpc.md §4). */}
      <RpcBadge networkId={network.id} onStandard={() => void standardRpc()} />

      {lookalike ? (
        <KeepClear testID="lookalike-warning" style={[styles.info, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <LookalikeText like={lookalike} address={to} style={[styles.infoText, { color: t.colors.danger }]} />
        </KeepClear>
      ) : null}
      {/* (Beside the red line it would say once more to compare the whole address: the owner's rule D3 of 2026-12-23.) */}
      {firstTime && !lookalike ? (
        <KeepClear style={[styles.info, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.infoText, { color: t.colors.accent }]}>{paidJustNow ? tl('アドレス全体を、相手が見せているものと一文字ずつ比べてください。') : tl('はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。')}</Text>
        </KeepClear>
      ) : null}
      {twin ? (
        <KeepClear testID="twin-warning" style={[styles.info, { backgroundColor: t.colors.warnSoft }]}>
          <Icon name="warning" size={22} color={t.colors.warn} />
          <Text style={[styles.infoText, { color: t.colors.warn }]}>{twinText(twin)}</Text>
        </KeepClear>
      ) : null}

      {elsewhere ? (
        <KeepClear testID="elsewhere-warning" style={[styles.info, { backgroundColor: t.colors.warnSoft }]}>
          <Icon name="warning" size={22} color={t.colors.warn} />
          <Text style={[styles.infoText, { color: t.colors.warn }]}>{tl(ELSEWHERE)}</Text>
        </KeepClear>
      ) : null}
      {ahead ? (
        <View testID="ahead-line" style={styles.ahead}>
          <Text style={[styles.aheadText, { color: t.colors.sub }]}>{tl('前の取引が終わってから届きます（進行中 {n} 件）', { n: ahead })}</Text>
          <Pressable accessibilityRole="link" hitSlop={10} onPress={() => router.push('/history')}>
            <Text style={[styles.aheadLink, { color: t.colors.accent }]}>{tl('見る')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={{ gap: 12, marginTop: 4 }}>
        <View
          onTouchStart={() => {
            touched.current = monotonicNow().ms;
          }}
          onTouchEnd={() => {
            touched.current = null;
          }}
        >
          <SwipeToConfirm label={twin ? tl('それでも送る') : tl('スワイプで送る')} flow={tokenFlow(c)} coin={token} assistPrompt={question} onConfirm={(proof) => void send(proof)} disabled={!fee || !!gasTooHigh || short} resetKey={resetKey} />
        </View>
        <Text style={[styles.cannot, { color: t.colors.sub }]}>{tl('送ったあとは取り消せません')}</Text>
        {strict ? <Text style={[styles.cannot, { color: t.colors.sub }]}>{tl(STRICT_LINE)}</Text> : null}
      </View>
      {fee ? (
        <FeeSheet
          visible={feeSheet}
          onClose={() => setFeeSheet(false)}
          network={network}
          quote={fee}
          ratio={ratio}
          onDone={(r) => {
            setRatio(r);
            setFeeMoved(false);
            setFeeRatio(network.id, r);
          }}
        />
      ) : null}
    </Screen>
  );
}

/**
 * The currency's colour spreading over the whole screen from where the
 * swipe ended (bottom centre), then the result on top of it.
 */
function Wash({
  face,
  token,
  children,
}: {
  /** The face of the currency's cards: the screen is filled with it. */
  face: TokenFace;
  token: { symbol: string; mark: string };
  children: React.ReactNode;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { reduced } = useMotion();
  const grow = useSharedValue(reduced ? 1 : 0);
  const show = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) return;
    grow.set(withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) }));
    show.set(withTiming(1, { duration: 300 }));
  }, [grow, reduced, show]);

  // A circle centred near the bottom, big enough to cover the far corners.
  const d = 2 * Math.hypot(width / 2, height) + 40;
  const circle = useAnimatedStyle(() => ({ transform: [{ scale: 0.02 + 0.98 * grow.value }] }));
  const content = useAnimatedStyle(() => ({ opacity: show.value, transform: [{ translateY: 16 * (1 - show.value) }] }));

  return (
    <View style={[styles.washRoot, { backgroundColor: t.colors.bg }]}>
      <StatusBar style={face.bar} animated />
      <Animated.View
        style={[
          { position: 'absolute', width: d, height: d, borderRadius: d / 2, left: width / 2 - d / 2, top: height - 110 - d / 2, overflow: 'hidden' },
          circle,
        ]}
      >
        {/* The gradient is laid out in screen coordinates inside the growing circle. */}
        <View style={{ position: 'absolute', left: d / 2 - width / 2, top: d / 2 - (height - 110), width, height, backgroundImage: face.gradient }}>
          {/* The currency's own sign, very large and faint, in its colour. */}
          <View style={{ position: 'absolute', right: -width * 0.3, top: height * 0.12 }}>
            <CoinWatermark token={token} size={width * 1.1} color={face.sign.color} opacity={face.sign.screen} />
          </View>
        </View>
      </Animated.View>
      <Animated.View style={[styles.washContent, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 32 }, content]}>
        {children}
      </Animated.View>
    </View>
  );
}

/**
 * Why nothing went out, when it stopped before anything was sent (no number could be had, the wallet locked, it could
 * not be signed or written down). The reason only: never "send again" (audit M10). Never includes key material.
 */
function notSentReason(e: unknown): string {
  if (isStorageFull(e)) return `${tl(STORAGE_FULL_SAVE_TEXT)}\n${tl('何も送られていません。')}`;
  const m = e instanceof Error ? e.message.toLowerCase() : '';
  if (m.includes('locked')) return tl('ウォレットがロックされました。何も送られていません。');
  if (m.includes('timed out') || m.includes('took too long') || m.includes('fetch') || m.includes('network') || m.includes('http request failed'))
    return tl('つながりませんでした。何も送られていません。');
  return tl('何も送られていません。');
}

/** Why every RPC turned it away (then it is in no pool): the reason only, never "send again" (audit M10). */
function refusedReason(errors: unknown[]): string {
  const why = refusalOf(errors);
  return why === 'funds' ? tl('手数料をふくめると、残高が足りません。') : why === 'fee' ? tl('手数料の相場が変わりました。') : tl('ネットワークが受け付けませんでした。');
}

/** The mark between an address's head and tail, drawn paler: not words. */
const ADDRESS_GAP = ' ・・ '; // i18n: skip

const styles = StyleSheet.create({
  network: { flexDirection: 'row', marginTop: -6 },
  ahead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 },
  aheadText: { flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 20 },
  aheadLink: { fontSize: 15, fontWeight: '800' },
  disagree: { borderRadius: 18, padding: 14, gap: 10, alignSelf: 'stretch' },
  disagreeText: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  toCard: { borderRadius: 30, paddingTop: 16, paddingHorizontal: 20, paddingBottom: 40, gap: 12 },
  badge: { alignSelf: 'flex-start', height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center' },
  badgeText: { fontSize: 13, fontWeight: '800' },
  toRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  blank: { width: 56, height: 56, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  toName: { fontSize: 26, fontWeight: '800' },
  toShort: { fontSize: 20 },
  toWhole: { fontSize: 20, lineHeight: 28, letterSpacing: 0.5 },
  full: { fontSize: 13, lineHeight: 20 },
  arrow: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    marginVertical: -32,
    zIndex: 2,
    borderRadius: 32,
    borderWidth: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Higher where larger text needs it: the currency's sign is never above the card (audit A4, C324).
  hero: { minHeight: 196, borderRadius: 36, padding: 24, justifyContent: 'flex-end', gap: 6 },
  heroClip: { position: 'absolute', inset: 0, borderRadius: 36, overflow: 'hidden' },
  heroEdge: { position: 'absolute', inset: 0, borderRadius: 36, borderWidth: 1 },
  heroCoin: { position: 'absolute', right: -46, top: 20 },
  heroSymbol: { fontSize: 18, fontFamily: fonts.numeric, letterSpacing: 0.3 },
  meRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  meChip: { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: 'center' },
  meChipText: { fontSize: 12, fontWeight: '800' },
  meText: { fontSize: 14, fontWeight: '800', flexShrink: 1 },
  units: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: -4 },
  info: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  infoText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  cannot: { textAlign: 'center', fontSize: 14, fontWeight: '700' },
  gasLine: { paddingHorizontal: 6, paddingVertical: 10, fontSize: 15, fontWeight: '800', lineHeight: 22 },
  resultPage: { flex: 1 },
  result: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 22 },
  failIcon: { width: 120, height: 120, borderRadius: 60, alignItems: 'center', justifyContent: 'center' },
  words: { alignItems: 'center', gap: 22 },
  resultTitle: { fontSize: 30, fontWeight: '800' },
  resultSub: { fontSize: 16, fontWeight: '700', lineHeight: 25, textAlign: 'center' },
  washRoot: { flex: 1, overflow: 'hidden' },
  washContent: { flex: 1, paddingHorizontal: space.screen },
  washFooter: { gap: 12 },
});
