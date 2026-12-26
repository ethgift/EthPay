import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { useSheetUp } from '@/components/motion/sheetsUp';
import { Skeleton } from '@/components/motion/Skeleton';
import { useToast } from '@/components/motion/Toast';
import { OfflineBand } from '@/components/ui/OfflineBand';
import { Button } from '@/components/ui';
import { groupedAddress } from '@/core/accounts/addressText';
import { callWhat, holdsAuthorization, type TxRecord } from '@/core/activity/activity';
import { quoteOld, type QuotedAt } from '@/core/chain/feeGuard';
import { findNetwork } from '@/core/chain/networks';
import { monotonicNow } from '@/core/guard/clock';
import { formatAmount } from '@/core/tokens/amount';
import { msg, t as tl } from '@/i18n';
import { gemFlow, useTheme } from '@/theme';
import { a11yGuard } from '@/wallet/a11yGuard';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { ELSEWHERE, useWaitsElsewhere } from '@/wallet/elsewhere';
import { useHoldSiteNotices } from '@/wallet/siteNotice';
import { cancelWaiting, keptCall, quoteReplacement, replacementNow, replaceTx, sendSameAgain, type Replacement, type ReplaceResult } from '@/wallet/txActivity';
import { saveErrorText } from '@/wallet/trySave';
import { useFeeAgain } from '@/wallet/useFeeAgain';

import { TxNoticeLayer } from './TxNoticeLayer';
import { clock, stateLabel } from './TxRow';

type Props = {
  /** The transaction that was tapped, as it stands now; null closes the dialog. */
  record: TxRecord | null;
  /** The sign of the currency fees are paid in, e.g. ETH. */
  feeSymbol: string;
  onClose: () => void;
  /**
   * Closes everything this card floats over, before the PIN sheet draws up (a sheet cannot be drawn over another
   * on iOS). The card alone when left out.
   */
  onCloseAll?: () => void;
  /** The transaction's page on the explorer, and how to open it (「くわしく見る」 on one not known to be out). */
  linkOf?: (r: TxRecord) => string | null;
  onOpenLink?: (url: string) => void;
};

type Kind = 'faster' | 'cancel';
/** A price and when it was worked out: each is judged by its own age. */
type Priced = { price: Replacement; at: QuotedAt };
/** `at`: when the two were last asked for. `silent`: nothing answered about one of them then, and none is shown for it. */
type Prices = Record<Kind, Priced | null> & { at: QuotedAt; silent: boolean };
/** How soon that one is asked for again: 「いまは…できません」 does not outlast the lost connection by much (audit A4-J219). */
const SILENT_MS = 10_000;

/**
 * 3-1 ブラウザのウォレット — what can be done about a transaction that is
 * still in progress, in a small card floating over the wallet sheet.
 *
 * One that is out (発信済): 「手数料を上げて速くする」 signs the same call
 * again for the same number with a higher fee, after the PIN, and says
 * what that call does first; only the call this app sent can be (audit
 * L30). 「オンチェーンキャンセル」 sends a transfer of nothing to oneself for
 * that number, so the first can never run; it asks nothing, but while the
 * strict guard is on it asks after the card closes, as speeding up does
 * (D105). Each says the most it can cost
 * before it is pressed, worked out anew about once a minute while the card
 * is up; one older than that is looked at again before it is signed, and
 * one that is no longer enough is not signed: the new one is shown instead
 * (audit A4-J212), as is one that came, and costs more, between the finger
 * going down and its lifting (audit A4-J231). Either may come too late: the
 * first one may already be in a block.
 *
 * One that waits in the app (発信待ち): 「キャンセル」 takes it back. It was
 * never sent, so that costs nothing.
 *
 * One that is out but that no RPC said it has (確認中, audit M10): it may be
 * on its way, so the card says not to send again, offers its page on the
 * explorer (「くわしく見る」) and 「同じものを送り直す」, which puts the very
 * same signed bytes out again: never a new transaction. Speeding up and
 * cancelling work as for any that is out. When it is a cancel that no RPC said it has, the card says that instead (audit
 * C255).
 *
 * One that carries the account's own EIP-7702 authorization (「委任の取り消し」, 「残った鍵を消す」) is neither made
 * faster nor cancelled: the card says to wait for it (D160, audit A3B-L11). A cancel would use up its number and leave
 * the authorization in it, public once sent, good for the next number. A register's 「手数料はお店」 (the customer's
 * authorization) is not made faster, but can still be cancelled (build choice 8).
 *
 * The card is never taller than the safe area: what does not fit (large text, a short phone) scrolls in it, starting
 * from the title, the network and the word not to send again; only 「閉じる」 stays put (audit A4, C269).
 */
export function TxActionDialog({ record, feeSymbol, onClose, onCloseAll, linkOf, onOpenLink }: Props) {
  // It ended while the card was open: there is nothing left to do about it.
  const over = !!record && record.state !== 'sent' && record.state !== 'waiting';
  useEffect(() => {
    if (over) onClose();
  }, [over, onClose]);
  if (!record || over) return null;
  // A card of its own for each transaction, and for each of its two states: what it asked and learned starts afresh.
  const link = linkOf?.(record) ?? null;
  return (
    <Card
      key={`${record.id}:${record.state}`}
      record={record}
      feeSymbol={feeSymbol}
      onClose={onClose}
      onCloseAll={onCloseAll ?? onClose}
      onLink={link && onOpenLink ? () => onOpenLink(link) : null}
    />
  );
}

function Card({ record, feeSymbol, onClose, onCloseAll, onLink }: { record: TxRecord; feeSymbol: string; onClose: () => void; onCloseAll: () => void; onLink: (() => void) | null }) {
  const t = useTheme();
  const toast = useToast();
  const authorize = useAuthorize();
  const insets = useSafeAreaInsets();
  // Sites' notices wait while the card is up, and come once it has gone (D120, audit A2-L44).
  useHoldSiteNotices(true);
  // Counted among the sheets: on an iPhone the next one waits for it (audit A4-J41).
  useSheetUp(true);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [asks, setAsks] = useState(0);
  /** The one whose price was no longer enough when it was pressed: the new one stands there, and it is said. */
  const [moved, setMoved] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  /** Whether the two are being asked for: an answer that takes long is waited for, not asked for anew (audit A4-J230). */
  const asking = useRef(false);
  /** What stood under a button when the finger went down on it. */
  const seen = useRef<{ kind: Kind; price: Replacement } | null>(null);
  const up = useRef(true);
  useEffect(() => {
    up.current = true;
    return () => {
      up.current = false;
    };
  }, []);
  const id = record.id;
  const out = record.state === 'sent';
  const cancelling = !!record.cancelHash;
  // Carries an EIP-7702 authorization: only waited for (D160).
  const fixed = out && holdsAuthorization(record);
  // No RPC said it has it: it may be on its way (audit M10). Its own bytes, when this app kept them, can go out again.
  const unknown = out && record.delivery === 'unknown';
  // (Not a cancel's: 「もう一度キャンセルを送る」 stands there, and the app sends the same one again by itself.)
  const canPush = unknown && !cancelling && !!record.raws && Object.keys(record.raws).length > 0;
  // One sent elsewhere before it, not in a block yet (audit C295).
  const elsewhere = useWaitsElsewhere({ network: record.network, from: record.from, before: record.nonce, off: !out || record.nonce === undefined });
  // The call that would be signed again, when it is the one this app sent (audit L30).
  const kept = out ? keptCall(record) : null;
  const doing = kept ? callWhat(kept, record.network) : null;

  // Asked for when the card opens, and anew about once a minute while it is up (audit A4-J212). The one shown stays until
  // the new one is there, and where nothing answered (undefined).
  useEffect(() => {
    if (!out || fixed) return;
    let on = true;
    asking.current = true;
    const ask = (kind: Kind) => quoteReplacement(id, kind).then((price) => price && { price, at: monotonicNow() }, () => undefined);
    void Promise.all([ask('faster'), ask('cancel')]).then(([faster, cancel]) => {
      if (!on) return;
      asking.current = false;
      setPrices((was) => {
        const next = { faster: faster === undefined ? (was?.faster ?? null) : faster, cancel: cancel === undefined ? (was?.cancel ?? null) : cancel };
        return { ...next, at: monotonicNow(), silent: (faster === undefined && !next.faster) || (cancel === undefined && !next.cancel) };
      });
    });
    return () => {
      on = false;
    };
  }, [id, out, fixed, asks]);
  useFeeAgain(
    !!prices && out && !fixed && !busy,
    () => prices?.at,
    () => {
      if (asking.current) return false;
      setAsks((n) => n + 1);
      return true;
    },
    prices?.silent ? SILENT_MS : undefined,
  );

  /**
   * The price shown, when it may be signed; null when it may not. One older than a minute (the app was away, nothing
   * answered) is looked at again: no longer enough, the new one goes on the card, and the owner decides again.
   */
  const holds = async (kind: Kind, shown: Priced): Promise<Priced | null> => {
    if (!quoteOld(shown.at)) return shown;
    setBusy(true);
    const now = await replacementNow(id, kind, shown.price).catch(() => undefined);
    // Closed meanwhile: nothing is asked or sent any more.
    if (!up.current) return null;
    setBusy(false);
    const next = now ? { price: now, at: monotonicNow() } : null;
    setPrices((was) => was && { ...was, [kind]: next, silent: was.silent || now === undefined });
    if (now === shown.price) return next;
    haptic.error();
    if (now) setMoved(kind);
    return null;
  };

  const down = (kind: Kind) => {
    const price = prices?.[kind]?.price;
    seen.current = price ? { kind, price } : null;
  };

  const replace = async (kind: Kind) => {
    const shown = prices?.[kind];
    const before = seen.current;
    seen.current = null;
    if (!shown || busy || fixed) return;
    if (before?.kind === kind && shown.price.maxFee > before.price.maxFee) {
      haptic.error();
      return setMoved(kind);
    }
    setMoved(null);
    const priced = await holds(kind, shown);
    if (!priced) return;
    if (kind === 'faster') {
      // Signing the kept call again asks first (audit L30). This card, and what it floats over, go first: the
      // confirmation draws up in their place.
      onCloseAll();
      if (!(await authorize(authPrompts.txFaster, 'tx.faster'))) return;
    } else if (a11yGuard.strict()) {
      // While an accessibility service the app does not know is on, it could press this itself: a cancel asks too
      // (D105, audit A2-L30). An ordinary confirmation, which the PIN may answer: nothing can be taken by a cancel.
      // Without the strict guard a cancel asks nothing, as before.
      onCloseAll();
      if (!(await authorize(authPrompts.txCancel))) return;
    }
    setBusy(true);
    let result: ReplaceResult;
    try {
      result = await replaceTx(record.id, kind, priced.price, priced.at);
    } catch (e) {
      // It could not be written down, so nothing went out (audit A4 C258).
      haptic.error();
      toast.show(saveErrorText(e, msg('できませんでした')));
      return onClose();
    } finally {
      setBusy(false);
    }
    if (result === 'ok') {
      haptic.success();
      toast.show(kind === 'faster' ? tl('手数料を上げて送り直しました') : tl('キャンセルを送りました'));
    } else {
      haptic.error();
      toast.show(
        result === 'gone'
          ? tl('もうブロックに入っていました')
          : result === 'moved'
            ? tl('手数料の相場が変わったため、送っていません。もう一度お試しください。')
            : result === 'lost'
              ? tl('送れませんでした。同じ番号を、ほかの取引が使いました')
              : result === 'unsure'
                ? tl('まだ確かめられません')
                : tl('できませんでした'),
      );
    }
    onClose();
  };

  const pushAgain = async () => {
    if (busy) return;
    setBusy(true);
    const said = await sendSameAgain(record.id).catch(() => null);
    setBusy(false);
    if (said === 'accepted') {
      haptic.success();
      toast.show(tl('同じものを送り直しました'));
    } else {
      haptic.error();
      toast.show(said === null ? tl('できませんでした') : tl('まだ確かめられません'));
    }
  };

  const takeBack = () => {
    try {
      if (cancelWaiting(record.id)) {
        haptic.success();
        toast.show(tl('取り消しました'));
      } else {
        toast.show(tl('もう送りはじめています'));
      }
    } catch (e) {
      toast.show(saveErrorText(e, msg('できませんでした')));
    }
    onClose();
  };

  const upTo = (p: Priced | null) => (p ? tl('手数料は最大 {amount} {symbol}', { amount: formatAmount(p.price.maxFee, 18, 6), symbol: feeSymbol }) : null);

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View entering={FadeIn.duration(140)} style={[styles.root, { backgroundColor: t.colors.scrim, paddingVertical: Math.max(24, insets.top + 8, insets.bottom + 8) }]}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel={tl('閉じる')} onPress={onClose} />
        <Animated.View entering={ZoomIn.duration(180)} accessibilityViewIsModal style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.sheet }]}>
          {/* The same flowing line as the browser's sheets: this is the wallet speaking. */}
          <View style={styles.edge}>
            <FlowFill flow={gemFlow} period={6000} />
          </View>
          <ScrollView testID="tx-card-scroll" style={styles.scroll} contentContainerStyle={styles.scrolled} bounces={false} persistentScrollbar>
            <View style={styles.head}>
              <Text accessibilityRole="header" style={[t.type.num, styles.fn, { color: t.colors.ink }]} numberOfLines={1}>
                {tl(record.fn)}
              </Text>
              {/* The network it is on comes first (audit A2-M6, D99): what is done here is done on that chain. */}
              <Text style={[styles.meta, { color: t.colors.sub }]} numberOfLines={2}>
                {[findNetwork(record.network)?.name, record.site ?? 'EthPay', clock(record.at), record.nonce !== undefined ? `#${record.nonce}` : null, stateLabel(record)]
                  .filter(Boolean)
                  .join('　')}
              </Text>
            </View>
            {out ? (
              <View style={styles.choices}>
                {unknown ? (
                  <View style={styles.choices}>
                    <Text style={[styles.note, { color: t.colors.warn }]}>{cancelling ? tl('キャンセルが届いたか、まだ確かめられません。手数料を上げて、もう一度送れます。') : tl('もう一度送らないでください。届いていることがあります。')}</Text>
                    {onLink ? (
                      <Button
                        label={tl('くわしく見る')}
                        variant="secondary"
                        icon="link"
                        onPress={() => {
                          onCloseAll();
                          onLink();
                        }}
                      />
                    ) : null}
                    {canPush ? <Button label={tl('同じものを送り直す')} variant="secondary" disabled={busy} onPress={() => void pushAgain()} /> : null}
                  </View>
                ) : null}
                {elsewhere ? <Text style={[styles.note, { color: t.colors.warn }]}>{tl(ELSEWHERE)}</Text> : null}
                {fixed ? <Text style={[styles.note, { color: t.colors.sub }]}>{tl('この取引は、速くすることもキャンセルすることもできません。ブロックに入るのを待ってください。')}</Text> : null}
                {!fixed && !cancelling && doing ? (
                  <View style={[styles.what, { backgroundColor: t.colors.bg }]}>
                    <Text style={[styles.whatLead, { color: t.colors.sub }]}>{tl('速くすると、この取引にもう一度署名します。')}</Text>
                    <Text style={[styles.whatText, { color: t.colors.ink }]}>{doing.what}</Text>
                    <Text style={[t.type.num, styles.whatTo, { color: t.colors.ink }]} selectable accessibilityLabel={tl('相手 {address}', { address: doing.to })}>
                      {tl('相手 {address}', { address: groupedAddress(doing.to) })}
                    </Text>
                  </View>
                ) : null}
                {!fixed && !cancelling && doing ? (
                  <Choice text={prices ? (upTo(prices.faster) ?? tl('いまは速くできません')) : null} moved={moved === 'faster'}>
                    <Button label={tl('手数料を上げて速くする')} disabled={busy || !prices?.faster} onPressIn={() => down('faster')} onPress={() => void replace('faster')} />
                  </Choice>
                ) : null}
                {!fixed && !cancelling && !doing ? <Text style={[styles.note, { color: t.colors.sub }]}>{tl('この取引は速くできません。キャンセルはできます。')}</Text> : null}
                {!fixed ? (
                  <Choice text={prices ? (upTo(prices.cancel) ?? tl('いまはキャンセルできません')) : null} moved={moved === 'cancel'}>
                    <Button label={cancelling ? tl('もう一度キャンセルを送る') : tl('オンチェーンキャンセル')} variant="danger" disabled={busy || !prices?.cancel} onPressIn={() => down('cancel')} onPress={() => void replace('cancel')} />
                  </Choice>
                ) : null}
                {!fixed && !(cancelling && unknown) ? (
                  <Text style={[styles.note, { color: t.colors.sub }]}>
                    {cancelling ? tl('キャンセルを送ってあります。手数料を上げて、もう一度送れます。') : tl('どちらも、先にブロックに入ったほうが通ります。間に合わないこともあります。')}
                  </Text>
                ) : null}
              </View>
            ) : (
              <View style={styles.choices}>
                <Text style={[styles.note, { color: t.colors.sub }]}>{tl('まだ送っていません。\n取り消しても手数料はかかりません。')}</Text>
                <Button label={tl('キャンセル')} variant="danger" onPress={takeBack} />
              </View>
            )}
          </ScrollView>
          <Button label={tl('閉じる')} variant="secondary" onPress={onClose} />
        </Animated.View>
        <TxNoticeLayer closeSheet={onClose} />
        {/* This window covers the app's offline strip too: it draws it itself. */}
        <OfflineBand />
      </Animated.View>
    </Modal>
  );
}

/** A button with the most it can cost under it; `moved`: that is a new price, the one that was pressed being too low by then. */
function Choice({ text, moved, children }: { text: string | null; moved: boolean; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: 4 }}>
      {children}
      {text === null ? (
        <View style={styles.price}>
          <Skeleton width={150} height={14} radius={7} />
        </View>
      ) : (
        <Text style={[t.type.num, styles.price, styles.priceText, { color: t.colors.sub }]}>{text}</Text>
      )}
      {moved ? (
        <Text testID="fee-moved-line" accessibilityRole="alert" style={[styles.price, styles.priceText, { color: t.colors.danger }]}>
          {tl('手数料の相場が変わりました。')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 380, flexShrink: 1, borderRadius: 30, padding: 20, paddingTop: 24, gap: 14, overflow: 'hidden' },
  // To the card's edges, its content where it was: a ScrollView cuts off what is drawn outside it, the buttons' glow too.
  scroll: { flexGrow: 0, flexShrink: 1, marginHorizontal: -20, marginBottom: -14 },
  scrolled: { paddingHorizontal: 20, paddingBottom: 14, gap: 14 },
  edge: { position: 'absolute', top: 0, left: 0, right: 0, height: 4 },
  head: { gap: 4 },
  fn: { fontSize: 22 },
  meta: { fontSize: 14, fontWeight: '700' },
  choices: { gap: 12 },
  price: { minHeight: 18, alignItems: 'center', justifyContent: 'center' },
  priceText: { fontSize: 13, textAlign: 'center' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  what: { borderRadius: 18, padding: 12, gap: 4 },
  whatLead: { fontSize: 13, fontWeight: '700' },
  whatText: { fontSize: 16, fontWeight: '800', lineHeight: 22 },
  whatTo: { fontSize: 13, lineHeight: 19 },
});
