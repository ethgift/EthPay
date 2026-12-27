import { useFocusEffect, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Carousel } from '@/components/motion/Carousel';
import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { indexStore, useIndexed, type IndexStore } from '@/components/motion/indexStore';
import { stackedFade } from '@/components/motion/stackedFade';
import { useMotion } from '@/components/motion/useMotion';
import { usePress } from '@/components/motion/usePress';
import { Icon, Pill, Screen, SCREEN_GAP, type IconName } from '@/components/ui';
import { CoinWatermark, type CoinToken } from '@/components/ui/CoinWatermark';
import { AccountAvatar } from '@/components/wallet/AccountAvatar';
import { BalanceCard } from '@/components/wallet/BalanceCard';
import { useToast } from '@/components/motion/Toast';
import { A11yBand } from '@/components/wallet/A11yNotice';
import { NetworkList } from '@/components/wallet/NetworkList';
import { NetworkButton } from '@/components/wallet/NetworkMark';
import { NoLockBand } from '@/components/wallet/NoLockBand';
import { UnlistedNotice } from '@/components/wallet/UnlistedNotice';
import { OneTimeSheets } from '@/components/wallet/OneTimeSheets';
import { TokenHalo } from '@/components/wallet/TokenHalo';
import { InProgressCard, ShopPaymentCard } from '@/components/wallet/InProgressCard';
import { JpycExSheet } from '@/components/wallet/JpycExSheet';
import { MAJOR_COLOR, MajorListCard, MajorTokenList } from '@/components/wallet/MajorTokens';
import { activeAccount, phraseToBackUp } from '@/core/accounts/accounts';
import { cancelledIn, inProgress, lostIn, stateLabel, type TxRecord } from '@/core/activity/activity';
import { explorerRecordUrl, explorerTxUrl, getNetwork, type Network } from '@/core/chain/networks';
import { sentAgo } from '@/core/format/time';
import { namesOf, recentSends, type SendRecord } from '@/core/history/history';
import { formatAmount } from '@/core/tokens/amount';
import { balanceUnread } from '@/core/tokens/balances';
import { jpycExOffered } from '@/core/tokens/jpycEx';
import { holdingsFirst, notAdded, type MajorToken } from '@/core/tokens/majorList';
import type { Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { formatTime } from '@/i18n/dates';
import { useJsonStore } from '@/store/jsonStore';
import { alpha, edgeOn, flowGlow, flowSign, space, tokenAccent, tokenColor, tokenFlow, type TokenColor, useTheme } from '@/theme';
import { FEE_GAS_RESERVE, getHistoryStore, useBalances, useGasPrice, useNetwork, useTokens, type BalanceState } from '@/wallet/chainState';
import { takeNetworksNotice } from '@/wallet/networkState';
import { takeMovedNotice } from '@/wallet/protectedStores';
import { sendDraft } from '@/wallet/sendDraft';
import { useMajorBalances, useMajorTokens } from '@/wallet/majorState';
import { useWaitingPayments } from '@/wallet/sponsoredWatch';
import { everyToken, findAnyToken, useTokenPrefs } from '@/wallet/tokenState';
import { useActivity } from '@/wallet/txActivity';
import { openingCover } from '@/wallet/openingCover';
import { ownSendLine, useOwnSends } from '@/wallet/reserved';
import { unlockHomeDrawn, unlockMark } from '@/wallet/unlockTiming';
import { getAccountsStore, useWallet } from '@/wallet/WalletProvider';

/** The last page of the cards: the major tokens not added yet (docs/TOKEN_LIST.md). */
const MAJOR_PAGE = 'major' as const;
type Page = Token | typeof MAJOR_PAGE;

/**
 * 2-1 ホーム: the address in use, the network, balances as swipeable cards,
 * send / receive / QR, and the latest sends from this app. Each currency has
 * its own colour; swiping the cards carries that colour to the glow behind
 * them, the dots and the ring around 送る (scroll-linked). Balances load on
 * open and on pull; without a connection the last numbers stay, greyed.
 *
 * After the last currency comes one more page (the owner's request of
 * 2026-12-16): the major tokens of the network not on the owner's list,
 * those the address holds first, with a search by ticker. Its rows take the
 * place of send / receive and the latest sends; a row goes to トークンの追加.
 *
 * Which card is showing is kept in a small store, not in Home's state: a swipe redraws only what follows the card
 * (the carousel's dots and its two pages, 送る, the 発行・償還 button), never Home itself, the other cards or the
 * latest sends (the owner's report of 2026-12-17: on an old phone the part under the cards came late). Home is
 * drawn again only when the swipe reaches or leaves the last page, whose list takes the place of what is below.
 */
export default function HomeScreen() {
  // The home screen has drawn: the cover from the lock screen goes once its done ring has played (wallet/openingCover),
  // and an unlock being timed ends here (wallet/unlockTiming).
  useLayoutEffect(() => {
    unlockMark('home-committed');
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      unlockHomeDrawn();
      openingCover.homeDrawn();
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const toast = useToast();
  // Two accounts had one name (from before names had to differ): the later one was renamed at start (audit R2-M3).
  useEffect(() => {
    const renamed = getAccountsStore().takeRenamed();
    if (renamed) toast.show(tl('同じ名前のアドレスがあったので、「{name}」に名前を変えました', { name: renamed }));
  }, [toast]);
  const [network] = useNetwork();
  const tokens = useTokens();
  const account = activeAccount(wallet.accounts);
  const notBackedUp = phraseToBackUp(wallet.accounts);
  const { balances, of: balancesOf, status, unread, refreshing, refresh } = useBalances(account?.address);
  const gasPrice = useGasPrice();
  const history = useJsonStore(getHistoryStore());
  // The send history was found changed outside the app: said here once, as every send asks for 24 hours (D134).
  const [historyChanged] = useState(() => getHistoryStore().takeNotice?.() === true);
  // The list of added networks was found changed outside the app at this start: said here once too, besides the
  // settings' red notice (D166, audit A3-L4).
  const [networksChanged] = useState(() => takeNetworksNotice());
  // Settings came with the backup of another iPhone (audit A4, C259): nobody edited them, and they are to be made again.
  const [moved] = useState(() => takeMovedNotice());
  const activity = useActivity();
  // The card showing. Another network has other cards: start again from the first.
  const [shown, setShown] = useState(() => ({ network: network.id, cards: indexStore() }));
  if (shown.network !== network.id) setShown({ network: network.id, cards: indexStore() });
  const cards = shown.cards;
  const [picking, setPicking] = useState(false);
  const progress = useSharedValue(0);
  const sends = account ? recentSends(history, account.address, network.id, 3) : [];
  // Anything at all to look at in the history: a send from here, or a transaction a site asked for.
  const hasHistory = !!account && (sends.length > 0 || activity.some((x) => x.network === network.id && x.from.toLowerCase() === account.address.toLowerCase()));
  // Everything of this account on this network that is on its way or waiting its turn, whatever asked for it.
  // One the owner has just sent, whose number is still asked for, too (audit A4-L71).
  const awaiting = useOwnSends();
  const busy = account ? inProgress([...awaiting.map(ownSendLine), ...activity], account.address, network.id).length : 0;
  // 「手数料はお店」 payments the shop has not sent yet (2026-12-16), of every address of the wallet and whatever network
  // is chosen: they stay after a switch, with the address that paid (audit A4-L72).
  const waitingPayments = useWaitingPayments().flatMap((w) => {
    const payer = wallet.accounts.accounts.find((a) => a.address.toLowerCase() === w.from.toLowerCase());
    if (!payer) return [];
    const here = payer.id === account?.id && w.token.network === network.id;
    return [{ ...w, payer: here ? undefined : tl('{name}・{network}', { name: payer.name, network: getNetwork(w.token.network).name }) }];
  });
  const colors = useMemo(() => tokens.map(tokenColor), [tokens]);
  // The major tokens not on the list (shown or hidden, or a listed currency taken off): none on an added network.
  const prefs = useTokenPrefs();
  // Read a few rows at a time, mostly while the lock screen waited: Home's first frame never waits for the list. Until
  // it is read there is no last page (2026-12-17: on a slow phone reading it at once kept the screen black for seconds).
  const majorList = useMajorTokens(network.id);
  // One changed outside the app is among them: it is to be added again (audit A4-L30, J14).
  const majors = useMemo(() => (majorList ? notAdded(majorList, everyToken(network.id, prefs).filter((x) => !x.unsure)) : []), [majorList, network.id, prefs]);
  const pages: Page[] = useMemo(() => (majors.length ? [...tokens, MAJOR_PAGE] : tokens), [majors.length, tokens]);
  const haloColors = useMemo(() => (majors.length ? [...colors, MAJOR_COLOR] : colors), [majors.length, colors]);
  // On the last page (the one after the currencies): the only thing about the card Home itself reads. Its list is
  // drawn ahead while the card beside it shows (DrawnFrom), and what is under the other cards is only hidden on it.
  const onMajors = useIndexed(cards, (i) => majors.length > 0 && Math.min(i, tokens.length) === tokens.length);
  // The card half way onto the last page or more: what is under the currencies goes, and the list comes, in the frame
  // the card passes half way, before Home is drawn again for it (the owner, 2026-12-17: the buttons stayed a moment,
  // 送る with nothing on it). Drawn again, the hidden one also takes no room.
  const half = majors.length ? tokens.length - 0.5 : Infinity;
  const currencyPart = useAnimatedStyle(() => ({ opacity: progress.value >= half ? 0 : 1 }));
  const majorPart = useAnimatedStyle(() => ({ opacity: progress.value >= half ? 1 : 0 }));
  const major = useMajorBalances(account?.address, network.id, onMajors);
  const majorsInOrder = useMemo(() => holdingsFirst(majors, major.balances), [majors, major.balances]);
  const majorsHeld = major.balances ? majors.filter((m) => (major.balances?.[m.key] ?? 0n) > 0n).length : null;
  const pickMajor = useCallback((m: MajorToken) => router.push({ pathname: '/manage/token-add', params: { address: m.address, from: 'home' } }), [router]);

  // Coming back to Home (after a send, from Receive…) reads the balances again.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) {
        firstFocus.current = false;
        return;
      }
      void refresh();
    }, [refresh]),
  );

  const nativeId = tokens.find((x) => !x.address)?.id;
  // Said only by a balance that was read: one from before says nothing of now (audit A4-L38).
  const nativeHeld = nativeId && !balanceUnread({ status, unread }, nativeId) ? balances?.[nativeId] : undefined;
  const lowFee = nativeHeld !== undefined && gasPrice !== null && nativeHeld < gasPrice * FEE_GAS_RESERVE;

  // Receiving opens on the currency whose card is showing, read when pressed as sending does (the owner's report of
  // 2026-12-17: it always opened on the first currency).
  const receive = () => {
    const current = tokens[Math.min(cards.get(), tokens.length - 1)];
    router.push(current ? { pathname: '/receive', params: { token: current.id } } : '/receive');
  };

  const start = (path: '/send' | '/scan') => {
    sendDraft.reset();
    // Sending starts from the currency whose card is showing (read when pressed: Home is not drawn again for a swipe).
    const current = tokens[Math.min(cards.get(), tokens.length - 1)];
    sendDraft.set({ tokenId: current?.id ?? null });
    router.push(path);
  };

  // The same while the balances and the lists stay the same: the carousel keeps its cards across a swipe.
  const renderItem = useCallback(
    (token: Page) =>
      token === MAJOR_PAGE ? (
        <MajorListCard tokens={majorsInOrder} held={majorsHeld} />
      ) : (
        // One card per address: the amount never counts from another address's balance to this one's. A balance that is
        // not there is not 0: it is being read, or it could not be (audit A4-L38).
        <BalanceCard key={balancesOf} token={token} balance={balances?.[token.id] ?? null} stale={balanceUnread({ status, unread }, token.id)} lowFee={token.id === nativeId && lowFee} />
      ),
    [balancesOf, majorsInOrder, majorsHeld, balances, status, unread, nativeId, lowFee],
  );

  return (
    <Screen
      withTabBar
      scroll
      stagger={false}
      refresh={{
        refreshing,
        onRefresh: () => {
          void refresh();
          if (onMajors) void major.refresh();
        },
      }}
      backdrop={<TokenHalo colors={haloColors} progress={progress} />}
    >
      <NoLockBand />
      <View style={styles.top}>
        <Pill
          label={account?.name ?? tl('ウォレット')}
          onPress={() => router.push({ pathname: '/manage/wallets', params: { from: 'home' } })}
          leading={account ? <AccountAvatar icon={account.icon} color={account.color} size={36} /> : undefined}
          trailingIcon="chevronDown"
        />
        <NetworkButton network={network} live={status !== 'stale' && status !== 'error'} onPress={() => setPicking(true)} />
      </View>

      <A11yBand home />

      {historyChanged ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>{tl('送金の記録がアプリの外で書き換えられました。24時間は、どの送金も確かめます。')}</Text>
        </View>
      ) : null}
      {networksChanged ? (
        <View testID="networks-changed" style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>
            {tl('追加したネットワークの一覧が、アプリの外で書き換えられました。設定の「ネットワークと接続先」で確かめてください。')}
          </Text>
        </View>
      ) : null}

      {moved ? (
        <View testID="moved-settings" style={[styles.notice, { backgroundColor: t.colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Icon name="shield" color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>
            {tl('iPhone を替えたので、前の iPhone の設定は、そのままでは使いません。送金認証の設定、サイトの承認、自動ロック、自分の接続先は、もう一度設定してください。24時間は、どの送金も確かめます。')}
          </Text>
        </View>
      ) : null}

      {wallet.unlisted ? <UnlistedNotice /> : null}

      {notBackedUp ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            wallet.startBackup(notBackedUp.id);
            // Not just made: the screen leaves out 「ウォレットができました」.
            router.push({ pathname: '/backup-ask', params: { later: '1' } });
          }}
          style={[styles.banner, { backgroundColor: t.colors.dangerSoft }]}
        >
          <Icon name="warning" color={t.colors.danger} />
          <Text style={[styles.bannerText, { color: t.colors.danger }]}>{tl('バックアップ未完了')}</Text>
          <Icon name="chevronRight" color={t.colors.danger} />
        </Pressable>
      ) : null}

      <View style={styles.carousel}>
        <CardCarousel
          // A different network has different cards: start again from the first.
          key={network.id}
          cards={cards}
          items={pages}
          itemLabel={(x) => (x === MAJOR_PAGE ? tl('主なトークン') : x.symbol)}
          itemColor={(x) => tokenAccent(x === MAJOR_PAGE ? MAJOR_COLOR : tokenColor(x), t.scheme).main}
          progress={progress}
          renderItem={renderItem}
        />
      </View>
      {/* In place of send / receive and the latest sends: the list itself, with its search. Drawn while the card
          beside it shows, so reaching the page only shows it (the owner's request of 2026-12-17). */}
      <DrawnFrom cards={cards} from={majors.length ? tokens.length - 1 : Infinity}>
        <Animated.View style={[styles.below, majorPart, !onMajors && styles.gone]}>
          <MajorTokenList
            key={network.id}
            active={onMajors}
            tokens={majorsInOrder}
            balances={major.balances}
            status={major.status}
            onRetry={() => void major.refresh()}
            onPick={pickMajor}
          />
        </Animated.View>
      </DrawnFrom>
      {/* Hidden, not taken away, on the last page: the way back shows it at once. */}
      <Animated.View style={[styles.below, currencyPart, onMajors && styles.gone]}>
        <NotUpdated cards={cards} tokens={tokens} status={status} unread={unread} onPress={() => void refresh()} />

        <View style={styles.actions}>
          <Action icon="arrowDown" label={tl('受け取る')} onPress={receive} />
          <CardSendButton cards={cards} tokens={tokens} progress={progress} colors={colors} onPress={() => start('/send')} />
          <Action icon="scan" label="QR" onPress={() => start('/scan')} />
        </View>

        {/* Under the JPYC card only: the way to the issuer's own site, where yen becomes JPYC and back (2-7). */}
        <JpycExButton cards={cards} tokens={tokens} network={network} />

        {/* Above the latest sends: what is still on its way or waiting, and the way to it in 2-5 履歴. */}
        <InProgressCard count={busy} onPress={() => router.push('/history')} />
        {waitingPayments.map((w) => (
          <ShopPaymentCard
            key={w.digest}
            amount={`${formatAmount(w.order.amount, w.token.decimals, w.token.decimals)} ${w.token.symbol}`}
            until={formatTime(Number(w.deadline) * 1000)}
            from={w.payer}
            onPress={w.reopen ? () => router.push({ pathname: '/sponsored-answer', params: { digest: w.digest } }) : undefined}
          />
        ))}

        <LatestSends sends={sends} activity={activity} network={network} />

        {/* Under the latest sends: the way to everything this account has sent or been asked to send (2-5 履歴), and from
            there to what came in: so also for one that has only received, where there is an explorer to see it on. */}
        {hasHistory || network.explorer ? (
          <Pressable accessibilityRole="button" accessibilityLabel={hasHistory ? tl('履歴をもっと見る') : tl('履歴')} onPress={() => router.push('/history')} hitSlop={6} style={styles.more}>
            <Text style={[styles.moreText, { color: t.colors.accent }]}>{hasHistory ? tl('もっと見る') : tl('履歴')}</Text>
            <Icon name="chevronRight" size={18} color={t.colors.accent} strokeWidth={2.6} />
          </Pressable>
        ) : null}
      </Animated.View>

      <OneTimeSheets />
      <BottomSheet visible={picking} onClose={() => setPicking(false)} accessibilityLabel={tl('ネットワーク')}>
        <NetworkList
          onPicked={() => setPicking(false)}
          onManage={() => {
            setPicking(false);
            router.push('/settings/network-pick');
          }}
        />
      </BottomSheet>
    </Screen>
  );
}

/**
 * The latest sends from this app (at most three), each a link to the explorer. Not memoised: their 「◯分前」 is read
 * again whenever Home is drawn, as before; a swipe of the cards does not draw Home, so not them either.
 */
function LatestSends({ sends, activity, network }: { sends: SendRecord[]; activity: readonly TxRecord[]; network: Network }) {
  const t = useTheme();
  return sends.map((s) => {
    const token = findAnyToken(s.tokenId);
    // Of a token the owner has taken off the list since, as the row kept it (audit A4-J200).
    const names = namesOf(s, token);
    const c = tokenAccent(tokenColor(token), t.scheme);
    // Cancelled in 進行中, a cancel in a block for its number: 取り消し, as the history says. The row itself stays
    // on its way, counted (the safe side), and the wait for its receipt no longer takes the cancel's for its own
    // (device check 2026-12-13: it said 送りました for money that never left).
    const cancelled = s.status === 'pending' && cancelledIn(activity, s.hash);
    // Ended without getting in, as the history says (送れず): the row itself stays as it was, counted (audit A4-I123).
    // (Or, one of the earlier iPhone's, with nothing known of it: 確認できず, audit C308.)
    const lost = s.status === 'pending' || s.status === 'unsure' ? activity.find((x) => lostIn([x], s.hash)) : undefined;
    const url = lost?.oldPhone ? explorerRecordUrl(network, lost) : explorerTxUrl(network, s.hash);
    const pending = s.status === 'pending' && !cancelled && !lost;
    // On its way as far as the history knows, but no RPC said it has it (audit M10): 確認中, never "not sent".
    const checking = pending && activity.some((x) => x.state === 'sent' && x.delivery === 'unknown' && x.hashes.includes(s.hash));
    // Turned back, or said to be by one endpoint only: kept in the list (audit H3), grey or blue. A send that
    // failed in its block reads 「失敗」 as in the history; 「取り消し」 is the owner's own cancel only (owner,
    // 2026-12-17: Home said 取り消し for both, the history 失敗).
    const failed = s.status === 'failed';
    const back = failed || cancelled || lost;
    const unsure = s.status === 'unsure' && !lost;
    return (
      <Pressable
        key={`${s.hash}:${s.part ?? 0}`}
        accessibilityRole={url ? 'link' : 'text'}
        disabled={!url}
        onPress={() => url && void Linking.openURL(url)}
        style={[styles.sent, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
      >
        <View
          style={[
            styles.sentIcon,
            { backgroundColor: pending || back ? t.colors.raise : unsure ? t.colors.accentSoft : t.scheme === 'dark' ? alpha(c.main, 0.24) : c.soft },
          ]}
        >
          <Icon
            name={pending ? 'arrowUp' : back ? 'close' : unsure ? 'warning' : 'check'}
            size={22}
            color={pending || back ? t.colors.sub : unsure ? t.colors.accent : t.scheme === 'dark' ? c.light : c.deep}
            strokeWidth={2.6}
          />
        </View>
        <Text style={[t.type.num, styles.sentAmount, { color: t.colors.ink }]} numberOfLines={1}>
          {names ? `${formatAmount(BigInt(s.amount), names.decimals, 4)} ${names.symbol}` : ''}
        </Text>
        <Text style={[styles.sentWhen, { color: unsure ? t.colors.accent : t.colors.sub }]} numberOfLines={1}>
          {checking ? tl('確認中') : pending ? tl('送っています') : failed ? tl('失敗') : lost ? stateLabel(lost) : back ? tl('取り消し') : unsure ? tl('確かめ中') : sentAgo(s.at)}
        </Text>
      </Pressable>
    );
  });
}


/** The carousel of Home's cards: the one part of it drawn again for a swipe, with its dots and two of its pages. */
function CardCarousel({
  cards,
  items,
  ...rest
}: {
  cards: IndexStore;
  items: Page[];
  itemLabel: (x: Page) => string;
  itemColor: (x: Page) => string;
  progress: SharedValue<number>;
  renderItem: (x: Page) => ReactNode;
}) {
  const index = useIndexed(cards, (i) => Math.min(i, items.length - 1));
  return <Carousel {...rest} items={items} index={index} onIndexChange={cards.set} height={232} />;
}

/**
 * What it holds, drawn only from card `from` on: Home's last page is drawn ahead, hidden, while the card beside it
 * shows. Only this redraws when the cards come near or go away, not Home.
 */
function DrawnFrom({ cards, from, children }: { cards: IndexStore; from: number; children: ReactNode }) {
  const near = useIndexed(cards, (i) => i >= from);
  return near ? children : null;
}

/**
 * 「更新できませんでした　もう一度」 under a card whose number is not from the last read: under every card when nothing
 * could be read, under its own when only that token's read failed (audit A4-L38).
 */
function NotUpdated({ cards, tokens, onPress, ...read }: { cards: IndexStore; tokens: Token[]; status: BalanceState['status']; unread: BalanceState['unread']; onPress: () => void }) {
  const t = useTheme();
  const shown = useIndexed(cards, (i) => {
    const token = tokens[Math.min(i, tokens.length - 1)];
    return !!token && balanceUnread(read, token.id);
  });
  if (!shown) return null;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.retry}>
      <Text style={[styles.retryText, { color: t.colors.sub }]}>{tl('更新できませんでした　もう一度')}</Text>
    </Pressable>
  );
}

/** 送る, following the card showing. */
function CardSendButton({
  cards,
  tokens,
  ...rest
}: {
  cards: IndexStore;
  tokens: Token[];
  progress: SharedValue<number>;
  colors: TokenColor[];
  onPress: () => void;
}) {
  const index = useIndexed(cards, (i) => Math.min(i, tokens.length - 1));
  return <SendButton {...rest} index={index} coins={tokens} />;
}

/**
 * 発行・償還 (2-7): only under the JPYC the app lists, on a network JPYC EX works on (docs/JPYC_EX.md), with its
 * sheet (a window of its own, wherever it sits in the screen). While such a JPYC is among the cards the button is
 * drawn once and kept, hidden under the other cards: a swipe only shows or hides it.
 */
function JpycExButton({ cards, tokens, network }: { cards: IndexStore; tokens: Token[]; network: Network }) {
  const current = useIndexed(cards, (i) => tokens[Math.min(i, tokens.length - 1)]);
  const exOffered = jpycExOffered(current, network);
  const anyOffered = useMemo(() => tokens.some((x) => jpycExOffered(x, network)), [tokens, network]);
  const [issuing, setIssuing] = useState(false);
  // The card or the network changed under an open sheet: it is not up again when this JPYC's card comes back.
  if (issuing && !exOffered) setIssuing(false);
  if (!anyOffered) return null;
  return (
    <>
      {/* Hidden, it takes no room and is out of reach of a screen reader. */}
      <View style={[styles.issue, !exOffered && styles.gone]}>
        <Pill label={tl('発行・償還')} icon="coin" trailingIcon="chevronRight" onPress={() => setIssuing(true)} />
      </View>
      {exOffered && current ? <JpycExSheet visible={issuing} onClose={() => setIssuing(false)} token={current} /> : null}
    </>
  );
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const t = useTheme();
  const press = usePress('scale');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={styles.act}
    >
      <Animated.View style={[styles.actCircle, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }, press.animatedStyle]}>
        <Icon name={icon} size={28} color={t.colors.ink} strokeWidth={2.4} />
      </Animated.View>
      <Text style={[styles.actLabel, { color: t.colors.ink }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * 送る: the one button of colour on Home. It is made of the flowing colour
 * of the card showing, and swiping the cards fades it from one currency to
 * the next (scroll-linked). A soft light of the same colour breathes
 * around it.
 *
 * Every currency's face (its colour, the glow, the faint sign behind the arrow, the arrow's own colour) is drawn
 * once and kept; the swipe only fades one into the next on the UI thread. Nothing of it waits for the card to be
 * decided (the owner's report of 2026-12-17: the part under the cards changed late).
 */
function SendButton({
  progress,
  colors,
  coins,
  index,
  onPress,
}: {
  progress: SharedValue<number>;
  colors: TokenColor[];
  /** The currency of each card, in the order of `colors`. */
  coins: CoinToken[];
  /** The card showing: only its face's colours drift. */
  index: number;
  onPress: () => void;
}) {
  const t = useTheme();
  const press = usePress('scale');
  const { reduced } = useMotion();
  const breath = useSharedValue(0);
  const stops = useMemo(() => colors.map((_, i) => i), [colors]);
  // The ring is a mark on the background: a colour too dark for the dark one is drawn in its sign's colour there.
  const mains = useMemo(() => colors.map((c) => tokenAccent(c, t.scheme).main), [colors, t.scheme]);

  useEffect(() => {
    if (reduced) return;
    breath.set(withRepeat(withTiming(1, { duration: 1900, easing: Easing.inOut(Easing.ease) }), -1, true));
    return () => cancelAnimation(breath);
  }, [breath, reduced]);

  const halo = useAnimatedStyle(() => ({
    backgroundColor: mains.length > 1 ? interpolateColor(progress.value, stops, mains) : (mains[0] ?? 'transparent'),
    opacity: 0.14 + 0.12 * breath.value,
    transform: [{ scale: 1 + 0.07 * breath.value }],
  }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tl('送る')}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={styles.act}
    >
      <Animated.View style={[styles.sendWrap, press.animatedStyle]}>
        <Animated.View style={[styles.sendHalo, halo]} />
        {colors.length ? (
          colors.map((c, i) => <SendFace key={i} color={c} coin={coins[i]} at={i} progress={progress} active={i === index} />)
        ) : (
          <View style={styles.sendCircle}>
            <Icon name="arrowUp" size={38} color={t.colors.onAction} strokeWidth={2.6} />
          </View>
        )}
      </Animated.View>
      <Text style={[styles.actMainLabel, { color: t.colors.ink }]}>{tl('送る')}</Text>
    </Pressable>
  );
}

/**
 * One currency's face of the send button: its flowing colour, its glow, its sign faint behind the arrow, and the
 * arrow in its own colour. Shown as its card comes to the centre (scroll-linked, stackedFade). Memoised: a new card redraws
 * only the two faces whose `active` changed.
 */
const SendFace = memo(function SendFace({
  color,
  coin,
  at,
  progress,
  active,
}: {
  color: TokenColor;
  coin?: CoinToken;
  at: number;
  progress: SharedValue<number>;
  active: boolean;
}) {
  const t = useTheme();
  const flow = tokenFlow(color);
  const style = useAnimatedStyle(() => ({ opacity: stackedFade(at, progress.value) }));
  return (
    <Animated.View pointerEvents="none" style={[styles.sendCircle, styles.sendFace, { boxShadow: flowGlow(flow, t.scheme) }, style]}>
      <FlowFill flow={flow} still={!active} style={styles.sendFill} />
      {/* Faint behind the arrow: the sign of the currency whose card this is (what would be sent). */}
      {coin ? (
        <View style={styles.sendCoin}>
          <CoinWatermark token={coin} size={66} bare {...flowSign(flow, { white: 0.24, pale: 0.4, own: 0.4 })} />
        </View>
      ) : null}
      {/* A black fill gets its hairline on the dark background, as its card does. */}
      {edgeOn(t.scheme, flow.edge) ? <View pointerEvents="none" style={[styles.sendEdge, { borderColor: flow.edge }]} /> : null}
      <Icon name="arrowUp" size={38} color={flow.on} strokeWidth={2.6} />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  banner: { height: 48, paddingHorizontal: 16, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 10 },
  bannerText: { flex: 1, fontSize: 16, fontWeight: '800' },
  notice: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 10 },
  noticeText: { flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 21 },
  carousel: { marginHorizontal: -space.screen, marginBottom: -8, marginTop: -6 },
  retry: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  retryText: { fontSize: 15, fontWeight: '700' },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', paddingHorizontal: 6 },
  issue: { flexDirection: 'row', justifyContent: 'center' },
  gone: { display: 'none' },
  below: { gap: SCREEN_GAP },
  act: { alignItems: 'center', gap: 8, minWidth: 76 },
  actCircle: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  sendWrap: { width: 108, height: 108, alignItems: 'center', justifyContent: 'center' },
  sendHalo: { position: 'absolute', width: 108, height: 108, borderRadius: 54 },
  sendCircle: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center' },
  sendFace: { position: 'absolute', top: 10, left: 10 },
  sendFill: { borderRadius: 44 },
  sendCoin: { position: 'absolute' },
  sendEdge: { position: 'absolute', inset: 0, borderRadius: 44, borderWidth: 1 },
  actLabel: { fontSize: 16, fontWeight: '700' },
  actMainLabel: { fontSize: 19, fontWeight: '800' },
  sent: { height: 64, paddingHorizontal: 16, borderRadius: 32, flexDirection: 'row', alignItems: 'center', gap: 12 },
  sentIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  sentAmount: { flexShrink: 0, fontSize: 18 },
  sentWhen: { flex: 1, textAlign: 'right', fontSize: 15, fontWeight: '600' },
  more: { alignSelf: 'center', minHeight: 44, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 4 },
  moreText: { fontSize: 16, fontWeight: '800' },
});
