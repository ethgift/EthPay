import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { AppState, BackHandler, Linking, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { hashTypedData, isHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { WebViewMessageEvent, WebViewNavigation, WebViewProps } from 'react-native-webview';

import { AddressSheet, warningText } from '@/components/browser/AddressSheet';
import { BrowserBar } from '@/components/browser/BrowserBar';
import { BrowserNotice } from '@/components/browser/BrowserNotice';
import { OldWebViewNotice } from '@/components/browser/OldWebViewNotice';
import { OpenAppSheet, type OpenAppAsk } from '@/components/browser/OpenAppSheet';
import { PageMissing } from '@/components/browser/PageMissing';
import { RequestSheet, type SheetRequest } from '@/components/browser/RequestSheet';
import { TabTreePanel } from '@/components/browser/TabTreePanel';
import { WalletSheet } from '@/components/browser/WalletSheet';
import { FlowFill } from '@/components/motion/FlowFill';
import { haptic } from '@/components/motion/haptics';
import { useMotion } from '@/components/motion/useMotion';
import { useToast } from '@/components/motion/Toast';
import { Screen } from '@/components/ui';
import type { SiteRequestRaw } from '@/core/extensions/sigCheck';
import { activeAccount } from '@/core/accounts/accounts';
import { inProgress, withTakenBack } from '@/core/activity/activity';
import { opensOutside } from '@/core/browser/bookmarks';
import { downloadToast, judgeDownload, type DownloadAsk } from '@/core/browser/download';
import { askableApp, decideNav, isOpenable, refusalText, type NavDecision } from '@/core/browser/navPolicy';
import { NO_PAGE_DIALOGS, pageDialogsFor, type PageDialogs } from '@/core/browser/pageDialogs';
import { siteKey, siteName } from '@/core/browser/siteUrl';
import { COVER_LIMIT, isShownMessage, SHOWN_SCRIPT } from '@/core/browser/pageShown';
import { META_SCRIPT, nameHead, parsePageMeta, parsePageTitle, pickSiteName, tabName, TITLE_SCRIPT } from '@/core/browser/siteMeta';
import { createTitleGate } from '@/core/browser/titleGate';
import { aliveTabs, currentTab, pageMotion, siteTab, tabById, type PageMotion, type TabShift } from '@/core/browser/tabs';
import { clampRatio, priced, TokenGasTooHigh } from '@/core/chain/feeGuard';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { findNetwork, selectableNetworks, type Network, type NetworkId } from '@/core/chain/networks';
import { refused } from '@/core/chain/sendErrors';
import { worseThan, type Trial } from '@/core/chain/trial';
import { asCostlyCall, asOwnShopCall, decodeMessage, decodeTransaction, decodeTypedData, DOMAIN_ADDRESS, noLimit, typedChainId, withAddressForm, withApproveAmount, type Decoded } from '@/core/decode/decode';
import { ownPage } from '@/core/contact';
import { knownAddresses, unknownFirst } from '@/core/contacts/lookalike';
import { payeesToCheck, positionsToCheck, withCheckedPayee, withPayee, withPositionOwners } from '@/core/decode/payee';
import { injectedProvider, isRequestId, rejectScript, requestIdAtStart, resolveScript, stateScript } from '@/core/provider/injected';
import { siteWarnings } from '@/core/provider/phishing';
import { ERR, route, saltNamesOther, type Route, type SignRequest } from '@/core/provider/router';
import { MAX_PAGE_MESSAGE, pageBytesOk, pageCountOk, pageLoadOk, pageRateOk } from '@/core/provider/pageRate';
import { toPageError } from '@/core/provider/rpcErrors';
import { isNotifyAllowed, pending as stillToCome, type TimerRequest } from '@/core/provider/siteNotify';
import { monotonicNow } from '@/core/guard/clock';
import { connectedAddress, connectSite, disconnectSite, hostOf, originOf } from '@/core/provider/sites';
import { nativeToken } from '@/core/tokens/registry';
import { msg, t as tl } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { easing, loadingFlow, useTheme, type Flow } from '@/theme';
import { addressCheck } from '@/wallet/addressCheck';
import { isTried } from '@/wallet/atStake';
import { useAuthorize } from '@/wallet/AuthProvider';
import { authorizeOnScreen } from '@/wallet/authorizeContext';
import { useBrowserNoticeAgreed } from '@/wallet/browserNotice';
import { addRecent, findFavorite, getBrowserStore, getSitesStore, moveFavorite, removeFavorite, saveFavorite } from '@/wallet/browserState';
import { browserTabs, firstOpening, useBrowserTabs } from '@/wallet/browserTabs';
import { getPageClient, useNetwork } from '@/wallet/chainState';
import { CODE_READ_MS, codeAt, codeReadFor, withCode, wordsNeeded } from '@/wallet/codeRead';
import { marketCheck, tokenKinds, withTokenKinds } from '@/wallet/marketRead';
import { paidPayee } from '@/wallet/payeeRead';
import { positionOwners } from '@/wallet/positionRead';
import { useRecipientSources } from '@/wallet/knownRecipients';
import { feeUpQuestion, guardedQuote, RecipientGasTooHigh } from '@/wallet/feeQuote';
import { a11yGuard } from '@/wallet/a11yGuard';
import { mustAuthorize, type ConfirmProof } from '@/wallet/humanCheck';
import { confirmation, recordSigned, signerPrompt, type SheetSaid, type SheetSaw } from '@/wallet/requestFlow';
import { lockCount, lockedNow } from '@/wallet/lockSignal';
import { openOutside } from '@/wallet/openOutside';
import { askExactTimes, exactTimes } from '@/wallet/phoneNotice';
import { setSiteOpener, siteNoticesHeld, useHoldSiteNotices, useSiteNoticesHeld } from '@/wallet/siteNotice';
import { blockSite, MAX_WAITING, MAX_WAITING_IN_TAB, siteApproved, siteBlocked, siteMayAsk, siteRefused, siteSheetGone, TOO_MANY_WAITING, unblockSite, useSiteBlocked } from '@/wallet/siteAsks';
import { answerSiteNotify, notifyTurnedDown, settleNotify, turnDownNotify } from '@/wallet/siteNotifyFlow';
import { allowSite, forbidSite, getNotifySitesStore, getSiteTimersStore, mayOpenFromNotice, pruneSiteTimers, rescheduleSiteTimers } from '@/wallet/siteNotifyState';
import { tryCall } from '@/wallet/trial';
import { saveErrorText, trySave } from '@/wallet/trySave';
import { cancelWaitingWhere, deliveryUnknown, NotSent, submitTx, useActivity } from '@/wallet/txActivity';
import { askedOverNotices, setBrowserOpener } from '@/wallet/txNotice';
import { getSiteMeta, refreshSiteIcon, rememberSiteName } from '@/wallet/siteMetaState';
import { callsUnlistedOwnShop, ownShopReadWanted } from '@/wallet/unlistedShop';
import { useWallet } from '@/wallet/WalletProvider';

/** Asked before connecting a site while the strict guard is on (accessibility-secrets.md §2). */
const CONNECT_PROMPT = msg('このサイトとつなぎます。');
/** A request approved before has failed, while the next one is on the sheet (audit A4-J197). */
const EARLIER_FAILED = msg('前の依頼は、できませんでした');

/** The address the patched WebView puts on its own word that it has no bridge (no page's message can carry it). */
const NO_BRIDGE = 'ethpay:no-bridge';
/** A site asked for a signature (D35) or a transaction (A4-L44) for another network; it was refused before anything was shown. */
const CHAIN_MISMATCH_TEXT = msg('ネットワークのちがう依頼を、ことわりました');
/** A site asked for an allowance with coin besides; it was refused before anything was shown (D42). */
const COIN_WITH_ALLOWANCE_TEXT = msg('お金を付けた許可の依頼を、ことわりました');
/** How long a load on another site may stay unfinished before the tab is shown where it was again (audit M5). */
const PENDING_MS = 15_000;

/**
 * The registrable domain of a loaded page, with a port other than the scheme's own, as the screen names the site (the
 * pause, the block's toast, what the address button says to a screen reader); '' for none (siteName). What stops a
 * site (siteKey) covers this name, its other names and its other ports (audit A2-L14, A3-L8).
 */
const siteDomain = siteName;

/** Whether two origins are one site for what stops it asking (siteKey: the registrable domain; audit A2-L14, A3-L8). */
const sameSite = (a: string, b: string) => siteKey(a) === siteKey(b);

const NO_BRIDGE_TEXT = msg('この端末の WebView が古いため、サイトとつなげません。Play ストアで Android System WebView を更新してください');
/** A page sent a request under the id of one still waiting (audit L5). */
const DUPLICATE = { code: -32600, message: 'A request with this id is already waiting.' };

type WebViewHandle = { goBack(): void; reload(): void; injectJavaScript(code: string): void };
type WebViewComponent = React.ComponentType<WebViewProps & { ref?: React.Ref<WebViewHandle> }>;

/**
 * Loaded guarded: a build without the native module (older dev
 * builds, the web preview) must still start; it just cannot open pages.
 * The cast is because react-native-webview's class typing collapses to
 * `never` with this React/TS version (WebViewProps & undefined).
 */
function loadWebView(): WebViewComponent | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- guarded, see above
    return require('react-native-webview').default as WebViewComponent;
  } catch {
    return null;
  }
}
const WebView = loadWebView();

/** What the screen can ask of one tab's page. */
type PageHandle = {
  goBack(): void;
  reload(): void;
  inject(code: string): void;
  /**
   * Open an address in this tab. True when its page was made anew for that: nothing is left of the one before it.
   * `byPage`: the page in view asked for it, by a link in it.
   */
  load(url: string, byPage?: boolean): boolean;
  /** The address of the document the page holds: its last commit (iOS: since D115's patch); null where none is known. */
  doc(): string | null;
};

type Pending = {
  /**
   * The app's own number for this request (audit L5): what the sheet, its fee and the swipe are matched by. A page
   * chooses `id`, and could send two requests under one.
   */
  n: number;
  id: string;
  /** The tab whose page asked. */
  tab: string;
  /**
   * What the request was checked against (audit R2-I2): for a signature or a transaction, the account the site was
   * connected to; for a connection, the account in use; and the network. It is approved only while these still
   * hold, and signed with that account, never another.
   */
  account?: { id: string; address: Address };
  networkId?: NetworkId;
  origin: string;
  /** The origin the tab was on when the request was put in line (audit A2-L14; see next()). */
  tabOrigin?: string;
  route: Extract<Route, { type: 'connect' } | { type: 'switch-chain' } | { type: 'sign' } | { type: 'site-notify' }>;
  sheet: SheetRequest;
  /** With a request to notify: the page that asked, and the timers it asked for at the same time, if any. */
  page?: string;
  timers?: TimerRequest | null;
  tx?: TxRequest;
  decoded?: Decoded;
  /** When its fee was worked out: an old one is looked at again before the signature (submitTx, audits A4-J175, A4-J194). */
  quotedAt?: { boot: string; ms: number };
  /** Asks the chain what `decoded` waits for (whose a position is, who is paid), and gives the call read with it. */
  askChain?: () => Promise<Decoded>;
  /**
   * What the owner last said yes to of what it would take, where it came up again instead of being signed (lookAgain; the
   * owner's decision D8 of 2026-12-24).
   */
  agreed?: Extract<Trial, { kind: 'seen' }>;
};

/**
 * A transaction's sheet with the call as it is read now. One whose amounts are not all in its data is to be tried, and
 * its swipe waits for that (`trial` null; the owner's decision D8 of 2026-12-24); what was tried already stays, as the
 * transaction is the same. One that proves to be a plain send needs none, and its swipe waits for none.
 */
const readAs = (sheet: Extract<SheetRequest, { kind: 'sign' }>, decoded: Decoded) => ({ ...sheet, decoded, trial: isTried(decoded) ? (sheet.trial ?? null) : undefined });

/**
 * What trying a request's transaction on its network shows (wallet/trial). That never fails, and is there within
 * seconds; caught all the same, as the swipe waits for it, and after the swipe every later request does.
 */
const tried = async (p: Pending): Promise<Trial> => {
  const on = p.networkId ? findNetwork(p.networkId) : null;
  try {
    return p.tx && on ? await tryCall(on, p.tx) : { kind: 'unknown' };
  } catch {
    return { kind: 'unknown' };
  }
};

/** What the owner has said yes to of what a request would take: what its sheet says (`was`), or else the last one of it that could say. */
const agreedTo = (p: Pending, was: Trial) => (was.kind === 'seen' ? was : p.agreed);
/**
 * Whether what trying it shows now is worse than what the owner has said yes to (worseThan). What leaves is held to the
 * last sheet that said an amount, also where the one after it could not: else a node that answers now and then had the
 * owner swipe, and enter their PIN, for the same thing again and again. No amount now either, as on that sheet, is no
 * worse: the owner has said yes to that too.
 */
const worseNow = (p: Pending, was: Trial, sees: Trial) => worseThan((sees.kind === 'seen' && agreedTo(p, was)) || was, sees);

/** What a page is told where the owner said yes, or need not be asked, and it did not work. */
const NOT_DONE = { code: -32603, message: 'EthPay could not complete the request.' };

/** The document that made a request: the random part of its id (core/provider/injected). */
const documentOf = (id: string) => id.split(':')[0];
/** Stands for the document of a page whose process has ended, until another speaks: no request is of it. */
const NO_DOCUMENT = 'none';
/**
 * Has the page say which document it is (audit A4-J202): a question the app answers itself, under the id no request of
 * the provider's has (it counts from 1), so nothing in the page hears the answer. Asked when a page was shown or loaded
 * while a request of its tab waits: a page made anew may ask nothing by itself.
 */
const WHICH_DOCUMENT = `window.__ethpay && window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'request', id: window.__ethpay.sid + ':0', method: 'eth_chainId', params: [] })); true;`;

/** The page a tab starts on when nothing else was asked for. */
const START = 'https://www.google.com';

/**
 * 3-1 ブラウザ: sites in WebViews with EthPay's provider in them, over one
 * bar at the bottom (BrowserBar) so the page gets the rest of the screen.
 * Pages are tabs in a tree of two levels (core/browser/tabs): opening this
 * screen with an address starts a tree, a link that opens a new tab adds a
 * child to it, and the bar's tabs button shows the tree (TabTreePanel).
 * A few tabs keep their page loaded; the others load again when shown.
 * A link that moves on within its tab just loads; a link that opens a new
 * tab is shown as one: the new page slides in from the right over the
 * old one, which steps back (and comes forward again when "back" closes
 * the new tab). While a page loads, greys drift over it in place of the
 * white of an empty page (pageShown); there is no spinner.
 *
 * The page's address is one tap away (AddressSheet), its site standing out
 * in it; when it looks off (plain http, lookalike names) the bar's address
 * button turns red and a red line says why. Every request that touches the
 * wallet opens a sheet that names the site; nothing is signed without the
 * swipe and Face ID / PIN. Only the tab in front can ask for that: a page
 * in a tab that is not showing is refused.
 *
 * A site can also ask to notify (docs/SITE_NOTIFY.md): the phone's
 * notification at times it names, and a notice on the app's screen while
 * its page is not the one in front. The owner allows that per site, once.
 */
export default function WebRoute() {
  const agreed = useBrowserNoticeAgreed();
  const router = useRouter();
  // Every way in that does not pass the browser's home (a link read from a QR code, a link in the history, a
  // token's site) ends here: until the notice of the home has been agreed to once, it stands in place of the
  // browser (the owner's decision of 2026-12-17). No page is loaded and no tab is opened behind it; the address this
  // screen was opened with is opened once it is agreed to.
  if (!agreed) {
    return (
      <Screen title={tl('ブラウザ')} back onBack={() => router.back()} scroll>
        <BrowserNotice />
      </Screen>
    );
  }
  return <WebScreen />;
}

/** The browser itself. Exported for the tests, which draw it without the notice before it. */
export function WebScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [screenHeight, setScreenHeight] = useState(0);
  const toast = useToast();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const params = useLocalSearchParams<{ url?: string; tree?: string; open?: string }>();
  /** isOpenable, saying so when it is not: for what the owner asked for, never for what a page does (onOpenWindow). */
  const openable = (to: string): boolean => {
    if (isOpenable(to)) return true;
    toast.show(tl(refusalText(to)));
    return false;
  };
  const tabs = useBrowserTabs();
  const activity = useActivity();
  // The tabs change outside the drawing of this screen: an address it was opened with becomes a tab once it is up.
  const [ready, setReady] = useState(false);
  // What this screen was asked for last: at its opening, or later by a link on a screen over it (onGiven, below).
  const opening = `${params.open ?? ''} ${params.url ?? ''}`;
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (opened.current !== null) return;
    opened.current = opening;
    // Made again with the same params (the language changed: Android makes the screens again), the tab is already open.
    const to = params.url && firstOpening(params.open) ? params.url : null;
    if (to && isOpenable(to)) browserTabs.openRoot(to);
    else {
      // The page from before comes up in its place: said, so that it is not taken for the one asked for (audit A4-I3).
      if (to) toast.show(tl(refusalText(to)));
      if (!currentTab(browserTabs.get())) browserTabs.openRoot(START);
    }
    setReady(true);
  }, [opening, params.url, params.open, toast]);

  const tab = ready ? currentTab(tabs) : null;
  const url = tab?.url ?? '';
  // The name the tab tree gives this tab, for the head of the address sheet (owner, 2026-12-17). Read as the screen is
  // drawn, as when the sheet opens.
  const site = originOf(url);
  const named = tabName(tab?.title, site ? getSiteMeta(site)?.name : null, url);
  const pages = useRef(new Map<string, PageHandle>());
  // Which tabs can go back within their own page.
  const [backs, setBacks] = useState<Record<string, boolean>>({});
  // The tabs whose page is kept loaded, in the order they were first shown here.
  const [kept, setKept] = useState<string[]>([]);
  const alive = ready ? aliveTabs(kept, tabs) : kept;
  if (alive.length !== kept.length || alive.some((id, i) => id !== kept[i])) setKept(alive);
  const [network, setNetwork] = useNetwork();
  // Whom the question after the swipe names first (audit A4-C280).
  const sources = useRecipientSources();
  const sites = useJsonStore(getSitesStore());
  const notifySites = useJsonStore(getNotifySitesStore());
  const allTimers = useJsonStore(getSiteTimersStore());
  const browser = useJsonStore(getBrowserStore());
  const queue = useRef<Pending[]>([]);
  // The request on the sheet. Kept in a ref as well, set at once: two requests that arrive before the screen is
  // drawn again must not both find the sheet free (one would be lost, and the other swapped in under the owner's
  // finger; audit L5, L25).
  const [current, setCurrentState] = useState<Pending | null>(null);
  const shown = useRef<Pending | null>(null);
  const setCurrent = (p: Pending | null) => {
    shown.current = p;
    setCurrentState(p);
  };
  // Between a swipe and its end (the PIN, the signing) the sheet is down, but the next request waits for it.
  const settling = useRef(false);
  // The same, as state: no site's notice is shown then either, over Face ID / the PIN (audit A2-L44, as over the
  // sheet: L27). Held from the sheet's coming up to the last answer, so it does not lapse as the sheet goes down.
  const [settlingNow, setSettlingNow] = useState(false);
  // The browser going with a request still up (it is closed, or the wallet locks): what was held is dropped (D109).
  useHoldSiteNotices(settlingNow || current !== null, { dropAtUnmount: true });
  // The transaction the owner has said yes to that is yet to be tried once more (lookAgain, D8): it may come up again, so
  // it counts as waiting, and a page made anew at the PIN is asked which document it is (audit A4-J202).
  const mayComeBack = useRef<Pending | null>(null);
  /** The app's numbers for requests (Pending.n). */
  const seq = useRef(0);
  // The accounts and the network as last drawn, for what is checked after a wait (a PIN, audit R2-I2).
  const now = useRef({ accounts: wallet.accounts, network: network.id });
  useEffect(() => {
    now.current = { accounts: wallet.accounts, network: network.id };
  });
  // A site whose questions were just stopped for a while (audit M17): the owner is offered to block it, until the
  // pause is over.
  const [paused, setPaused] = useState<{ site: string; minutes: number } | null>(null);
  useEffect(() => {
    if (!paused) return;
    const id = setTimeout(() => setPaused(null), paused.minutes * 60_000);
    return () => clearTimeout(id);
  }, [paused]);
  const [sheet, setSheet] = useState<'wallet' | 'address' | null>(null);
  // This phone's WebView cannot let a site reach the wallet (D60).
  const [noBridge, setNoBridge] = useState(false);
  // Whether the phone would show a site's timers late (phoneNotice: exactTimes), as the wallet sheet says it.
  const [late, setLate] = useState(false);
  // When the wallet sheet was opened: what it counts as still to come is as of then. The timers shown lately are kept
  // too (siteNotifyState: TAP_WINDOW), and were counted with them (audit A4-I94).
  const [walletAt, setWalletAt] = useState(0);
  const openWallet = () => {
    setWalletAt(Date.now());
    try {
      pruneSiteTimers();
    } catch {
      // Not put away (the phone is full): the sheet opens all the same, and counts only those still to come (A4-J208).
    }
    void exactTimes().then((x) => setLate(x === 'no'));
    setSheet('wallet');
  };
  const [tree, setTree] = useState(params.tree === '1');
  // Asked for something else while it was open (onGiven): no sheet of the page before it stays up.
  const [askedFor, setAskedFor] = useState(opening);
  if (askedFor !== opening) {
    setAskedFor(opening);
    setSheet(null);
    setTree(false);
  }
  // A new tab sliding in over the page it came from, or that page coming forward again.
  const [shift, setShift] = useState<TabShift | null>(null);
  const settled = useCallback(() => setShift(null), []);
  // Another tab came to the front meanwhile: nothing is left to finish.
  if (shift && ready && shift.to !== tab?.id) setShift(null);

  // The last tab was closed: there is nothing to show here.
  const left = useRef(false);
  useEffect(() => {
    if (!ready || tab || left.current) return;
    left.current = true;
    router.back();
  }, [ready, router, tab]);

  const origin = originOf(url) ?? '';
  const host = hostOf(url);
  const blockedHere = useSiteBlocked(origin);
  const connected = connectedAddress(sites, origin);
  const warnings = siteWarnings(url);
  /** 「ブラウザを終了」: back to where the browser was opened from. The tabs stay open until the app is closed. */
  const quit = () => {
    setSheet(null);
    setTree(false);
    router.back();
  };
  // The account that answers this page: the one the site was allowed to see, so what the page
  // shows and what signs are always the same account. Not connected yet: the one in use.
  const siteAccount = connected ? (wallet.accounts.accounts.find((a) => a.address.toLowerCase() === connected.toLowerCase()) ?? null) : null;
  const account = siteAccount ?? activeAccount(wallet.accounts);
  const connectedGone = !!connected && !siteAccount;

  const js = (tabId: string, code: string) => pages.current.get(tabId)?.inject(code);
  const resolve = (tabId: string, id: string, v: unknown) => js(tabId, resolveScript(id, v));
  const reject = (tabId: string, id: string, e: { code: number; message: string; data?: string }) => js(tabId, rejectScript(id, e.code, e.message, e.data));

  // Keep every loaded page's view of the chain and of its own site's account in step with the app.
  useEffect(() => {
    for (const [id, page] of pages.current) {
      const at = tabById(browserTabs.get(), id);
      if (!at) continue;
      // The site of the document it holds, not of the tab, which waits for a load to end (audit A2-L20).
      const site = originOf(page.doc() ?? at.url) ?? '';
      const c = connectedAddress(sites, site);
      // Only into a page of that site: the tab may already hold the next site's page (audit A2-L24).
      page.inject(stateScript(network.chain.id, c ? [c] : [], site));
    }
  }, [network.chain.id, sites]);

  /** Back within the page; a tab that a link opened and that has nowhere to go back to closes, onto the tab before it. */
  const canGoBack = !!tab && (!!backs[tab.id] || tab.parent !== null);
  const goBack = useCallback((): boolean => {
    const at = currentTab(browserTabs.get());
    if (!at) return false;
    if (backs[at.id]) {
      pages.current.get(at.id)?.goBack();
      return true;
    }
    if (at.parent !== null) {
      browserTabs.close(at.id);
      const to = browserTabs.get().current;
      if (to) setShift({ kind: 'return', to });
      return true;
    }
    return false;
  }, [backs]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', goBack);
      return () => sub.remove();
    }, [goBack]),
  );

  // While the browser is the screen in view, a tapped notice of a finished transaction opens the wallet sheet at
  // its history, not the history screen. Not while a request waits for an answer, on its sheet or at its PIN
  // (audit A4-C318), and not for a transaction of another account or network than the sheet shows.
  const noticeOpener = useRef<Parameters<typeof setBrowserOpener>[0]>(null);
  useEffect(() => {
    noticeOpener.current = {
      can: (r) => (current || settling.current ? 'busy' : account && r.network === network.id && r.from.toLowerCase() === account.address.toLowerCase() ? 'yes' : 'no'),
      show: openWallet,
    };
  });
  useFocusEffect(
    useCallback(() => {
      setBrowserOpener({ can: (r) => noticeOpener.current?.can(r) ?? 'no', show: (r) => noticeOpener.current?.show(r) });
      return () => setBrowserOpener(null);
    }, []),
  );

  /** A page asked to open another app; asked about only for mail and phone (D61). */
  const [openApp, setOpenApp] = useState<OpenAppAsk | null>(null);
  // Whether this screen is the one in view (another screen can lie over it).
  const focused = useRef(false);
  /**
   * The same, for drawing (D119, audit A2-L39): while another wallet screen lies over the browser (a history opened from
   * a transaction's notice), a site's request (connect, switch, sign, send) waits, its sheet not drawn over that
   * screen; one up goes down, and comes back once the browser is in view again. An ask to open another app is
   * dropped, then and later. Another app in front (EthPay behind) changes nothing here.
   */
  const [inView, setInView] = useState(true);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setInView(true);
      return () => {
        focused.current = false;
        setInView(false);
        setOpenApp(null);
      };
    }, []),
  );
  // Whether this screen is there at all: closed, or gone as the wallet locks, it shows no sheet any more (lookAgain).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A site's notice, or its notification on the phone, was tapped: its page comes to the front. Not while a
  // request waits for an answer.
  const busy = useRef(false);
  useEffect(() => {
    busy.current = !!current;
  });
  useEffect(() => {
    setSiteOpener('browser', {
      busy: () => busy.current,
      show: ({ url: to, tab: id }) => {
        // A site whose leave to notify was taken back since: its notice opens nothing (audit L24).
        if (!mayOpenFromNotice(to)) return;
        setSheet(null);
        setTree(false);
        const now = browserTabs.get();
        const at = tabById(now, id ?? null) ?? siteTab(now, to);
        if (at) browserTabs.select(at.id);
        else if (isOpenable(to)) browserTabs.openRoot(to);
        else return;
        if (!focused.current) router.dismissTo('/web');
      },
    });
    return () => setSiteOpener('browser', null);
  }, [router]);

  /**
   * The sheet as drawn: a site's signature or transaction says which account signs, and when that is not the one in
   * use (audit R2-L5). Read as the accounts are now.
   */
  const sheetOf = (p: Pending): SheetRequest => {
    const a = p.sheet.kind === 'sign' && p.account ? wallet.accounts.accounts.find((x) => x.id === p.account?.id) : undefined;
    if (p.sheet.kind !== 'sign' || !a) return p.sheet;
    const using = activeAccount(wallet.accounts);
    return { ...p.sheet, signer: { name: a.name, address: a.address, icon: a.icon, color: a.color, inUse: using && using.id !== a.id ? using.name : undefined } };
  };
  /** The wallet's account this site is connected to now (from the stores as they are, after a PIN too), or null. */
  const siteSigner = (site: string) => {
    const c = connectedAddress(getSitesStore().get(), site);
    return c ? (now.current.accounts.accounts.find((a) => a.address.toLowerCase() === c.toLowerCase()) ?? null) : null;
  };
  /**
   * Whether what a request was checked against still holds (audit R2-I2): a signature's or a transaction's site is
   * connected to the same account, on the same network; a connection's account is still the one in use.
   */
  const stillHolds = (p: Pending): boolean => {
    if (!p.account) return true;
    if (p.sheet.kind === 'connect') return activeAccount(now.current.accounts)?.id === p.account.id;
    const signer = siteSigner(p.origin);
    return !!signer && signer.id === p.account.id && signer.address === p.account.address && p.networkId === now.current.network;
  };
  /** The origin of the page a tab is on now, '' for none. */
  const tabAt = (id: string) => originOf(tabById(browserTabs.get(), id)?.url ?? '') ?? '';
  /**
   * Whether the page that asked has left its tab (audit A2-L14): the tab is now on an origin other than the one that
   * asked, and other than the one it was on when the request was put in line. approve() would refuse such a request.
   * A page that asks before the tab has taken its load in (the tab still on the page before) is not taken for gone.
   */
  const pageLeft = (p: Pending): boolean => {
    const at = tabAt(p.tab);
    return at !== p.origin && at !== p.tabOrigin;
  };
  // The document each site showed last in each tab: by tab, then origin (NO_DOCUMENT: it ended, and none has come since).
  const documents = useRef(new Map<string, Map<string, string>>());
  /**
   * Whether the page that asked is gone though its tab is on the same site (audit A4-J202): it was loaded anew, or the
   * tab went to another page of the site. Told by the document that speaks there now, so not by a pushState, which keeps
   * it. Its answer would reach nobody (audit A2-L24), and the page there now asks for itself.
   */
  const documentGone = (p: Pick<Pending, 'tab' | 'origin' | 'id'>): boolean => {
    const here = documents.current.get(p.tab)?.get(p.origin);
    return !!here && here !== documentOf(p.id);
  };
  /**
   * What a request that waited is answered with where the owner said yes to the same one before it: its site is
   * connected to the account in use by now, or the network it asks for is the one in use (audit A4-I188: a button
   * pressed twice, or a page that asks in two ways at once, brought a second sheet that asked the same). Null: it is
   * asked. After a no, the second one is.
   */
  const alreadyYes = (p: Pending): { value: unknown } | null => {
    if (p.sheet.kind === 'connect') {
      const signer = siteSigner(p.origin);
      return signer && signer.id === p.account?.id ? { value: [signer.address] } : null;
    }
    return p.sheet.kind === 'switch-chain' && p.sheet.to.id === now.current.network ? { value: null } : null;
  };
  const next = () => {
    settling.current = false;
    mayComeBack.current = null;
    setSettlingNow(false);
    let n = queue.current.shift() ?? null;
    // A request waits for its turn; if its tab is no longer the one in front, it is refused, not shown. So is a
    // site's ask to notify that waited behind one the owner just turned down (audit L25).
    // And one whose account or network changed while it waited (audit R2-I2), or whose page has left its tab (A2-L14).
    for (; n; n = queue.current.shift() ?? null) {
      if (n.tab !== browserTabs.get().current || (n.sheet.kind === 'notify' && notifyTurnedDown(n.origin)) || !stillHolds(n) || pageLeft(n)) {
        reject(n.tab, n.id, ERR.rejected);
        continue;
      }
      const yes = alreadyYes(n);
      if (!yes) break;
      resolve(n.tab, n.id, yes.value);
    }
    setCurrent(n);
  };
  /**
   * A request the owner said yes to has failed. Said of the earlier one where another is on the sheet, or at its PIN, by
   * now: it must not read as that one's (audit A4-J197).
   */
  const sayFailed = () => toast.show(shown.current || settling.current ? tl(EARLIER_FAILED) : tl('できませんでした'));
  /** The sheet goes down while an approval finishes (PIN, signing); the next request waits for next(). */
  const hideForNow = () => {
    settling.current = true;
    setSettlingNow(true);
    setCurrent(null);
  };
  // Transactions whose contract is being asked about before they are put in line (audit L17). They count as waiting.
  const looking = useRef<{ tab: string; id: string; origin: string }[]>([]);
  /** The requests of a tab that wait for the owner, the one on the sheet among them. */
  const lineOf = (tab: string) => [shown.current, mayComeBack.current, ...queue.current, ...looking.current].flatMap((x) => (x?.tab === tab ? [x] : []));
  /** Whether a request of this tab with this page id is already waiting or on the sheet (audit L5). */
  const waiting = (tab: string, id: string) => lineOf(tab).some((x) => x.id === id);
  /**
   * Whether this tab has as many requests waiting as it may: of this site, by its registrable domain (siteKey; audit
   * M17, A2-L14, A3-L8), or of all sites together (A2-L14).
   */
  const lineFull = (tab: string, origin: string) => {
    const line = lineOf(tab);
    return line.length >= MAX_WAITING_IN_TAB || line.filter((x) => sameSite(x.origin, origin)).length >= MAX_WAITING;
  };
  /** Puts a request in line for the sheet, with the app's number for it (0: refused, its id is already waiting). */
  const enqueue = (p: Omit<Pending, 'n'>): number => {
    // Checked again here: a request may have waited for an answer (notify) since it was first checked.
    if (waiting(p.tab, p.id)) {
      reject(p.tab, p.id, DUPLICATE);
      return 0;
    }
    // A site the owner keeps saying no to, or blocked, is told no without a sheet; and only a few of its requests
    // wait at once (audit M17).
    if (!siteMayAsk(p.origin)) {
      reject(p.tab, p.id, ERR.rejected);
      return 0;
    }
    if (lineFull(p.tab, p.origin)) {
      reject(p.tab, p.id, TOO_MANY_WAITING);
      return 0;
    }
    // Its page was made anew while its contract was asked about.
    if (documentGone(p)) {
      reject(p.tab, p.id, ERR.rejected);
      return 0;
    }
    const n = ++seq.current;
    queue.current.push({ ...p, n, tabOrigin: tabAt(p.tab) });
    if (!shown.current && !settling.current) next();
    return n;
  };
  /**
   * What a page that has gone from the tab asked, and the owner has not said yes to, goes with it, from the line and from
   * the sheet, so that the same thing is not asked, or paid, twice (audit A4-J202). Nobody said no: it is not counted as
   * one, but for a site whose sheets keep going like that (siteSheetGone, audit A4-J207). What only waited counts for
   * nothing, nor does a sheet that another screen covers.
   */
  const dropWithPage = (tabId: string) => {
    const gone = (x: Pending) => x.tab === tabId && documentGone(x);
    const left = queue.current.filter(gone);
    queue.current = queue.current.filter((x) => !gone(x));
    for (const x of left) reject(x.tab, x.id, ERR.rejected);
    const p = shown.current;
    // (Its yes to notices was given already where the sheet has gone on to the phone's exact times.)
    if (p && gone(p) && p.sheet.kind !== 'exact-times') {
      reject(p.tab, p.id, ERR.rejected);
      if (focused.current) pauseSite(p.origin, siteSheetGone(p.origin));
      next();
    }
  };
  /** A document of `origin` spoke in the tab: the one before it is gone. */
  const documentSpoke = (tabId: string, origin: string, id: string) => {
    const inTab = documents.current.get(tabId) ?? new Map<string, string>();
    if (inTab.get(origin) === documentOf(id)) return;
    documents.current.set(tabId, inTab.set(origin, documentOf(id)));
    dropWithPage(tabId);
  };
  /** See WHICH_DOCUMENT. */
  const askDocument = (tabId: string) => {
    if (lineOf(tabId).length) js(tabId, WHICH_DOCUMENT);
  };
  /**
   * A transaction's fee has been worked out: it goes to that request (by the app's number), on the sheet or waiting. With
   * the gas known, a take-back that would use far more than one does is read as an ordinary call (audit A4-I24), and
   * from then on is one to be tried (readAs).
   */
  const setFee = (n: number, fee: FeeQuote) => {
    const quotedAt = monotonicNow();
    const withFee = (x: Pending): Pending => {
      if (x.sheet.kind !== 'sign') return x;
      const decoded = asCostlyCall(x.sheet.decoded, fee.gas);
      return { ...x, decoded, quotedAt, sheet: { ...readAs(x.sheet, decoded), fee, feeFailed: false, feeWhy: undefined } };
    };
    queue.current = queue.current.map((x) => (x.n === n ? withFee(x) : x));
    if (shown.current?.n === n) setCurrent(withFee(shown.current));
  };
  /**
   * No fee could be worked out for that request (by the app's number): its row says so, where it said 「見積もっています」
   * for as long as the sheet was up (found 2026-12-17), and a tap on it asks again. Still no fee, so still no swipe.
   * `why`, where it is known, stands there instead of 「見積もれませんでした」 (audit A4-J197).
   */
  const setFeeFailed = (n: number, failed: boolean, why?: string) => {
    const mark = (x: Pending): Pending => (x.sheet.kind === 'sign' ? { ...x, sheet: { ...x.sheet, feeFailed: failed, feeWhy: why } } : x);
    queue.current = queue.current.map((x) => (x.n === n ? mark(x) : x));
    if (shown.current?.n === n) setCurrent(mark(shown.current));
  };
  /**
   * Works out a transaction's fee for the request numbered `n`; a failure is said on its own row, with its reason, and
   * so never over another request's sheet (audits A4-J177, A4-J197).
   */
  const quoteFee = (n: number, on: Network, tx: TxRequest) => {
    guardedQuote(on, tx).then(
      (fee) => setFee(n, fee),
      (e) => {
        // A plain send to a recipient that would use more gas than the ceiling (audit A3-L6, D168), or a token that
        // needs more than a transfer may (audit A4-M10): no fee, so it is never signed; the owner is told why. That it
        // would fail is only said when the chain said so: an RPC that did not answer says nothing of it, and the row
        // is enough (audit A4, C301).
        const why =
          e instanceof RecipientGasTooHigh
            ? tl('この相手は受け取る時に多くの手数料を使うため、送れません。')
            : e instanceof TokenGasTooHigh
              ? tl('このトークンは送る時に多くの手数料を使うため、送れません。')
              : refused(e)
                ? tl('この操作は失敗しそうです')
                : undefined;
        setFeeFailed(n, true, why);
      },
    );
  };
  /**
   * A tap on 「見積もれませんでした」: the request on the sheet is estimated again, on the network it was asked on. Where nobody
   * answered what the app asked about it, that is asked again too, and its swipe waits for it (audit A4-J179). So is one
   * tried again that no node could try, or that would have failed: what kept the fee away may be over (D8).
   */
  const retryFee = () => {
    const p = shown.current;
    const on = p?.networkId ? findNetwork(p.networkId) : null;
    if (!p || !p.tx || !on || p.sheet.kind !== 'sign' || !p.sheet.feeFailed) return;
    const { n, askChain, sheet } = p;
    const again = !!askChain && !sheet.reading && 'silent' in sheet.decoded && !!sheet.decoded.silent;
    setCurrent({ ...p, sheet: { ...sheet, reading: again || sheet.reading, trial: sheet.trial && sheet.trial.kind !== 'seen' ? null : sheet.trial } });
    setFeeFailed(n, false);
    quoteFee(n, on, p.tx);
    if (again) void askChain().then((decoded) => setDecoded(n, decoded));
  };
  /**
   * What the chain says of a transaction's target has come (audit A2-M4): that request (by the app's number), on the
   * sheet or waiting, is read with it, and its swipe waits for it no more. One change: no sheet is drawn with the old
   * reading and a swipe that takes a finger.
   */
  const setDecoded = (n: number, decoded: Decoded) => {
    const read = (x: Pending): Pending => (x.sheet.kind === 'sign' ? { ...x, decoded, sheet: { ...readAs(x.sheet, decoded), reading: false } } : x);
    queue.current = queue.current.map((x) => (x.n === n ? read(x) : x));
    if (shown.current?.n === n) setCurrent(read(shown.current));
  };
  /**
   * What trying a transaction showed: it goes to that request (by the app's number), while its sheet is up and waits for
   * it. One that comes after the sheet has gone on to another request, or for a call that proved to be a plain send, is
   * dropped.
   */
  const setTrial = (n: number, trial: Trial) => {
    const p = shown.current;
    if (p?.n === n && p.sheet.kind === 'sign' && p.sheet.trial === null) setCurrent({ ...p, sheet: { ...p.sheet, trial } });
  };
  /**
   * The transaction on the sheet that is yet to be tried (readAs), by the app's number; 0 for none. It is tried as its
   * sheet comes up, not while it waits in line or another screen covers the browser: what was tried minutes ago, before
   * the one in front of it went out, says little (the owner's decision D8 of 2026-12-24).
   */
  const untried = inView && current?.sheet.kind === 'sign' && current.sheet.trial === null ? current.n : 0;
  const tryIt = useEffectEvent((n: number) => {
    const p = shown.current;
    if (p?.n === n) void tried(p).then((trial) => setTrial(n, trial));
  });
  useEffect(() => {
    if (untried) tryIt(untried);
  }, [untried]);

  /**
   * Every request of this site still in line (that `only` picks) is told no (audit M17, R2-I2). `whole`: of every
   * origin under its registrable domain, any port (siteKey: a pause, a block; A2-L14, A3-L8), not only this one (a
   * connection's).
   */
  const dropWaitingOf = (site: string, only: (x: Pending) => boolean = () => true, whole = false) => {
    const gone = queue.current.filter((x) => (whole ? sameSite(x.origin, site) : x.origin === site) && only(x));
    queue.current = queue.current.filter((x) => !gone.includes(x));
    for (const x of gone) reject(x.tab, x.id, ERR.rejected);
  };
  /**
   * Every request of this site, on the sheet or in line, is told no (a block; another account for it, R2-I2), and what
   * the owner approved for it and still waits is taken back (audit C287). Gives how many of those there were. One that is
   * being tried once more after its yes (D8) is told no as soon as that is over, and not signed (lookAgain).
   */
  const dropAllOf = (site: string, whole = false): number => {
    dropWaitingOf(site, undefined, whole);
    const its = (from: string) => (whole ? sameSite(from, site) : from === site);
    if (mayComeBack.current && its(mayComeBack.current.origin)) mayComeBack.current = null;
    const p = shown.current;
    if (p && its(p.origin)) {
      reject(p.tab, p.id, ERR.rejected);
      next();
    }
    return cancelWaitingWhere((w) => w.origin !== null && its(w.origin));
  };
  const say = (main: string | null, takenBack: number) => {
    const text = withTakenBack(main, takenBack);
    if (text) toast.show(text);
  };
  /**
   * The owner lets a site go. What it asked while connected is told no, and what waits for it is taken back (audits
   * R2-I2, C287), also when the rest cannot be written: then the site stays connected, and why is said (audit A4-J208).
   */
  const letGo = (site: string) => {
    const takenBack = dropAllOf(site);
    try {
      getSitesStore().update((l) => disconnectSite(l, site));
    } catch (e) {
      return say(saveErrorText(e), takenBack);
    }
    say(tl('接続を外しました'), takenBack);
  };
  // The address a site was allowed to see is no longer in this wallet: what it asked with that address is told no, and
  // the site is no longer connected (audit R2-I2). Where that cannot be written (the phone is full), the page is shown
  // all the same, nothing is signed for the site, and it is written once there is room: tried again whenever the app
  // comes back to the front, or the browser to this site (audit A4-J208).
  const onGone = useEffectEvent((site: string) => {
    say(null, dropAllOf(site));
    try {
      getSitesStore().update((l) => disconnectSite(l, site));
    } catch {
      // See above. The owner did nothing here: nothing is said.
    }
  });
  useEffect(() => {
    if (!connectedGone) return;
    onGone(origin);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') onGone(origin);
    });
    return () => sub.remove();
  }, [connectedGone, origin]);
  /**
   * A link on a screen that lay over the browser came back here with its page (wallet/browserScreen: there is one browser
   * screen, audit A4-L3). It is a tree of its own, in front (askedFor puts the sheets away); and what the page before it
   * asked for while the browser was covered is told no, as every request whose tab is not the one in front.
   */
  const onGiven = useEffectEvent((to: string) => {
    if (!openable(to)) return;
    browserTabs.openRoot(to);
    const p = shown.current;
    if (!p) return;
    reject(p.tab, p.id, ERR.rejected);
    next();
  });
  useEffect(() => {
    if (opened.current === opening) return;
    opened.current = opening;
    if (params.url && firstOpening(params.open)) onGiven(params.url);
  }, [opening, params.url, params.open]);
  /**
   * A site's questions stop for so many minutes (0: they do not): what it has waiting is told no, and the owner is
   * offered to block it (audit M17, D72).
   */
  const pauseSite = (site: string, minutes: number) => {
    if (!minutes) return;
    dropWaitingOf(site, undefined, true);
    setPaused({ site, minutes });
  };
  /** The owner said no to a site (or let its PIN go): counted, and the third within a minute stops its questions. */
  const ownerSaidNo = (site: string) => pauseSite(site, siteRefused(site));
  /** The owner blocks a site until the app is closed: what it has on the sheet or waiting is told no. */
  const block = (site: string) => {
    blockSite(site);
    setPaused(null);
    say(tl('{site} をブロックしました', { site: siteDomain(site) || hostOf(site) }), dropAllOf(site, true));
  };

  /** A site's question about notifying is answered (docs/SITE_NOTIFY.md). */
  const answer = (tabId: string, id: string, a: { result: unknown } | { error: { code: number; message: string } }) =>
    'error' in a ? reject(tabId, id, a.error) : resolve(tabId, id, a.result);

  // How many `meta` messages each tab's page has sent since its last onLoad counted (audit A2-L27, A2-L45). The count
  // goes by onLoad, not by page load: on iOS a page's own pushState, replaceState and popstate come as onLoad too (the
  // library's history shim). What a page sends is still within its tab's budgets, and a name is cut before it is read.
  const metaSeen = useRef(new Map<string, number>());
  // The names pages give their tabs after they load (TITLE_SCRIPT): a few at once, then one every ten seconds per tab
  // (core/browser/titleGate). Given only while the tab is still on the site that gave it.
  const [titles] = useState(() =>
    createTitleGate((tabId, title, site) => {
      const at = tabById(browserTabs.get(), tabId);
      if (at && originOf(at.url) === site) browserTabs.update(tabId, { title });
    }, () => monotonicNow().ms),
  );
  useEffect(() => () => titles.clear(), [titles]);
  const onMessage = async (tabId: string, e: WebViewMessageEvent) => {
    // From the patched WebView itself, not a page (a page's message carries its frame's web origin): this phone's
    // WebView has no message listener, so no site can reach the wallet (audit M6, D60).
    if (e.nativeEvent.url === NO_BRIDGE) return setNoBridge(true);
    // Nothing over 1 MiB, nor past the tab's budget, is parsed (audit A2-L27). A request among them is told no all
    // the same, by the id at its start, so the page does not wait for ever.
    const data = e.nativeEvent.data;
    if (typeof data !== 'string') return;
    if (data.length > MAX_PAGE_MESSAGE || !pageBytesOk(tabId, data.length)) {
      const big = requestIdAtStart(data);
      if (big) reject(tabId, big, data.length > MAX_PAGE_MESSAGE ? { code: -32600, message: 'Request too large.' } : { code: -32005, message: 'Limit exceeded.' });
      return;
    }
    // What is not a request as the provider writes it (a page's name, anything else a page posts) is counted too: past
    // a few hundred a second in the tab, it is dropped unread (audit A2-L45). A request is counted, if at all, once it
    // is read (site-notify, below): upstream reads keep pageRateOk; other RPC requests are not counted, and every
    // request as the provider writes it is answered.
    const asking = requestIdAtStart(data);
    const asks = asking !== null;
    if (!asks && !pageCountOk(tabId)) return;
    let msg: { type?: string; id?: unknown; method?: string; params?: unknown };
    try {
      msg = JSON.parse(data);
    } catch {
      // Cut short, or nested deeper than can be read: told no by the id at its start (audit A4-J251).
      if (asking) reject(tabId, asking, ERR.invalid);
      return;
    }
    // The page's own address decides who is asking, not what it claims.
    const from = originOf(e.nativeEvent.url) ?? '';
    // A page of the site the tab is going to speaks from the top frame: that page is the one shown now, before its
    // load has ended (a message carries the real origin of the document that sent it: WKFrameInfo on iOS, the message
    // listener's source origin on Android; a load a page stopped has no document to speak). Audit M5.
    const going = tabById(browserTabs.get(), tabId)?.pending;
    if (from && going && originOf(going) === from) {
      setPending(tabId, null);
      browserTabs.update(tabId, { url: going });
    }
    // What parses as no object (null, a number, a boolean, a string) is no name and no request: dropped here, once
    // counted and heard as its page speaking (M5, above), as any message is. null would otherwise throw below, in a
    // handler nobody waits on.
    if (!msg || typeof msg !== 'object') return;
    // A name only from a message counted as one: what starts as a request is read as a request (A2-L45).
    const meta = asks ? null : parsePageMeta(msg);
    if (meta) {
      // The site's name and icon, only to label this same site on the browser's home.
      if (!from) return;
      // The app asks once for each onLoad counted (onLoaded, META_SCRIPT): a page that sends more is heard twice at most
      // until the next one (audit A2-L27). When several onLoad come before the page answers (an iOS page moving within
      // itself as it starts), only the first two answers are heard.
      const seen = (metaSeen.current.get(tabId) ?? 0) + 1;
      metaSeen.current.set(tabId, seen);
      if (seen > 2) return;
      const frontPage = /^https?:\/\/[^/?#]+\/?([?#].*)?$/i.test(e.nativeEvent.url);
      try {
        rememberSiteName(from, pickSiteName(meta, getSiteMeta(from)?.name ?? null, frontPage));
      } catch {
        // Not kept (the phone is full): the site goes by its address (audit A4-J208).
      }
      // As this tab's: a page that keeps opening new sites holds no more than a tab's few icon reads (audit A2-L7).
      void refreshSiteIcon(from, meta.icons, undefined, `tab:${tabId}`);
      return;
    }
    // The page's title as it is now (TITLE_SCRIPT), for its tab's name only: the tab tree, the heading of the address
    // sheet (over the real address; an address that looks off has no name there), and the name a bookmark starts with.
    // Never where trust matters: every request's sheet names the real site. Only from the page the tab shows, on its own
    // site (another site's frame, or a page the tab has left, names nothing); cleaned as any name (40 characters, one
    // line, never a name of the wallet); within the tab's own budget.
    const title = asks ? undefined : parsePageTitle(msg);
    if (title !== undefined) {
      const at = tabById(browserTabs.get(), tabId);
      if (!from || !at || originOf(at.url) !== from || !title || title === at.title) return;
      titles.offer(tabId, title, from);
      return;
    }
    // Only ids as the injected provider makes them (a random part per document, audit M6).
    if (msg.type !== 'request' || !isRequestId(msg.id) || typeof msg.method !== 'string') return;
    const id = msg.id;
    // A page whose address cannot be read as a site (core/browser/siteUrl) is asked nothing and given nothing.
    if (!from) return reject(tabId, id, { code: 4100, message: 'This page cannot use the wallet.' });
    documentSpoke(tabId, from, id);
    // A second request under the id of one still waiting is refused: it must not reach the first one's sheet (L5).
    if (waiting(tabId, id)) return reject(tabId, id, DUPLICATE);
    let r: Route;
    try {
      r = route(msg.method, msg.params, {
        chainId: network.chain.id,
        connected: connectedAddress(getSitesStore().get(), from),
      });
    } catch {
      // Nested too deep to be written out again, as typed data is: nobody waits for this handler, so it is told no here
      // (audit A4-J251).
      return reject(tabId, id, ERR.invalid);
    }
    if (r.type === 'result') return resolve(tabId, id, r.value);
    if (r.type === 'error') {
      // The site is told why it does not go on (D35): one word a minute per site at most.
      if (r.error === ERR.chainMismatch && tabId === browserTabs.get().current) sayOnce(`chain ${from}`, tl(CHAIN_MISMATCH_TEXT));
      if (r.error === ERR.coinWithAllowance && tabId === browserTabs.get().current) sayOnce(`coin ${from}`, tl(COIN_WITH_ALLOWANCE_TEXT));
      return reject(tabId, id, r.error);
    }
    if (r.type === 'rpc') {
      // Reads from a tab at the back, or while the browser is not on screen, are not answered; a page asks again
      // when it is in front. Then no more than a few a second per site (audit M13, auth-gates-rpc.md §6).
      const inFront = focused.current && tabId === browserTabs.get().current;
      if (!inFront) return reject(tabId, id, { code: -32603, message: 'Request failed.' });
      if (!pageRateOk(from, msg.method, msg.params)) return reject(tabId, id, { code: -32005, message: 'Limit exceeded.' });
      try {
        // The public endpoints, never the owner's own key (D81); each answer at most 2 MiB, checked as it arrives (D117).
        const v = await getPageClient(network.id).request({ method: msg.method as 'eth_call', params: msg.params as never });
        return resolve(tabId, id, v);
      } catch (err) {
        // Never the upstream text as it is: viem's messages carry the RPC's URL, API key included (M13).
        return reject(tabId, id, toPageError(err));
      }
    }
    if (r.type === 'site-notify') {
      // Counted with the tab's messages that are no RPC requests (audit A2-L45). Past the budget the page is told no,
      // by the error the other limits give, so it does not wait for ever.
      if (!pageCountOk(tabId)) return reject(tabId, id, { code: -32005, message: 'Limit exceeded.' });
      const page = e.nativeEvent.url;
      const inFront = focused.current && tabId === browserTabs.get().current;
      // What cannot be written (the phone is full) is told to the page alone: the owner did nothing here (audit A4-J208).
      const a = await answerSiteNotify({ origin: from, page, tab: tabId, call: r.call, param: r.param, inFront, appActive: AppState.currentState === 'active' }).catch(() => ({ error: NOT_DONE }));
      // The owner is asked first, in the sheet.
      if ('ask' in a) return enqueue({ id, tab: tabId, origin: from, route: r, page, timers: a.ask, sheet: { kind: 'notify', host: hostOf(from) } });
      return answer(tabId, id, a);
    }
    // From here on the owner is asked. Only the page they are looking at can ask.
    if (tabId !== browserTabs.get().current) return reject(tabId, id, ERR.rejected);
    const h = hostOf(from);
    if (r.type === 'connect') {
      // The account in use is the one that would be connected.
      const using = activeAccount(wallet.accounts);
      if (!using) return reject(tabId, id, ERR.unauthorized);
      const bound = { id: using.id, address: using.address };
      return enqueue({ id, tab: tabId, origin: from, route: r, account: bound, networkId: network.id, sheet: { kind: 'connect', host: h, accountName: using.name } });
    }
    if (r.type === 'switch-chain') {
      const to = selectableNetworks(__DEV__).find((n) => n.chain.id === r.chainId);
      if (!to) return reject(tabId, id, ERR.unknownChain);
      return enqueue({ id, tab: tabId, origin: from, route: r, sheet: { kind: 'switch-chain', host: h, to } });
    }
    // Signing: with the account this site is connected to, as the store says now, never the one in use instead (R2-I2).
    const account = siteSigner(from);
    if (!account) return reject(tabId, id, ERR.unauthorized);
    const bound = { account: { id: account.id, address: account.address }, networkId: network.id };
    const req: SignRequest = r.request;
    if (req.method === 'eth_sendTransaction') {
      if (!req.tx.to) return reject(tabId, id, ERR.unsupported);
      // Who it pays, where the caller names that: a Uniswap payout or a vault's withdrawal to someone else is red
      // (audit A2-M7 and A2-M8, D100 and D101).
      let decoded = withPayee(decodeTransaction(req.tx), req.tx, account.address);
      // A call to a shop this account owns that this phone does not list is red too (audit L17). The chain is asked
      // before the request is put in line, for a moment at most: a sheet never changes what it shows once it is up.
      // Not for a site that would be told no anyway; and never in a build without contract shops.
      if (ownShopReadWanted(network, decoded) && siteMayAsk(from) && !lineFull(tabId, from)) {
        const mark = { tab: tabId, id, origin: from };
        looking.current.push(mark);
        try {
          if (await callsUnlistedOwnShop(network, decoded, account.address)) decoded = asOwnShopCall(decoded);
        } finally {
          looking.current = looking.current.filter((x) => x !== mark);
        }
      }
      const tx: TxRequest = {
        from: account.address,
        to: req.tx.to as `0x${string}`,
        value: req.tx.value,
        data: req.tx.data && isHex(req.tx.data) && req.tx.data !== '0x' ? (req.tx.data as Hex) : undefined,
      };
      // A call to the signing account itself: the chain is asked whether the account runs code (audit A2-M4). So is a
      // call that carries coin, of its target (audit A2-L22): one read for both.
      const codeOf = codeReadFor(decoded, account.address);
      // A Uniswap V3 or V4 call that adds the owner's tokens to a position: the chain is asked whose it is, side by side
      // with the fee, as above (audit A3-M1, A4-M4). The owner's own: the sheet as it is; anyone else's, or no answer: red.
      const positions = positionsToCheck(decoded, req.tx, account.address);
      // One that puts tokens into a vault for someone else, if it is a vault: asked in the same way (audit A4-L46).
      const payees = payeesToCheck(decoded, req.tx, account.address);
      // An order at an NFT market may call the owner's collection a token: asked as well (audit A4-J110).
      const market = marketCheck(network, decoded, req.tx);
      decoded = market.decoded;
      const read = decoded;
      // One answer for the sheet, once every read is done: the swipe waits for it (audit A3-M1).
      const askChain =
        codeOf || positions || payees || market.ask.length
          ? async (): Promise<Decoded> => {
              const [word, owners, paid, kinds] = await Promise.all([
                codeOf ? codeAt(network, codeOf, CODE_READ_MS, wordsNeeded(read)) : null,
                positions ? positionOwners(network, positions, account.address) : null,
                payees ? paidPayee(network, tx.to, payees) : null,
                market.ask.length ? tokenKinds(network, market.ask) : null,
              ]);
              const told = kinds ? withTokenKinds(read, req.tx, account.address, kinds) : read;
              const owned = withCheckedPayee(owners ? withPositionOwners(told, owners) : told, paid);
              return word && owned === read ? withCode(read, account.address, word) : owned;
            }
          : undefined;
      const n = enqueue({
        id,
        tab: tabId,
        origin: from,
        route: r,
        ...bound,
        decoded,
        tx,
        askChain,
        sheet: {
          kind: 'sign',
          host: h,
          decoded,
          isTransaction: true,
          fee: null,
          feeSymbol: nativeToken(network.id).symbol,
          self: account.address,
          reading: !!askChain,
          trial: isTried(decoded) ? null : undefined,
          raw: { method: 'eth_sendTransaction', tx: { to: tx.to, value: tx.value, data: tx.data } },
        },
      });
      // A request told no without a sheet (blocked, paused, line full, its id waiting) is not estimated: the estimate
      // asks the owner's own endpoint first, and a failed one would show a toast for it (audit A2-L23).
      if (!n) return;
      quoteFee(n, network, tx);
      // Asked side by side with the fee, once the request is in line: nothing waits before its sheet, and its swipe
      // waits for the answer as it waits for the fee. A call to the account itself with code there (a delegation made
      // in another wallet), or with no answer: red, and always confirmed (audit A2-M4). No code at the target: a call
      // that carries coin is the plain send it is, its data still sent as the site gave it (audit A2-L22); one with no
      // coin, as it was read. Coin to any other address with code there, or with no answer: as it was read.
      if (askChain) void askChain().then((said) => setDecoded(n, said));
      return;
    }
    // What enqueue() would tell no to is told so before it is read: reading a long text takes time (audit A2-L18).
    if (!siteMayAsk(from)) return reject(tabId, id, ERR.rejected);
    if (lineFull(tabId, from)) return reject(tabId, id, TOO_MANY_WAITING);
    const decoded = req.method === 'personal_sign' ? decodeMessage(req.data, from, account.address) : decodeTypedData(req.data, { self: account.address });
    const raw: SiteRequestRaw = req.method === 'personal_sign' ? { method: 'personal_sign', message: req.data } : { method: 'eth_signTypedData', typedData: req.data };
    enqueue({ id, tab: tabId, origin: from, route: r, ...bound, decoded, sheet: { kind: 'sign', host: h, decoded, isTransaction: false, fee: null, feeSymbol: '', self: account.address, raw } });
  };

  const finish = () => next();
  /** What the owner said yes to could not be kept, as on a full phone: they are told why, and the site that it did not work (audit A4-J183). */
  const notKept = (p: Pending, e: unknown) => {
    toast.show(saveErrorText(e));
    reject(p.tab, p.id, NOT_DONE);
    next();
  };
  /**
   * A site the owner allowed to notify: its timers are set and it is answered; both are told where the timers could not
   * be kept, as above (audit A4-J208). The sheet does not wait for it.
   */
  const settleAllowed = (p: Pending) =>
    void settleNotify(p.origin, p.page ?? url, p.timers ?? null).then(
      (a) => answer(p.tab, p.id, a),
      (e) => {
        toast.show(saveErrorText(e));
        reject(p.tab, p.id, NOT_DONE);
      },
    );

  /**
   * The second look (the owner's decision D8 of 2026-12-24): a transaction whose sheet said what trying it showed
   * (`was`) is tried once more after the owner's yes, right before it is signed, also where it had failed or could not
   * be tried: a contract can wait with what it does until the owner has looked. Gives whether it may be signed now.
   *
   * If not, all is done here. Where it is worse than what the owner has said yes to (worseNow), the same request is on
   * the sheet again with what was seen now, under a new number, so that its sheet starts afresh: neither answered nor
   * counted as a no. Where its sheet cannot come up again (another account or network, its site let go, its page or its
   * tab gone, the browser closed), or the wallet has locked and been opened again, its page is told no and the owner that
   * it did not go.
   */
  const lookAgain = async (p: Pending, was: Trial): Promise<boolean> => {
    // Locked before or meanwhile, and not opened since: the line ends it, unsent and listed so (submitTx, D108).
    if (lockedNow()) return true;
    const locks = lockCount();
    const sees = await tried(p);
    if (lockedNow()) return true;
    // (No longer `mayComeBack`: its site was told no meanwhile, though it may still be connected as before, while the
    // address of another account is checked, or for want of room to write it: dropAllOf.)
    const asked = locks === lockCount() && mayComeBack.current === p && stillHolds(p) && !siteBlocked(p.origin);
    if (asked && !worseNow(p, was, sees)) return true;
    if (asked && mounted.current && p.tab === browserTabs.get().current && !pageLeft(p) && !documentGone(p)) {
      settling.current = false;
      mayComeBack.current = null;
      setSettlingNow(false);
      const sheet = p.sheet as Extract<SheetRequest, { kind: 'sign' }>;
      setCurrent({ ...p, n: ++seq.current, agreed: agreedTo(p, was), sheet: { ...sheet, trial: sees, changed: true } });
      return false;
    }
    reject(p.tab, p.id, ERR.rejected);
    next();
    sayFailed();
    return false;
  };

  const approve = async (opts?: { approveAmount?: bigint; saw?: SheetSaw; proof?: ConfirmProof; requestKey?: number; feeRatio?: number; said?: SheetSaid }) => {
    const p = shown.current;
    // The swipe is for the request it was shown with, by the app's number (audit L5).
    if (!p || (opts?.requestKey !== undefined && opts.requestKey !== p.n)) return;
    // Not while the chain is asked about a call to the account itself: the sheet may yet turn red (audit A2-M4); nor
    // about the target of a call that carries coin: it may yet be read as a plain send (audit A2-L22). Nor while it is
    // being tried: the sheet does not say yet what would leave (D8).
    if (p.sheet.kind === 'sign' && (p.sheet.reading || p.sheet.trial === null)) return;
    // The page moved on to another site, or another tab came to the front, since it asked.
    if (p.origin !== originOf(url) || p.tab !== tab?.id) {
      reject(p.tab, p.id, ERR.rejected);
      return finish();
    }
    if (p.route.type === 'site-notify') {
      if (p.sheet.kind === 'exact-times') {
        // The phone's own setting; the timers are set when the owner is back, on time or not.
        hideForNow();
        void askExactTimes().then((ok) => {
          settleAllowed(p);
          // What other sites set before is on time from now on too.
          if (ok) void trySave(toast, () => rescheduleSiteTimers());
          next();
        });
        return;
      }
      // A yes: the refusals counted for this site start again (audit M17).
      siteApproved(p.origin);
      try {
        allowSite(p.origin);
      } catch (e) {
        return notKept(p, e);
      }
      haptic.success();
      // Timers, on a phone that would show them late: the owner is shown the way to its setting first.
      // A new sheet's content: a number of its own (the sheet is drawn anew, and waits before it takes a tap).
      if (p.timers?.items.length) {
        const times = await exactTimes();
        // Its page was made anew meanwhile, and the sheet may be another request's by now: that one stays, and only what
        // the owner allowed is set (audit A4-J210).
        if (shown.current?.n !== p.n) return settleAllowed(p);
        if (times === 'no') return setCurrent({ ...p, n: ++seq.current, sheet: { kind: 'exact-times', host: hostOf(p.origin) } });
      }
      settleAllowed(p);
      return finish();
    }
    // The account or the network it was checked against changed since (audit R2-I2): no.
    if (!stillHolds(p)) {
      reject(p.tab, p.id, ERR.rejected);
      return finish();
    }
    if (p.route.type === 'connect') {
      // While an accessibility service the app does not know is on, it could press つなぐ itself (audit R2-H1, §2).
      if (a11yGuard.strict()) {
        hideForNow();
        if (!(await authorize(tl(CONNECT_PROMPT)))) {
          reject(p.tab, p.id, ERR.rejected);
          ownerSaidNo(p.origin);
          return next();
        }
      }
      // Only an address derived again from the vault since the unlock is handed to a site (audit L31): a moment
      // after an unlock it may still be being checked, and the sheet waits for that.
      if (p.account && addressCheck.status(p.account.id) !== 'ok') {
        hideForNow();
        if ((await addressCheck.settled(p.account.id)) !== 'ok') {
          reject(p.tab, p.id, ERR.rejected);
          return next();
        }
      }
      // Checked again after the PIN: the account in use may have changed meanwhile.
      if (!p.account || !stillHolds(p)) {
        reject(p.tab, p.id, ERR.rejected);
        return finish();
      }
      const to = p.account.address;
      siteApproved(p.origin);
      try {
        getSitesStore().update((l) => connectSite(l, p.origin, to, Date.now()));
      } catch (e) {
        return notKept(p, e);
      }
      resolve(p.tab, p.id, [to]);
      return finish();
    }
    if (p.route.type === 'switch-chain') {
      const to = (p.sheet as Extract<SheetRequest, { kind: 'switch-chain' }>).to;
      siteApproved(p.origin);
      try {
        setNetwork(to.id);
      } catch (e) {
        return notKept(p, e);
      }
      // As of now, not of the next drawing: what waits is looked at before that (next()).
      now.current = { ...now.current, network: to.id };
      // What the site has waiting was checked on the network it leaves (audit R2-I2).
      dropWaitingOf(p.origin, (x) => x.sheet.kind === 'sign');
      resolve(p.tab, p.id, null);
      // Only into a page of the site that asked, with that site's account (audit A2-L24, A2-L20).
      const c = connectedAddress(sites, p.origin);
      js(p.tab, stateScript(to.chain.id, c ? [c] : [], p.origin));
      return finish();
    }
    const req = p.route.request;
    // What its sheet said that trying it showed; not there for one that is not tried (isTried).
    const was = p.sheet.kind === 'sign' ? p.sheet.trial : undefined;
    hideForNow();
    if (was) mayComeBack.current = p;
    // Whatever fails from here on, its page is answered, and the next request is not kept waiting.
    try {
      const isTransaction = req.method === 'eth_sendTransaction';
      // Whom the owner knows, the account that signs among them, as its sheet has it.
      const known = knownAddresses({ ...sources, self: p.account?.address });
      // What is really being approved: the allowance as the owner may have lowered it in the sheet. (Never an
      // approveAndCall or an operator: the sheet does not offer it, and asking and signing go by the call as it came,
      // audit A2-M8.)
      const decoded =
        p.decoded?.kind === 'approve' && !p.decoded.form && opts?.approveAmount !== undefined
          ? { ...p.decoded, amount: opts.approveAmount, unlimited: noLimit(opts.approveAmount) }
          : p.decoded && unknownFirst(p.decoded, known, p.account?.address);
      // After the swipe: Face ID or the PIN, by the level the owner chose in Settings. What lets somebody take without a
      // limit, what the app or the sheet could not read, and what goes to a look-alike is always confirmed (D27, D28).
      const { ask, question } = confirmation({
        decoded,
        saw: opts?.saw,
        isTransaction,
        networkId: network.id,
        plain: tl('サイトの依頼を確認します。'),
        self: p.account?.address,
        known,
        said: opts?.said,
      });
      // (A screen reader's double tap on the swipe has passed パスワード認証 already: not asked twice.) The question
      // names the account that signs (audit R2-L5).
      const who = siteSigner(p.origin);
      if (mustAuthorize(ask, opts?.proof) && !(await authorize(who ? signerPrompt(who, question) : question, undefined, { high: ask || !!opts?.saw?.red }))) {
        reject(p.tab, p.id, ERR.rejected);
        ownerSaidNo(p.origin);
        return next();
      }
      // Signed with the account it was checked against, only while the site is still connected to it on that network
      // (checked again after the PIN; audit R2-I2).
      const signer = stillHolds(p) ? siteSigner(p.origin) : null;
      if (!signer) {
        reject(p.tab, p.id, ERR.rejected);
        return next();
      }
      // What was tried is tried once more, now that the owner has said yes (D8).
      if (was && !(await lookAgain(p, was))) return;
      if (req.method === 'eth_sendTransaction' && p.tx) {
        const quoted = (p.sheet as { fee: FeeQuote | null }).fee;
        if (!quoted) throw new Error('No fee.');
        // At the ratio the sheet showed it (the fee sheet, audit M12). What was on the sheet is what is signed, as long as
        // it goes out at once and is no older than a minute, or still enough by then (audit A4-J194); else the fee of
        // now, asked about when that is past what was shown (submitTx).
        const ratio = clampRatio(opts?.feeRatio ?? 1);
        const fee = priced(quoted, ratio);
        const symbol = nativeToken(network.id).symbol;
        let tx = p.tx;
        if (opts?.approveAmount !== undefined && p.decoded?.kind === 'approve' && !p.decoded.form && tx.data) {
          tx = { ...tx, data: withApproveAmount(tx.data, opts.approveAmount) };
        }
        // Handed to the queue (txActivity): it goes out now, or when the one before it is done. The page gets its
        // answer when it has really gone out, and the next request is not kept waiting for that.
        // One that waits and then costs more than was shown asks again (audit M12): in the screen open then, as this one
        // may have gone by then (audit A2-L48). The PIN sheet comes first with the network, the old and the new fee, and
        // Face ID / the fingerprint from its key (audit A2-L11, D116), after any question asked before it (A2-L4, D103).
        const { id: line, waits, sent } = submitTx({
          from: signer.address,
          networkId: network.id,
          tx,
          fee,
          quotedAt: p.quotedAt,
          ratio,
          // Not asked at all if, by its turn, the transaction has ended or its network was removed (D99, D103).
          reconfirm: ({ shown, now, site, networkId, live }) =>
            askedOverNotices(() =>
              authorizeOnScreen(feeUpQuestion(findNetwork(networkId)?.name ?? network.name, site, shown, now, symbol), undefined, {
                high: true,
                sheetFirst: true,
                stillWanted: live,
              }),
            ),
          // If it had to wait, it is tried yet again right before it is signed, and held to the same as above (D8). Not
          // where no sheet of it could say what it takes: the yes was to that, and an exchange asked for right behind its
          // allowance fails until that one is done.
          look: was && agreedTo(p, was) ? async () => !worseNow(p, was, await tried(p)) : undefined,
          decoded,
          site: hostOf(p.origin),
          origin: p.origin,
        });
        if (waits) toast.show(tl('発信待ちに入れました'));
        sent.then(
          (hash) => {
            // Signed, so it is a yes: the refusals counted for its site start again (audit M17). Not before: it may still
            // end unsigned, and was then neither a yes nor a no (D8). The same for the signatures below.
            siteApproved(p.origin);
            // The page gets the hash either way: it may be out (audit M10).
            toast.show(deliveryUnknown(line) ? tl('まだ確かめられません') : tl('送信しました'));
            resolve(p.tab, p.id, hash);
          },
          (e) => {
            // Taken back, or the wallet locked while it waited (D108): told no, as for a no on the sheet.
            if (e instanceof NotSent && (e.reason === 'cancelled' || e.reason === 'locked')) return reject(p.tab, p.id, ERR.rejected);
            sayFailed();
            reject(p.tab, p.id, { code: -32603, message: 'EthPay could not complete the request.' });
          },
        );
      } else if (req.method === 'personal_sign') {
        const sig = await wallet.withSigningKey(signer.id, (key) =>
          privateKeyToAccount(key).signMessage({ message: isHex(req.data) ? { raw: req.data as Hex } : req.data }),
        );
        siteApproved(p.origin);
        resolve(p.tab, p.id, sig);
      } else if (req.method === 'eth_signTypedData_v4') {
        const td = JSON.parse(req.data) as { domain: object; types: Record<string, unknown>; primaryType: string; message: object };
        // Checked again as it is signed: the network may have changed since the sheet came up (audit H1). What is signed
        // carries the number checked, not the site's own spelling of it.
        const chain = typedChainId(req.data);
        if (chain === 'bad' || (chain !== 'none' && chain !== network.chain.id) || saltNamesOther(req.data, network.chain.id)) {
          reject(p.tab, p.id, ERR.rejected);
          return next();
        }
        // The addresses are written in their right form (the same bytes): the signer refuses one whose capitals are off,
        // which the sheet had shown and the owner confirmed (audit A4-I23).
        const domain = withAddressForm(DOMAIN_ADDRESS, 'EIP712Domain', chain === 'none' ? td.domain : { ...td.domain, chainId: chain });
        const { EIP712Domain: _omit, ...types } = td.types ?? {};
        void _omit;
        const typed = { domain, types, primaryType: td.primaryType, message: withAddressForm(types, td.primaryType, td.message) } as never;
        const sig = await wallet.withSigningKey(signer.id, (key) => privateKeyToAccount(key).signTypedData(typed));
        // What it lets others take counts toward 送金認証の設定 from now, used or not (audit H1; a Permit's too, D27 of 2026-12-25).
        recordSigned({ account: signer, networkId: network.id, decoded }, hashTypedData(typed));
        siteApproved(p.origin);
        resolve(p.tab, p.id, sig);
      }
    } catch {
      reject(p.tab, p.id, { code: -32603, message: 'EthPay could not complete the request.' });
      next();
      return sayFailed();
    }
    next();
  };

  const rejectCurrent = () => {
    const p = shown.current;
    // Nothing on the sheet: it is on its way down while an approval finishes, whose own next() is to come (audit A4-I30).
    if (!p) return;
    // "Later" to exact times is not a no to the site: its timers are set, as well as the phone will keep them.
    if (p.route.type === 'site-notify' && p.sheet.kind === 'exact-times') {
      settleAllowed(p);
    } else {
      reject(p.tab, p.id, ERR.rejected);
      ownerSaidNo(p.origin);
    }
    // No to a site's ask to notify: it is not asked again for a day (audit L25).
    if (p.sheet.kind === 'notify') turnDownNotify(p.origin);
    next();
  };

  // Where each tab is going on another site, until its page is shown: forgotten after a while (a load stopped by the
  // page, that never showed a page, leaves the tab where it was; audit M5). A page shown clears it (onCommitted, D115).
  const pendingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const setPending = (tabId: string, to: string | null) => {
    clearTimeout(pendingTimers.current.get(tabId));
    pendingTimers.current.delete(tabId);
    browserTabs.update(tabId, { pending: to });
    if (to) pendingTimers.current.set(tabId, setTimeout(() => setPending(tabId, null), PENDING_MS));
  };
  useEffect(() => {
    const timers = pendingTimers.current;
    return () => timers.forEach((id) => clearTimeout(id));
  }, []);

  const onNav = (tabId: string, n: WebViewNavigation) => {
    setBacks((b) => (!!b[tabId] === n.canGoBack ? b : { ...b, [tabId]: n.canGoBack }));
    const at = tabById(browserTabs.get(), tabId);
    if (!at) return;
    // Another site is only where the tab is going until its page is shown (its commit, onCommitted, D115) or has loaded
    // (onLoad): the address, its warnings and the connection stay the page shown (audit M5; iOS reports a load as it
    // starts, and a page can stop it at once). On the same site the address follows at once: a page moving within
    // itself (pushState) reports only a start.
    if (originOf(n.url) !== originOf(at.url)) {
      if (n.loading) setPending(tabId, n.url);
      return;
    }
    // While a page loads, its title is its address: not a name. Only its start is kept: no more is read (audit A2-L27).
    const named = n.title && !/^(https?:\/\/|about:)/i.test(n.title) && n.title !== hostOf(n.url) ? nameHead(n.title) : '';
    // What a page said before this is not given later over it (titleGate).
    titles.forget(tabId);
    browserTabs.update(tabId, { url: n.url, title: named });
  };

  /** Opens an address in a tab's page. In a page made anew for it (load) there is nothing to go back to. */
  const loadIn = (tabId: string, to: string) => {
    if (pages.current.get(tabId)?.load(to)) setBacks((b) => ({ ...b, [tabId]: false }));
  };

  /** An address typed in the address sheet. */
  const openAddress = (next: string) => {
    setSheet(null);
    if (!openable(next)) return;
    if (tab) loadIn(tab.id, next);
  };

  /** A page kept as a bookmark, or its name or description changed: from its star in the tab tree or the address sheet. True once written. */
  const saveBookmark = async (page: string, name: string, note: string | undefined) => {
    const kept = await trySave(toast, () => getBrowserStore().update((d) => saveFavorite(d, { url: page, title: name, at: Date.now(), note })));
    if (kept) haptic.success();
    return kept;
  };
  const removeBookmark = (page: string) => trySave(toast, () => getBrowserStore().update((d) => removeFavorite(d, page)));

  /** Another account picked in the wallet sheet: it is the one in use from now on, and the one this site sees. */
  const picks = useRef(0);
  const selectAccount = async (id: string) => {
    const next = wallet.accounts.accounts.find((a) => a.id === id);
    if (!next) return;
    // The last one pressed counts, the one in use too: one still waiting below is dropped (J02).
    const pick = ++picks.current;
    if (id !== wallet.accounts.activeId && !(await trySave(toast, () => wallet.setActiveAccount(id)))) return;
    // Compared with the one this screen shows, the site's: the app may already use another (audit A4-I106).
    if (id === account?.id) return;
    // Nothing is asked (owner, 2026-12-23). One brought in from outside is marked in the sheet's list (audit R2-L9).
    setSheet(null);
    // While an accessibility service the app does not know is on, each connection is asked for (SCREENS.md, R2-H1), and
    // it could pick here itself: the site is let go rather than given another address, and つなぐ asks (audit A4-L7).
    if (connected && a11yGuard.strict()) return letGo(origin);
    // What this site asked was checked against the other account: told no (audit R2-I2).
    let takenBack = dropAllOf(origin);
    say(null, takenBack);
    if (!connected) return;
    // Only an address derived again from the vault since the unlock is handed to a site, as for つなぐ (audits L31,
    // A4-I105): a moment after an unlock it may still be being checked.
    if (addressCheck.status(id) !== 'ok') {
      const locks = lockCount();
      const found = await addressCheck.settled(id);
      // Locked, or another one picked meanwhile; or the page shown is no longer this site's, or was let go.
      const at = currentTab(browserTabs.get());
      if (locks !== lockCount() || pick !== picks.current || at?.id !== tab?.id || originOf(at?.url ?? '') !== origin) return;
      if (!connectedAddress(getSitesStore().get(), origin)) return;
      if (found !== 'ok') return toast.show(tl('アドレスを確かめられませんでした'));
      if (a11yGuard.strict()) return letGo(origin);
      // Asked while it waited, with the account before.
      takenBack = dropAllOf(origin);
      say(null, takenBack);
    }
    try {
      getSitesStore().update((l) => connectSite(l, origin, next.address, Date.now()));
    } catch (e) {
      // The site still sees the address before, and the sheet shows it (audit A4-J208).
      say(saveErrorText(e), takenBack);
    }
  };

  // Words about blocked navigations, one a minute per site at most (a page cannot make the app talk on and on).
  const navSaid = useRef(new Map<string, number>());
  const sayOnce = (key: string, text: string) => {
    const now = monotonicNow().ms;
    const last = navSaid.current.get(key);
    if (last !== undefined && now - last < 60_000) return;
    navSaid.current.set(key, now);
    toast.show(text);
  };
  /** A navigation decideNav refused (audit L6). Nothing was opened; this decides only what is said or asked. */
  const onBlocked = (tabId: string, d: Extract<NavDecision, { load: false }>, to: string) => {
    const at = tabById(browserTabs.get(), tabId);
    const site = originOf(at?.url ?? '') ?? '';
    const front = tabId === browserTabs.get().current;
    if (d.why === 'userinfo') {
      if (front) sayOnce(`userinfo ${site}`, tl(refusalText(to)));
      return;
    }
    const app = askableApp(d.scheme);
    // Not while another wallet screen lies over the browser, nor later (D119).
    if (d.why !== 'other-app' || !app || !site || !front || !focused.current || queue.current.length > 0 || openApp !== null) return;
    // Nor over a request, from the moment it has the sheet until its answer (Face ID, the PIN), nor over any other sheet
    // of the wallet's (what holds sites' notices back): it is dropped, as above (audit A4-I114, D120).
    if (shown.current || settling.current || siteNoticesHeld()) return;
    if (!siteMayAsk(site)) return;
    setOpenApp({ site, host: hostOf(at?.url ?? ''), app, url: to });
  };
  /** A link asked for a new tab: it hangs under the root of the tab it came from. */
  const onOpenWindow = (tabId: string, target: string) => {
    // Only the page being looked at opens tabs.
    if (tabId !== browserTabs.get().current) return;
    if (!isOpenable(target)) {
      // Told as for a link that stays in its tab: a page can ask as often as it likes, and must not make the app talk on.
      const d = decideNav({ url: target });
      if (!d.load && d.why === 'userinfo') onBlocked(tabId, d, target);
      return;
    }
    const to = browserTabs.openChild(tabId, target);
    if (to) setShift({ kind: 'open', from: tabId, to });
    // No room for another tab: the page opens where the link was, and the way back to that page stays (J03).
    else pages.current.get(tabId)?.load(target, true);
  };
  const answerOpenApp = (yes: boolean) => {
    const ask = openApp;
    setOpenApp(null);
    if (!ask) return;
    if (yes) {
      siteApproved(ask.site);
      void Linking.openURL(ask.url).catch(() => toast.show(tl('開けませんでした')));
    } else ownerSaidNo(ask.site);
  };

  // When each site's last refused download was spoken of (monotonic): one word a minute at most (R2-L1).
  const downloadsSaid = useRef(new Map<string, number>());
  /** A page asked to download a file. Nothing is ever saved (patched WebView, D59); the owner may be told. */
  const onDownload = (tabId: string, d: DownloadAsk) => {
    const at = tabById(browserTabs.get(), tabId);
    const site = originOf(at?.url ?? '') ?? '';
    const now = monotonicNow().ms;
    const v = judgeDownload(d, { front: tabId === browserTabs.get().current, sheetOpen: queue.current.length > 0 || current !== null, lastAt: downloadsSaid.current.get(site) ?? null, now });
    const text = downloadToast(v.why, hostOf(at?.url ?? ''));
    if (!text) return;
    downloadsSaid.current.set(site, now);
    toast.show(text);
  };

  /**
   * Another document is shown in the tab (its commit): from now on the tab names it, with its site's warnings, lock and
   * connection, without waiting for its load to end (D115, audit A2-L20). A page that holds a load open for ever, or a
   * heavy one, is no longer shown under the site before it; the 15 s return (setPending) is left only for a load that
   * never showed a page (iOS: a start the page stopped). On Android every commit is reported (doUpdateVisitedHistory);
   * on iOS the patched library reports it from didCommitNavigation (patches/react-native-webview+14.0.1.patch). What is
   * no page of its own stays under the site before, as at onLoaded (shownAsPage). A move within the site (pushState)
   * is onNav's. The page is sent its account when its load ends (onLoaded), as before; until then, what is sent goes by
   * the document it holds (A2-L20, A2-L24).
   */
  const onCommitted = (tabId: string, shown: string) => {
    askDocument(tabId);
    const at = tabById(browserTabs.get(), tabId);
    if (!at || shown === at.url) return;
    const site = originOf(shown);
    if (site !== null && site === originOf(at.url)) return;
    if (!shownAsPage(at.url, shown)) return;
    setPending(tabId, null);
    titles.forget(tabId);
    browserTabs.update(tabId, { url: shown, title: '' });
  };

  /**
   * A page has loaded: from now on the tab is there (audit M5). On iOS at onLoad, never after a failure. On Android
   * at the end of the document committed, or at the commit of one whose end came first, an error page among them
   * (audit A2-M2). Since D115 the tab has usually moved at the commit already (onCommitted).
   */
  const onLoaded = (tabId: string, loaded: string) => {
    askDocument(tabId);
    const at = tabById(browserTabs.get(), tabId);
    if (!at || !shownAsPage(at.url, loaded)) return;
    setPending(tabId, null);
    browserTabs.update(tabId, { url: loaded });
    // On iOS a page's own pushState and replaceState come as onLoad, and a page can also post that report itself, as
    // often as it likes. Past a few hundred a second in the tab, an onLoad is not written to the recent sites, and the
    // page is neither asked for its name nor heard again (audit A2-L45). The tab still moves; the page gets its account.
    const counted = pageLoadOk(tabId);
    if (counted && /^https?:\/\//i.test(loaded)) {
      try {
        getBrowserStore().update((d) => addRecent(d, { url: loaded, title: hostOf(loaded), at: Date.now() }));
      } catch {
        // Not written (the phone is full): the page is shown all the same (audit A4 C258).
      }
    }
    const site = originOf(loaded) ?? '';
    const c = connectedAddress(getSitesStore().get(), site);
    // Only into a page of the site that loaded (audit A2-L24).
    js(tabId, stateScript(network.chain.id, c ? [c] : [], site));
    if (!counted) return;
    // A new onLoad (on iOS, a page's own pushState too): its page is heard again (audit A2-L27).
    metaSeen.current.delete(tabId);
    js(tabId, META_SCRIPT);
    // Its title, now and as it changes (a page that names itself after it loads: Android reports the address as the
    // title until a <title> is there, and no change after load is reported at all).
    js(tabId, TITLE_SCRIPT);
  };

  /** A page could not be loaded: the tab stays where it was. With no page in it at all, its place says so (PageMissing). */
  const onFailed = (tabId: string, held: boolean): boolean => {
    const at = tabById(browserTabs.get(), tabId);
    if (!at?.pending) return false;
    setPending(tabId, null);
    if (held && tabId === browserTabs.get().current) toast.show(tl('ページを開けませんでした'));
    return held;
  };

  /**
   * The process a tab's page ran in has ended: the page crashed, or the phone took back the memory it used. Nothing is
   * left of the page: what it asked goes with it, and so do its way back and the load that was under way. In front, its
   * place says so and has a button to open it again (TabPage). One behind is let go: it is loaded anew when the owner
   * comes back to it, as a page let go for want of room is (aliveTabs).
   */
  const onEnded = (tabId: string) => {
    setPending(tabId, null);
    setBacks((b) => ({ ...b, [tabId]: false }));
    const spoke = documents.current.get(tabId);
    if (spoke) for (const from of [...spoke.keys()]) spoke.set(from, NO_DOCUMENT);
    dropWithPage(tabId);
    if (tabId !== browserTabs.get().current) return setKept((k) => k.filter((id) => id !== tabId));
    // Its ask to open another app, too.
    setOpenApp(null);
  };

  // A page's own windows (alert, confirm) come up only over the page in front, with nothing of the wallet's over it: no
  // sheet, no confirmation under way, no other screen (audit A4-M5, core/browser/pageDialogs).
  const held = useSiteNoticesHeld();
  const covered = held || settlingNow || current !== null || sheet !== null || tree || openApp !== null || !inView;

  return (
    <View testID="browser" style={[styles.root, { backgroundColor: t.colors.bg }]} onLayout={(e) => setScreenHeight(e.nativeEvent.layout.height)}>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} animated />
      {/* The page starts under the system's bar at the top. */}
      <View style={{ height: insets.top, backgroundColor: t.colors.bg }} />
      {noBridge ? (
        <View style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Text style={[styles.warnText, { color: t.colors.danger }]}>{tl(NO_BRIDGE_TEXT)}</Text>
        </View>
      ) : null}
      {/* A site kept asking after no: its questions stop for a while, and it may be blocked (audit M17). */}
      {paused && sameSite(paused.site, origin) ? (
        <View style={[styles.warn, styles.paused, { backgroundColor: t.colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Text style={[styles.warnText, { color: t.colors.ink }]}>{tl('{site} からの依頼を {n} 分止めます', { site: siteDomain(paused.site) || host, n: paused.minutes })}</Text>
          <View style={styles.pausedButtons}>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => block(paused.site)} style={[styles.pausedButton, { backgroundColor: t.colors.dangerSoft }]}>
              <Text style={[styles.pausedText, { color: t.colors.danger }]}>{tl('このサイトをブロック')}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setPaused(null)} style={[styles.pausedButton, { backgroundColor: t.colors.bg }]}>
              <Text style={[styles.pausedText, { color: t.colors.sub }]}>{tl('とじる')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {warnings.length ? (
        <View style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Text style={[styles.warnText, { color: t.colors.danger }]}>{warnings.map(warningText).join('\n')}</Text>
        </View>
      ) : null}
      {/* Android, when the phone's WebView is too old for today's sites (core/browser/webViewAge): above the pages,
          never over them, until 「更新する」 or 「あとで」. */}
      <OldWebViewNotice style={styles.oldWebView} />

      <View style={styles.pages}>
        {!WebView ? (
          <View style={styles.missing}>
            <Text style={[styles.warnText, { color: t.colors.sub }]}>{tl('このビルドでは、まだブラウザを使えません')}</Text>
          </View>
        ) : (
          alive.map((id) => {
            const at = tabById(tabs, id);
            if (!at) return null;
            return (
              <TabPage
                key={id}
                ref={(h) => {
                  if (h) pages.current.set(id, h);
                  else pages.current.delete(id);
                }}
                start={at.url}
                active={id === tab?.id}
                dialogs={id === tab?.id && !covered && !blockedHere ? pageDialogsFor(at.url) : NO_PAGE_DIALOGS}
                motion={pageMotion(shift, tab?.id ?? null, id)}
                onSettled={settled}
                chainId={network.chain.id}
                background={t.colors.bg}
                cover={loadingFlow(t.scheme)}
                onMessage={(e) => void onMessage(id, e)}
                onNav={(n) => onNav(id, n)}
                onCommitted={(shown) => onCommitted(id, shown)}
                onLoaded={(loaded) => onLoaded(id, loaded)}
                onFailed={(held) => onFailed(id, held)}
                onEnded={() => onEnded(id)}
                onOpenWindow={(target) => onOpenWindow(id, target)}
                onDownload={(d) => onDownload(id, d)}
                onBlocked={(d, to) => onBlocked(id, d, to)}
              />
            );
          })
        )}
      </View>

      <BrowserBar
        screenHeight={screenHeight}
        canGoBack={canGoBack}
        tabs={tabs.tabs.length}
        connected={!!connected}
        busy={account ? inProgress(activity, account.address, network.id).length : 0}
        warning={warnings.length > 0}
        domain={siteDomain(url)}
        loading={!!tab?.pending}
        onQuit={quit}
        onBack={goBack}
        onTabs={() => setTree(true)}
        onReload={() => tab && pages.current.get(tab.id)?.reload()}
        onAddress={() => setSheet('address')}
        onWallet={() => {
          haptic.tap();
          openWallet();
        }}
      />

      <TabTreePanel
        visible={tree}
        onClose={() => setTree(false)}
        tabs={tabs}
        onSelect={(id) => {
          browserTabs.select(id);
          setTree(false);
        }}
        onCloseTab={(id) => {
          browserTabs.close(id);
          // Nothing left to choose from: the panel goes with the last tab.
          if (!browserTabs.get().tabs.length) setTree(false);
        }}
        bookmarkOf={(page) => findFavorite(browser, page)}
        onSaveBookmark={saveBookmark}
        onRemoveBookmark={removeBookmark}
        marks={browser.favorites}
        onOpenBookmark={(page) => {
          // EthPay's own site: in the phone's browser, and the page in front stays as it is (opensOutside).
          if (opensOutside(page)) void openOutside(toast, ownPage('/'));
          // A tree of its own, on top of the others, and in front.
          else if (openable(page)) browserTabs.openRoot(page, 'first');
          setTree(false);
        }}
        onMoveBookmark={(page, to) => trySave(toast, () => getBrowserStore().update((d) => moveFavorite(d, page, to)))}
        onQuit={quit}
        connected={!!connected}
      />
      <WalletSheet
        visible={sheet === 'wallet'}
        onClose={() => setSheet(null)}
        host={host}
        connected={connected}
        account={account}
        onSelect={(id) => void selectAccount(id)}
        onConnect={async () => {
          if (!account || !origin) return false;
          const pick = ++picks.current;
          if (a11yGuard.strict()) {
            setSheet(null);
            if (!(await authorize(tl(CONNECT_PROMPT)))) return false;
          }
          // Only an address derived again from the vault since the unlock is handed to a site (audit L31).
          const found = await addressCheck.settled(account.id);
          // Another one picked meanwhile (J02).
          if (pick !== picks.current) return false;
          if (found !== 'ok') {
            toast.show(tl('アドレスを確かめられませんでした'));
            return false;
          }
          // On a phone with no room, why it is not connected is said (audit A4-J208).
          return trySave(toast, () => getSitesStore().update((l) => connectSite(l, origin, account.address, Date.now())));
        }}
        onDisconnect={() => letGo(origin)}
        notify={isNotifyAllowed(notifySites, origin) ? { timers: stillToCome(allTimers, walletAt).filter((x) => x.origin === origin).length, late } : null}
        onStopNotify={() => forbidSite(origin)}
        blocked={blockedHere}
        onUnblock={() => unblockSite(origin)}
        onExactTimes={() =>
          void askExactTimes().then((ok) => {
            setLate(!ok);
            if (ok) void trySave(toast, () => rescheduleSiteTimers());
          })
        }
        onQuit={quit}
        onOpenLink={(link) => {
          // A page of its own, in a tree of its own: the page that was open stays where it was.
          setSheet(null);
          if (openable(link)) browserTabs.openRoot(link);
        }}
      />
      <AddressSheet
        visible={sheet === 'address'}
        onClose={() => setSheet(null)}
        url={url}
        pending={tab?.pending}
        warnings={warnings}
        onGo={openAddress}
        connected={!!connected}
        name={named}
        bookmark={{ of: (page) => findFavorite(browser, page), marks: browser.favorites, onSave: saveBookmark, onRemove: removeBookmark }}
      />
      {/* The line round a request's sheet goes by the site that asked, which may be another tab's. */}
      <RequestSheet
        request={current ? sheetOf(current) : null}
        hidden={!inView}
        requestKey={current?.n}
        network={network as Network}
        connected={!!current && !!connectedAddress(sites, current.origin)}
        onApprove={(o) => void approve(o)}
        onReject={rejectCurrent}
        onRetryFee={retryFee}
      />
      <OpenAppSheet ask={openApp} connected={!!connected} onOpen={() => answerOpenApp(true)} onRefuse={() => answerOpenApp(false)} />
    </View>
  );
}

type PageProps = {
  ref: Ref<PageHandle>;
  /** Where the tab is when its page is loaded (again). */
  start: string;
  /** The tab in front: the others keep their page but are not shown. */
  active: boolean;
  /** What the windows this page opens by itself (alert, confirm) are shown as now; without a site, none is (A4-M5). */
  dialogs: PageDialogs;
  chainId: number;
  background: string;
  /** The greys that lie over the page while it loads. */
  cover: Flow;
  /** The page's part in a new tab opening, or closing again (core/browser/tabs: pageMotion). */
  motion: PageMotion;
  /** The movement is over. */
  onSettled: () => void;
  onMessage: (e: WebViewMessageEvent) => void;
  onNav: (n: WebViewNavigation) => void;
  /** Another document is shown, with its address (its commit, D115): before its load has ended. */
  onCommitted: (url: string) => void;
  /** The page has loaded, with the address it loaded: on iOS never after a failure, on Android an error page too. */
  onLoaded: (url: string) => void;
  /** The page could not be loaded. `held`: the one before it is still there. True when the owner was told so. */
  onFailed: (held: boolean) => boolean;
  /** The process the page ran in has ended: nothing is left of it. */
  onEnded: () => void;
  /** A link in the page asked for a new tab. */
  onOpenWindow: (url: string) => void;
  /** The page asked to download a file (never saved). */
  onDownload: (d: DownloadAsk) => void;
  /** A navigation that was not loaded (core/browser/navPolicy). */
  onBlocked: (d: Extract<NavDecision, { load: false }>, url: string) => void;
};

/** How far a page steps back when a new tab opens over it: this much smaller, and this much darker. */
const BACK_SCALE = 0.08;
const BACK_DIM = 0.3;
const SLIDE_MS = 360;

/**
 * One tab's page. It stays loaded while it is not in front, so coming back to it is at once and nothing typed is lost.
 *
 * The pages lie on top of each other; only the one in front is shown,
 * but for the moment a new tab opens: then the new page slides in from
 * the right, and the page under it is still there, stepping back.
 */
function TabPage({ ref, start, active, dialogs, chainId, background, cover, motion, onSettled, onMessage, onNav, onCommitted, onLoaded, onFailed, onEnded, onOpenWindow, onDownload, onBlocked }: PageProps) {
  const web = useRef<WebViewHandle>(null);
  const { width } = useWindowDimensions();
  const { ms } = useMotion();
  // Where the page is, to the right of its place; and how far back it stands (0 in front, 1 stepped back).
  const x = useSharedValue(motion === 'slide' ? width : 0);
  const away = useSharedValue(motion === 'forward' ? 1 : 0);
  const slideMs = ms(SLIDE_MS);
  useEffect(() => {
    if (motion === 'slide') {
      x.set(withTiming(0, { duration: slideMs, easing: easing.sheet }));
    } else if (motion === 'back') {
      away.set(
        withTiming(1, { duration: slideMs, easing: easing.sheet }, (finished) => {
          if (finished) scheduleOnRN(onSettled);
        }),
      );
    } else if (motion === 'forward') {
      away.set(1);
      away.set(
        withTiming(0, { duration: slideMs, easing: easing.sheet }, (finished) => {
          if (finished) scheduleOnRN(onSettled);
        }),
      );
    } else {
      x.set(0);
      away.set(0);
    }
  }, [away, motion, onSettled, slideMs, x]);
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { scale: 1 - BACK_SCALE * away.value }] }));
  const dimmed = useAnimatedStyle(() => ({ opacity: BACK_DIM * away.value }));
  const shown = active || motion === 'back';

  // Loading: the cover is on from the start of a load until the page says it has drawn, every load that started has
  // ended, or the limit is up.
  const [loading, setLoading] = useState(true);
  // iOS: the page asked for is not there (2026-12-24; Android's WebView has an error page of its own). 'failed': its load
  // ended so. 'late': none has come in the cover's time, and what lies in the web view may be the phone's own warning of
  // a fraudulent site, so nothing is laid over it (as in the page that only shows a site, D10). Gone as a load starts or
  // a page comes.
  const [missing, setMissing] = useState<'failed' | 'late' | null>(null);
  // Counts the loads, so that the limit of an earlier one does not end a later one's cover.
  const [loads, setLoads] = useState(0);
  // Android (audit A2-M2): the library reports each commit as a start (doUpdateVisitedHistory), and also reports a
  // load the page stopped, or one that was refused, as ended. Only the committed document's end is a loaded page; an
  // end that came before its own commit (an error page, a second tap ignored) counts when that commit comes. One end
  // is kept, until the next commit: a refused link's end, or a move within the old page (pushState), between a failed
  // load's end and its error page's commit leaves the tab on the old site, over that error page. iOS reports its
  // commits too since D115 (the patched didCommitNavigation): kept here for doc(), and the tab moves there.
  const committed = useRef<string | null>(null);
  const early = useRef<string | null>(null);
  // Loads that have started and not ended. A reload, or a page that sends the browser on, starts a second load
  // before the first is reported as ended: that end is not the end of what is being waited for.
  const open = useRef(0);
  useEffect(() => {
    if (!loading) return;
    const id = setTimeout(() => {
      open.current = 0;
      setLoading(false);
      if (Platform.OS === 'ios' && committed.current === null) setMissing('late');
    }, COVER_LIMIT);
    return () => clearTimeout(id);
  }, [loading, loads]);
  const drawn = () => {
    open.current = 0;
    setLoading(false);
  };
  // What the WebView was last told to open; links move the page on from there. And how often it was made anew (load).
  const [source, setSource] = useState(start);
  const [made, setMade] = useState(0);
  // The address it was last told to open, until another document is shown or the load fails.
  const asked = useRef<string | null>(null);
  /** The WebView alone made anew: it opens `source` as any other address, and nothing is left of what it held. */
  const makeAnew = useCallback(() => {
    committed.current = null;
    early.current = null;
    open.current = 0;
    setMissing(null);
    setLoading(true);
    setLoads((n) => n + 1);
    setMade((n) => n + 1);
  }, []);
  // The process of the page has ended, in the WebView of this number (`made`): that one is of no more use, and is taken
  // out (Android's documents: WebViewClient.onRenderProcessGone). One made anew has another number: what the one before
  // it still tells (the iPhone's library says the same of each it takes out) is not of it. It is opened again when the
  // owner asks, never by itself: a page that ends the same way each time would go round for ever.
  const [endedIn, setEndedIn] = useState<number | null>(null);
  const ended = endedIn === made;
  const tellEnded = useEffectEvent(onEnded);
  useEffect(() => {
    if (ended) tellEnded();
  }, [ended]);
  const reload = useCallback(() => {
    if (ended) {
      // Where the owner had asked to go, if the page ended before that one came; else where the tab is now: links have
      // moved the page on since it was told to open an address.
      setSource(asked.current ?? start);
      makeAnew();
    } else if (Platform.OS === 'ios' && committed.current === null) {
      // iOS: where no page has come there is none to load again (WebKit then does nothing): the address is opened anew.
      makeAnew();
    } else web.current?.reload();
  }, [ended, start, makeAnew]);
  useImperativeHandle(
    ref,
    () => ({
      goBack: () => web.current?.goBack(),
      reload,
      inject: (code) => web.current?.injectJavaScript(code),
      load: (next, byPage) => {
        if (!decideNav({ url: next }).load || !/^https?:/i.test(next)) return false;
        asked.current = next;
        if (next !== source || ended) {
          setSource(next);
          if (ended) makeAnew();
          return ended;
        }
        // The address it was told to open last time, too: the library does nothing with a source that has not changed.
        // A link of the page's own: the page moves itself, as by any other link in it, and its way back stays (J03).
        if (byPage) {
          web.current?.injectJavaScript(`window.location.href = ${JSON.stringify(next)}; true;`);
          return false;
        }
        // One the owner typed, never by a script in the page in view (window.location, as it was): a page hears of a move that starts inside
        // it, can stop it, and draw what the owner typed the address of (audit A4-L11). The WebView alone is made anew,
        // and opens it as any other address; its way back goes with it. Not this TabPage: its start is where the tab is.
        makeAnew();
        return true;
      },
      doc: () => committed.current,
    }),
    [source, ended, makeAnew, reload],
  );
  if (!WebView) return null;
  if (ended) {
    return (
      <Animated.View
        style={[styles.page, shown ? null : styles.hidden, { zIndex: active ? 1 : 0, backgroundColor: background }, moved]}
        pointerEvents={active ? 'auto' : 'none'}
        aria-hidden={!active}
      >
        <PageMissing over="page" onRetry={reload} />
      </Animated.View>
    );
  }
  return (
    <Animated.View
      style={[styles.page, shown ? null : styles.hidden, { zIndex: active ? 1 : 0, backgroundColor: background }, moved]}
      pointerEvents={active ? 'auto' : 'none'}
      aria-hidden={!active}
    >
      <WebView
        key={made}
        ref={web}
        source={{ uri: source }}
        style={{ flex: 1, backgroundColor: background }}
        injectedJavaScriptBeforeContentLoaded={`${injectedProvider({ chainId, accounts: [] })}\n${SHOWN_SCRIPT}`}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly
        injectedJavaScriptForMainFrameOnly
        onMessage={(e: WebViewMessageEvent) => (isShownMessage(e.nativeEvent.data) ? drawn() : onMessage(e))}
        // The library's own white screen with a spinner (it shows one on reload): the cover is there instead.
        renderLoading={() => <View />}
        // Android: what a load that never committed reports is no state of the page (audit A2-M2).
        onNavigationStateChange={(n: WebViewNavigation) => {
          if (Platform.OS !== 'android' || ofDocument(n.url, committed.current)) onNav(n);
        }}
        onLoadStart={(e: { nativeEvent: { url: string; mainDocumentURL?: string } }) => {
          const now = e.nativeEvent.url;
          setMissing(null);
          // iOS: the patched library reports a commit (didCommitNavigation) as a start that carries mainDocumentURL, which
          // no other start of the library's does (D115). No load starts there: the cover's count is left alone.
          if (Platform.OS === 'ios' && e.nativeEvent.mainDocumentURL) {
            asked.current = null;
            committed.current = now;
            onCommitted(now);
            return;
          }
          if (Platform.OS === 'android') {
            asked.current = null;
            committed.current = now;
            // The tab names the document shown from its commit on (D115).
            onCommitted(now);
            if (early.current !== null && ofDocument(early.current, now)) onLoaded(now);
            early.current = null;
          }
          open.current += 1;
          setLoading(true);
          setLoads((n) => n + 1);
        }}
        onLoadEnd={() => {
          open.current = Math.max(0, open.current - 1);
          if (!open.current) setLoading(false);
        }}
        // A load's end moves the tab, not onLoadEnd: that also comes after a failure (audit M5). On iOS a failed load
        // has no such end. On Android it has one, and only the end of the document committed moves the tab here;
        // another waits for its commit (audit A2-M2). iOS reports an end under the address the web view is going to,
        // which is the next site's while one the owner asked for has not started: an end that is not the committed
        // page's by its address is that page's all the same, and names it (audit A4-L42).
        onLoad={(e: { nativeEvent: { url: string } }) => {
          const end = e.nativeEvent.url;
          if (Platform.OS === 'android' && !ofDocument(end, committed.current)) early.current = end;
          else onLoaded(committed.current === null || ofDocument(end, committed.current) ? end : committed.current);
        }}
        // Android: a failed load to a site other than the page committed is no failure of that page; its error page's
        // commit moves the tab, as before. Whether Android should say so is held for the owner (audit A2-M2).
        onError={(e: { nativeEvent: { url: string }; preventDefault?: () => void }) => {
          asked.current = null;
          drawn();
          if (Platform.OS === 'android') {
            if (ofDocument(e.nativeEvent.url, committed.current)) onFailed(true);
            return;
          }
          // Not the library's own page of the error, which is white, in English, and stays over the page after it.
          e.preventDefault?.();
          setMissing(onFailed(committed.current !== null) ? null : 'failed');
        }}
        onHttpError={drawn}
        // Android, and the iPhone.
        onRenderProcessGone={() => setEndedIn(made)}
        onContentProcessDidTerminate={() => setEndedIn(made)}
        // Every navigation, top frame or not, is decided by EthPay: with originWhitelist ['*'] the library never hands a
        // URL to Linking on its own (audit L6). Nothing is opened here; the screen decides what to say or ask.
        onShouldStartLoadWithRequest={(r: { url: string; isTopFrame?: boolean }) => {
          const d = decideNav(r);
          if (!d.load) onBlocked(d, r.url);
          return d.load;
        }}
        // A link that asks for a new window gets a new tab (Android reports it only with several windows allowed).
        setSupportMultipleWindows
        onOpenWindow={(e: { nativeEvent: { targetUrl: string } }) => onOpenWindow(e.nativeEvent.targetUrl)}
        // Android: the patched library hands a download here and saves nothing (audit R2-L1, R2-L12), with the header
        // as it came for a name it could not read (audit A2-L8). iOS: with a handler, the library also only reports it.
        onFileDownload={(e: { nativeEvent: { downloadUrl: string; mimeType?: string; fileName?: string; contentDisposition?: string } }) =>
          onDownload({ url: e.nativeEvent.downloadUrl, mimeType: e.nativeEvent.mimeType, fileName: e.nativeEvent.fileName, contentDisposition: e.nativeEvent.contentDisposition })
        }
        originWhitelist={['*']}
        allowsBackForwardNavigationGestures
        mediaPlaybackRequiresUserAction
        // No camera or microphone for pages (audit R2-M2, D57): EthPay's own scanner is the only camera. Android
        // refuses in the patched library (patches/react-native-webview+14.0.1.patch).
        mediaCapturePermissionGrantType="deny"
        // Its alert and confirm, shown by the patched library with the site's name or not at all; its prompt never (A4-M5).
        pageDialogs={dialogs}
        webviewDebuggingEnabled={__DEV__}
      />
      {missing ? <PageMissing over={missing === 'late' ? 'line' : 'page'} onRetry={reload} /> : null}
      {/* Over a page that is loading: greys drifting, in place of the white of an empty page. It takes no touches. */}
      {loading ? (
        // It is there at once (the white must not show through while it comes) and leaves softly.
        <Animated.View testID="page-cover" pointerEvents="none" exiting={FadeOut.duration(260)} style={StyleSheet.absoluteFill}>
          <FlowFill flow={cover} period={5200} />
        </Animated.View>
      ) : null}
      {/* The shade of a page that has stepped back. */}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.shade, dimmed]} />
    </Animated.View>
  );
}

/**
 * Whether a document committed or loaded at `shown` is taken as the tab's page (onCommitted, onLoaded). An address
 * that is no web address and that the app never loads (another app's, 'app.uniswap.org:443', or none, as iOS sends
 * when it has no URL) is not: the tab stays where it was (audit A2-M9). On Android a refused link never commits
 * (A2-M2), but a form sent there does (Android asks nothing for a POST): its error page, which shows nothing of the
 * page. A data: document is another matter: a form sent there may commit the page itself, so it is taken as the page:
 * no site, no lock, no connection, 「読めないアドレス」, and no account (its origin is "null"). Kept on the site before,
 * it would have been drawn under that site's name, lock and connection (cross-lane review). So is a blob: document of
 * another site. One of the tab's own site (`tabUrl`) is that site's document (its origin is the site's, and it is
 * answered as the site): the tab stays on the site. A web address is the page, with its warnings, even one with a user
 * name (a form sent there).
 */
function shownAsPage(tabUrl: string, shown: string): boolean {
  const refused = /^https?:/i.test(shown) ? null : decideNav({ url: shown });
  if (!refused || refused.load) return true;
  if (refused.why === 'data-top') return true;
  if (refused.why !== 'blob-top') return false;
  const blobSite = originOf(shown.slice('blob:'.length));
  return blobSite === null || blobSite !== originOf(tabUrl);
}

/** An end reported for the document committed last (audits A2-M2, A4-L42): its address, or one on its site. */
function ofDocument(url: string, committed: string | null): boolean {
  if (committed === null) return false;
  const o = originOf(url);
  return url === committed || (o !== null && o === originOf(committed));
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // What is outside is cut off: a page on its way in from the right is not drawn over the screen's edge.
  pages: { flex: 1, overflow: 'hidden' },
  // The shadow is the edge of a page sliding in; at rest it falls outside and is cut off.
  page: { ...StyleSheet.absoluteFill, boxShadow: '-14px 0 36px rgba(0,0,0,0.32)' },
  hidden: { display: 'none' },
  shade: { backgroundColor: '#000000' },
  warn: { paddingHorizontal: 20, paddingVertical: 10 },
  warnText: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  paused: { gap: 8 },
  pausedButtons: { flexDirection: 'row', gap: 10 },
  pausedButton: { height: 40, paddingHorizontal: 16, borderRadius: 20, justifyContent: 'center' },
  pausedText: { fontSize: 15, fontWeight: '800' },
  oldWebView: { marginHorizontal: 12, marginVertical: 8 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
});
