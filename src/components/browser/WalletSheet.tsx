import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { haptic } from '@/components/motion/haptics';
import { PressableScale } from '@/components/motion/PressableScale';
import { Skeleton } from '@/components/motion/Skeleton';
import { useToast } from '@/components/motion/Toast';
import { useMotion } from '@/components/motion/useMotion';
import { Button, Icon } from '@/components/ui';
import { AccountAvatar } from '@/components/wallet/AccountAvatar';
import { NetworkList } from '@/components/wallet/NetworkList';
import { TokenMark } from '@/components/wallet/TokenMark';
import { broughtInBy, keyImported, ORIGIN_LABEL, type Account } from '@/core/accounts/accounts';
import { finished, inProgress, type TxRecord } from '@/core/activity/activity';
import { explorerRecordUrl } from '@/core/chain/networks';
import { nativeToken } from '@/core/tokens/registry';
import { formatAmount } from '@/core/tokens/amount';
import { balanceUnread } from '@/core/tokens/balances';
import { t as tl } from '@/i18n';
import { easing, useTheme } from '@/theme';
import { addressCheck } from '@/wallet/addressCheck';
import { useBalances, useNetwork, useTokens } from '@/wallet/chainState';
import { trySave } from '@/wallet/trySave';
import { useActivity } from '@/wallet/txActivity';
import { useTxFocus } from '@/wallet/txNotice';
import { useWallet } from '@/wallet/WalletProvider';

import { QuitBrowser } from './QuitBrowser';
import { browserLook } from './sheetLook';
import { TxActionDialog } from './TxActionDialog';
import { TxHistoryList } from './TxHistoryList';
import { TxProgress } from './TxProgress';

export { dayLabel } from './TxHistoryList';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** The site showing in the browser. */
  host: string;
  /** The address this site can see, or null when it is not connected. */
  connected: string | null;
  /** The account the page is talking to: the one the site sees, or the one in use. */
  account: Account | null;
  /** Another account was picked: it becomes the one in use, and the one this site sees. */
  onSelect: (id: string) => void;
  /**
   * Let this site see the account's address. True once it can; false when it came to nothing (Face ID / the PIN let go,
   * an address that could not be checked, a phone with no room), which is said there.
   */
  onConnect: () => Promise<boolean>;
  /** Take that back, and say so, or why it could not be written (audit A4-J208). */
  onDisconnect: () => void;
  /** Set when the site is allowed to notify (docs/SITE_NOTIFY.md): how many of its timers are still to come. */
  notify?: { timers: number; late?: boolean } | null;
  /** Take that leave back; its timers go with it. */
  onStopNotify?: () => Promise<void>;
  /** `notify.late`: the phone would show the timers late. This opens its setting for exact times. */
  onExactTimes?: () => void;
  /** The owner blocked this site until the app is closed (audit M17): it asks nothing. */
  blocked?: boolean;
  /** Take the block back. */
  onUnblock?: () => void;
  /** Leave the browser. */
  onQuit: () => void;
  /** A transaction's page on the explorer was asked for. */
  onOpenLink: (url: string) => void;
};

/** The sheet's own padding at the sides: the pages run out over it, to the sheet's edges. */
const SIDE = 24;

type Pane = 'main' | 'accounts' | 'network' | 'site';

const short = (address: string) => `${address.slice(0, 6)} ・・ ${address.slice(-4)}`; // i18n: skip

/**
 * 3-1 ブラウザのウォレット: opened from the gem in the browser's bar.
 *
 * On top, one card for the account the page is talking to: its name, its
 * address (tap it, or the copy mark beside it, to copy) and what it holds,
 * with a button to switch to another account. Under the card, the network
 * and whether this site is connected; tapping either opens it for
 * changing, in this same sheet. At the very bottom of the overview,
 * always in view, 「ブラウザを終了」.
 *
 * In the card, over what the account holds, its transactions that are
 * not finished (進行中): the one that is out first, then the ones waiting
 * their turn in the app (TxRow says how they differ). Tapping one opens a
 * small card of what can be done about it (TxActionDialog). The list is
 * not there when there is nothing in progress.
 *
 * A swipe to the left brings in a second page, the account's finished
 * transactions (履歴), newest first under the day they were made. The
 * only sign of it is at the top of the sheet: two short bars where the
 * handle is, the darker one for the page in view.
 */
export function WalletSheet({ visible, onClose, host, connected, account, onSelect, onConnect, onDisconnect, notify, onStopNotify, onExactTimes, blocked, onUnblock, onQuit, onOpenLink }: Props) {
  const t = useTheme();
  const toast = useToast();
  const wallet = useWallet();
  const [network] = useNetwork();
  const tokens = useTokens();
  const held = useBalances(account?.address);
  const activity = useActivity();
  const { width } = useWindowDimensions();
  const [pane, setPane] = useState<Pane>('main');
  const [shown, setShown] = useState(false);
  /** Which page of the overview is in view: 0 the wallet, 1 the history. */
  const [page, setPage] = useState(0);
  // Where the two pages are: 0 with the wallet in view, minus one width with the history in view.
  const x = useSharedValue(0);
  const from = useSharedValue(0);
  const { ms } = useMotion();
  const slideMs = ms(240);
  // The history is given the overview's height, and scrolls inside it: the sheet does not change size between the two.
  const [mainHeight, setMainHeight] = useState(0);
  /** The transaction whose card of actions is open. */
  const [picked, setPicked] = useState<string | null>(null);
  // A notice of a finished transaction was tapped: the sheet shows its history, with that row lit.
  const focus = useTxFocus();
  const [led, setLed] = useState(0);
  // Always open on the overview: its first page, or the history when a notice led here.
  if (visible !== shown) {
    setShown(visible);
    if (visible) {
      setPane('main');
      setPage(focus ? 1 : 0);
      setLed(focus?.at ?? 0);
      setPicked(null);
    }
  } else if (visible && focus && focus.at !== led) {
    setLed(focus.at);
    setPane('main');
    setPage(1);
    setPicked(null);
  }
  const busy = account ? inProgress(activity, account.address, network.id) : [];
  const past = account ? finished(activity, account.address, network.id) : [];
  const linkOf = (r: TxRecord) => explorerRecordUrl(network, r);
  const goPage = (i: number) => {
    setPage(i);
    x.set(withTiming(-i * width, { duration: slideMs, easing: easing.sheet }));
  };
  const openPane = (p: Pane) => {
    setPage(0);
    x.set(0);
    setPane(p);
  };
  // Each opening starts on the wallet's page, unless a notice led to the history.
  useEffect(() => {
    if (!visible) return;
    // (When a notice led here, the history slides in; otherwise the wallet's page is simply there.)
    x.set(led ? withTiming(-width, { duration: slideMs, easing: easing.sheet }) : 0);
  }, [led, slideMs, visible, width, x]);
  // The pages follow the finger; on letting go, a quick flick decides, else whichever page shows more.
  // (A scroll view with pages was tried here first: inside the sheet's own scroll it lost quick flicks.)
  const swipe = usePanGesture({
    testID: 'wallet-pages',
    activeOffsetX: [-14, 14],
    failOffsetY: [-12, 12],
    onActivate: () => {
      from.set(x.value);
    },
    onUpdate: (e) => {
      x.set(Math.max(-width, Math.min(0, from.value + e.translationX)));
    },
    onDeactivate: (e) => {
      const to = e.velocityX < -500 ? 1 : e.velocityX > 500 ? 0 : x.value < -width / 2 ? 1 : 0;
      x.set(withTiming(-to * width, { duration: slideMs, easing: easing.sheet }));
      scheduleOnRN(setPage, to);
    },
  });
  const pagesStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const accounts = wallet.accounts.accounts;
  const back = () => setPane('main');

  const label = pane === 'accounts' ? tl('アカウントを選ぶ') : pane === 'network' ? tl('ネットワークを選ぶ') : pane === 'site' ? tl('サイトとの接続') : tl('ウォレット');

  return (
    <BottomSheet
      {...browserLook(t.scheme, !!connected)}
      visible={visible}
      onClose={onClose}
      accessibilityLabel={label}
      // Only on the overview: under a pane's own buttons (外す, つなぐ) a second red button would be one too many.
      footer={pane === 'main' ? <QuitBrowser onPress={onQuit} /> : undefined}
      pages={account && pane === 'main' ? { labels: [tl('ウォレット'), tl('履歴')], index: page, onPick: goPage } : undefined}
    >
      {!account ? null : pane === 'main' ? (
        <GestureDetector gesture={swipe}>
          <View style={styles.pager}>
            {/* Each page keeps its own height: the overview's is what the history is fitted to. */}
            <Animated.View style={[styles.pages, { width: width * 2 }, pagesStyle]}>
              <View testID="wallet-page" style={[styles.page, { width }]} onLayout={(e) => setMainHeight(e.nativeEvent.layout.height)}>
                <View style={[styles.card, { backgroundColor: t.colors.surface }]}>
                  <View style={styles.who}>
                    <AccountAvatar icon={account.icon} color={account.color} size={48} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.name, { flex: 0, color: t.colors.ink }]} numberOfLines={1}>
                        {account.name}
                      </Text>
                      {/* A key typed in on its own: the name alone does not say whose it is (audit R2-L8). */}
                      {keyImported(wallet.accounts, account) ? <Text style={[styles.keyMark, { color: t.colors.sub }]}>{tl('鍵から読み込み')}</Text> : null}
                    </View>
                    {accounts.length > 1 ? (
                      <PressableScale
                        accessibilityRole="button"
                        accessibilityLabel={tl('アカウントを切り替える')}
                        onPress={() => openPane('accounts')}
                        kind="tile"
                        style={[styles.switch, { backgroundColor: t.colors.bg }]}
                      >
                        <Icon name="swap" size={20} color={t.colors.accent} strokeWidth={2.6} />
                      </PressableScale>
                    ) : null}
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={tl('{name} のアドレスをコピー', { name: account.name })}
                    hitSlop={6}
                    onPress={async () => {
                      // Only an address derived again from the vault since the unlock is handed out (audit L31).
                      if (addressCheck.status(account.id) !== 'ok') {
                        toast.show(addressCheck.status(account.id) === 'unread' ? tl('アドレスを確かめられませんでした') : tl('アドレスを確かめています。少し待ってください'));
                        return;
                      }
                      await Clipboard.setStringAsync(account.address);
                      haptic.select();
                      toast.show(tl('アドレスをコピーしました'));
                    }}
                    style={styles.address}
                  >
                    <Text style={[t.type.num, styles.addressText, { color: t.colors.sub }]}>{short(account.address)}</Text>
                    <Icon name="copy" size={20} color={t.colors.sub} />
                  </Pressable>
                  <TxProgress records={busy} all={activity} linkOf={linkOf} onOpenLink={onOpenLink} onPick={setPicked} />
                  <View style={[styles.rule, { backgroundColor: t.colors.mute }]} />
                  <View style={{ gap: 12 }}>
                    {tokens.map((token) => {
                      // Not there is not 0: being read, or 「—」 when it could not be. One from before is grey (audit A4-L38).
                      const amount = held.balances?.[token.id];
                      const old = balanceUnread(held, token.id);
                      return (
                        <View key={token.id} style={styles.holding}>
                          <TokenMark token={token} size={34} room={12} />
                          <Text style={[t.type.num, styles.symbol, { color: t.colors.ink }]}>{token.symbol}</Text>
                          {amount !== undefined || old ? (
                            <Text style={[t.type.num, styles.amount, { color: t.colors.ink }, old && styles.old]} numberOfLines={1}>
                              {amount === undefined ? '—' : formatAmount(amount, token.decimals, token.address ? 2 : 4)}
                            </Text>
                          ) : (
                            <Skeleton width={90} height={20} radius={8} />
                          )}
                        </View>
                      );
                    })}
                    {/* Once for all of them: the grey ones are those it is about. */}
                    {tokens.some((token) => balanceUnread(held, token.id)) ? (
                      <Pressable accessibilityRole="button" onPress={() => void held.refresh()} style={styles.retry}>
                        <Text style={[styles.rowSub, { color: t.colors.sub }]}>{tl('更新できませんでした　もう一度')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={tl('ネットワーク {network}。変える', { network: network.name })}
                  onPress={() => openPane('network')}
                  style={[styles.row, { backgroundColor: t.colors.surface }]}
                >
                  <Icon name="globe" color={t.colors.ink} />
                  <Text style={[styles.rowTitle, { flex: 1, color: t.colors.ink }]} numberOfLines={1}>
                    {network.name}
                  </Text>
                  <Icon name="chevronRight" size={20} color={t.colors.sub} />
                </PressableScale>

                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={connected ? tl('{site} とつないでいます。変える', { site: host }) : tl('{site} とつないでいません。変える', { site: host })}
                  onPress={() => openPane('site')}
                  style={[styles.row, { backgroundColor: connected ? t.colors.okSoft : t.colors.surface }]}
                >
                  <View style={[styles.dot, { backgroundColor: connected ? t.colors.ok : t.colors.mute }]} />
                  <View style={{ flex: 1, gap: 1 }}>
                    {/* Cut from the head: the registrable domain at the end is never cut (audit M4). */}
                    <Text style={[styles.rowTitle, { color: connected ? t.colors.ok : t.colors.ink }]} numberOfLines={1} ellipsizeMode="head">
                      {host}
                    </Text>
                    <Text style={[styles.rowSub, { color: connected ? t.colors.ok : t.colors.sub }]}>{connected ? tl('つないでいます') : tl('つないでいません')}</Text>
                  </View>
                  <Icon name="chevronRight" size={20} color={connected ? t.colors.ok : t.colors.sub} />
                </PressableScale>
                <TxActionDialog record={picked ? (busy.find((x) => x.id === picked) ?? activity.find((x) => x.id === picked) ?? null) : null} feeSymbol={nativeToken(network.id).symbol}
                  onClose={() => setPicked(null)}
                  onCloseAll={() => {
                    setPicked(null);
                    onClose();
                  }}
                  linkOf={linkOf}
                  onOpenLink={onOpenLink}
                />
              </View>
              <View testID="history-page" style={[styles.page, { width, height: mainHeight || undefined }]} accessibilityElementsHidden={page !== 1} importantForAccessibility={page === 1 ? 'auto' : 'no-hide-descendants'}>
                <Text accessibilityRole="header" style={[styles.section, { color: t.colors.sub }]}>
                  {tl('履歴')}
                </Text>
                {/* Not laid out until the overview's height is known: a long history must not be what sets the sheet's size. */}
                {!mainHeight ? null : past.length ? (
                  <History records={past} linkOf={linkOf} onOpenLink={onOpenLink} litId={focus?.id ?? null} />
                ) : (
                  <Text style={[styles.none, { color: t.colors.sub }]}>{tl('終わったトランザクションは、まだありません')}</Text>
                )}
              </View>
            </Animated.View>
          </View>
        </GestureDetector>
      ) : pane === 'accounts' ? (
        <View style={{ gap: 10 }}>
          <Head title={tl('アカウント')} onBack={back} />
          <View role="radiogroup" style={{ gap: 10 }}>
            {accounts.map((a) => {
              const on = a.id === account.id;
              // Brought in from outside: in the caution colour, as switching asks for nothing (audit R2-L9).
              const by = broughtInBy(wallet.accounts, a);
              return (
                <PressableScale
                  key={a.id}
                  role="radio"
                  aria-checked={on}
                  // The address as it is shown, too (audit A4, C322).
                  accessibilityLabel={`${
                    by
                      ? on
                        ? tl('{name}。{origin}。使用中', { name: a.name, origin: tl(ORIGIN_LABEL[by]) })
                        : tl('{name}。{origin}', { name: a.name, origin: tl(ORIGIN_LABEL[by]) })
                      : on
                        ? tl('{name}。使用中', { name: a.name })
                        : a.name
                  }\n${tl('アドレス {address}', { address: short(a.address) })}`}
                  onPress={() => {
                    // The one in use too: it takes back another one picked just before (J02).
                    onSelect(a.id);
                    back();
                  }}
                  style={[styles.row, { backgroundColor: on ? t.colors.accentSoft : t.colors.surface }]}
                >
                  <AccountAvatar icon={a.icon} color={a.color} size={44} />
                  <View style={{ flex: 1, gap: 1 }}>
                    <Text style={[styles.rowTitle, { color: t.colors.ink }]} numberOfLines={1}>
                      {a.name}
                    </Text>
                    <Text style={[t.type.num, styles.rowSub, { color: t.colors.sub }]}>
                      {short(a.address)}
                      {by ? <Text style={{ color: t.colors.warn }}>{`\u3000${tl(ORIGIN_LABEL[by])}`}</Text> : null}
                    </Text>
                  </View>
                  {on ? <Text style={[styles.inUse, { color: t.colors.accent }]}>{tl('使用中')}</Text> : null}
                </PressableScale>
              );
            })}
          </View>
        </View>
      ) : pane === 'network' ? (
        <View style={{ gap: 10 }}>
          <Head title={tl('ネットワーク')} onBack={back} />
          <NetworkList onPicked={back} tone="screen" />
        </View>
      ) : (
        <View style={{ gap: 14 }}>
          <Head title={host} onBack={back} />
          <View style={[styles.row, { backgroundColor: connected ? t.colors.okSoft : t.colors.surface }]}>
            <View style={[styles.dot, { backgroundColor: connected ? t.colors.ok : t.colors.mute }]} />
            <Text style={[styles.rowTitle, { flex: 1, color: connected ? t.colors.ok : t.colors.ink }]}>{connected ? tl('つないでいます') : tl('つないでいません')}</Text>
          </View>
          <View style={{ gap: 10, paddingHorizontal: 4 }}>
            <Line icon="check" color={t.colors.ok} text={connected ? tl('アドレスと残高が見えている') : tl('つなぐと、アドレスと残高が見える')} />
            <Line icon="check" color={t.colors.ok} text={tl('お金は動かない')} />
          </View>
          {connected ? (
            <View style={styles.buttons}>
              <Button label={tl('キャンセル')} variant="secondary" style={{ flex: 1 }} onPress={back} />
              <Button
                label={tl('外す')}
                variant="danger"
                style={{ flex: 1 }}
                onPress={() => {
                  onDisconnect();
                  back();
                }}
              />
            </View>
          ) : (
            <View style={styles.buttons}>
              <Button label={tl('キャンセル')} variant="secondary" style={{ flex: 1 }} onPress={back} />
              <Button
                label={tl('つなぐ')}
                style={{ flex: 1 }}
                onPress={() => {
                  back();
                  // Said once it is so, and not at all when it is not (audit A4-I4).
                  void onConnect().then((yes) => {
                    if (!yes) return;
                    haptic.success();
                    toast.show(tl('つなぎました'));
                  });
                }}
              />
            </View>
          )}
          {notify ? (
            <View style={[styles.row, { backgroundColor: t.colors.surface }]}>
              <Icon name="bell" size={22} color={t.colors.accent} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={[styles.rowTitle, { color: t.colors.ink }]}>{tl('通知を受け取っています')}</Text>
                {notify.timers ? <Text style={[styles.rowSub, { color: t.colors.sub }]}>{tl('これから出る通知 {n}件', { n: notify.timers })}</Text> : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tl('このサイトの通知を止める')}
                hitSlop={12}
                onPress={async () => {
                  if (await trySave(toast, () => onStopNotify?.())) toast.show(tl('通知を止めました'));
                }}
              >
                <Text style={[styles.stop, { color: t.colors.danger }]}>{tl('止める')}</Text>
              </Pressable>
            </View>
          ) : null}
          {blocked ? (
            <View style={[styles.row, { backgroundColor: t.colors.surface }]}>
              <Icon name="shield" size={22} color={t.colors.danger} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={[styles.rowTitle, { color: t.colors.ink }]}>{tl('このサイトをブロックしています')}</Text>
                <Text style={[styles.rowSub, { color: t.colors.sub }]}>{tl('アプリを閉じるまで、依頼はすべて断ります')}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                hitSlop={12}
                onPress={() => {
                  onUnblock?.();
                  toast.show(tl('ブロックをやめました'));
                }}
              >
                <Text style={[styles.stop, { color: t.colors.accent }]}>{tl('ブロックをやめる')}</Text>
              </Pressable>
            </View>
          ) : null}
          {notify?.late ? (
            <PressableScale accessibilityRole="button" accessibilityLabel={tl('通知がおくれることがあります。スマホの設定を開く')} onPress={onExactTimes} style={[styles.row, { backgroundColor: t.colors.surface }]}>
              <Icon name="warning" size={22} color={t.colors.warn} />
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={[styles.rowTitle, { color: t.colors.ink }]}>{tl('通知がおくれることがあります')}</Text>
                <Text style={[styles.rowSub, { color: t.colors.sub }]}>{tl('「アラームとリマインダー」を許可')}</Text>
              </View>
              <Icon name="chevronRight" size={20} color={t.colors.sub} />
            </PressableScale>
          ) : null}
        </View>
      )}
    </BottomSheet>
  );
}

/** The finished transactions, scrolling inside the height the overview gave; the one a notice led to is brought into view. */
function History({ records, linkOf, onOpenLink, litId }: { records: TxRecord[]; linkOf: (r: TxRecord) => string | null; onOpenLink: (url: string) => void; litId: string | null }) {
  const scroll = useRef<ScrollViewInstance>(null);
  return (
    <ScrollView ref={scroll} nestedScrollEnabled showsVerticalScrollIndicator={false} contentContainerStyle={styles.history}>
      <TxHistoryList onScreen records={records} linkOf={linkOf} onOpenLink={onOpenLink} litId={litId} onLitLayout={(y) => scroll.current?.scrollTo({ y: Math.max(0, y - 8), animated: true })} />
    </ScrollView>
  );
}

/** The top of a pane opened from the overview: back, and what is being chosen. */
function Head({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.head}>
      <Pressable accessibilityRole="button" accessibilityLabel={tl('もどる')} onPress={onBack} hitSlop={8} style={[styles.back, { backgroundColor: t.colors.surface }]}>
        <Icon name="back" size={22} color={t.colors.ink} strokeWidth={2.6} />
      </Pressable>
      <Text accessibilityRole="header" style={[t.type.title, { flex: 1, color: t.colors.ink }]} numberOfLines={1} ellipsizeMode="head">
        {title}
      </Text>
    </View>
  );
}

function Line({ icon, color, text }: { icon: 'check'; color: string; text: string }) {
  const t = useTheme();
  return (
    <View style={styles.line}>
      <Icon name={icon} size={22} color={color} strokeWidth={2.8} />
      <Text style={[styles.lineText, { color: t.colors.ink }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pager: { marginHorizontal: -SIDE, overflow: 'hidden' },
  pages: { flexDirection: 'row', alignItems: 'flex-start' },
  page: { paddingHorizontal: SIDE, gap: 12 },
  section: { fontSize: 14, fontWeight: '800' },
  history: { paddingBottom: 8 },
  none: { fontSize: 15, fontWeight: '700', paddingVertical: 24, textAlign: 'center' },
  card: { borderRadius: 26, padding: 16, gap: 12 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { flex: 1, fontSize: 21, fontWeight: '800' },
  keyMark: { fontSize: 13, fontWeight: '800' },
  // The icon alone (owner, 2026-12-17: the word made the button too wide); its name is read out from the label.
  switch: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  address: { alignSelf: 'flex-start', minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 8 },
  addressText: { fontSize: 17 },
  rule: { height: StyleSheet.hairlineWidth * 2, borderRadius: 1, opacity: 0.7 },
  holding: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  symbol: { flex: 1, fontSize: 16 },
  amount: { fontSize: 18 },
  old: { opacity: 0.55 },
  retry: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
  row: { minHeight: 60, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  rowTitle: { fontSize: 17, fontWeight: '800' },
  rowSub: { fontSize: 14, fontWeight: '700' },
  inUse: { fontSize: 14, fontWeight: '800' },
  stop: { fontSize: 16, fontWeight: '800' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lineText: { flex: 1, fontSize: 16, fontWeight: '700' },
  buttons: { flexDirection: 'row', gap: 12 },
});
