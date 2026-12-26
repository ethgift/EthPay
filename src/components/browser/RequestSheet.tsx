import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { erc20Abi, type Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { SimulationBox } from '@/components/extensions/SimulationBox';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { useShake } from '@/components/motion/useShake';
import { Button, Icon, TextField, type IconName } from '@/components/ui';
import { AccountAvatar } from '@/components/wallet/AccountAvatar';
import { FeePanel } from '@/components/wallet/FeePanel';
import { FeeRow, feeSaid } from '@/components/wallet/FeeRow';
import type { AccountColor, AccountIcon } from '@/core/accounts/accounts';
import type { FeeQuote } from '@/core/chain/fees';
import { findNetwork, NETWORKS, type Network } from '@/core/chain/networks';
import type { Trial } from '@/core/chain/trial';
import { functionName } from '@/core/activity/activity';
import { allowedBySignature, batchKinds, callCount, isMulticall, maxRisk, noLimit, payoutsOf, rightsOf, riskOf, sendsOf, takesBack, withNumberZero, withOperators, type Decoded, type OrderAsset, type PermitEntry, type Risk } from '@/core/decode/decode';
import { networkBehind } from '@/core/decode/elsewhere';
import { addsToCoin, allowedBeside, isUnread, leadOf, movesNothing, ownTokenOf, placeOf, realSends, soldBeside, summed, tokenOf, toOthers } from '@/core/decode/lead';
import { isUniswap, saysHowMuch, siteFeeOf } from '@/core/decode/payee';
import type { Right } from '@/core/decode/rights';
import { oneLine, signInSite } from '@/core/decode/siteWords';
import { allCalls as callsOf, borrowsUpTo, gettersOf, handsOver, heaviestFirst, holdersOf, isLost, isNobody, isOfToken, takesOf, WEIGHT, weighs, weighsRight, type Strange } from '@/core/decode/weigh';
import { monotonicNow } from '@/core/guard/clock';
import { warningKind, type AppReason, type Assessment, type SigCheckInput, type SiteRequestRaw } from '@/core/extensions/sigCheck';
import { shortAddress, type Origin, type SimulationView, type Standing, type StepView } from '@/core/extensions/describe';
import { formatAmount, parseCapAmount } from '@/core/tokens/amount';
import { msg, t as tl, tr } from '@/i18n';
import { formatDateTime } from '@/i18n/dates';
import { flowGlow, flowGradient, gemFlow, useTheme } from '@/theme';
import { findContact } from '@/core/contacts/contacts';
import { alikeGetters, everyGetter, groupedLines, isKnown, knownAddresses, recipientsOf, strangenessOf, unknownFirst, unknownRecipients } from '@/core/contacts/lookalike';
import { LookalikeText, likeLabel } from '@/components/wallet/RecipientNote';
import { useJsonStore } from '@/store/jsonStore';
import { getClient } from '@/wallet/chainState';
import { feeRatioFor, setFeeRatio } from '@/wallet/feeRatio';
import type { ConfirmProof } from '@/wallet/humanCheck';
import { useStrictGuard } from '@/wallet/a11yGuard';
import { STRICT_LINE } from '@/components/wallet/A11yNotice';
import { RpcBadge } from '@/components/wallet/RpcBadge';
import { asItSays, isTried, knownToken, namesOn, useAtStake, withMarkets, type AtStake, type Named } from '@/wallet/atStake';
import { useRecipientSources } from '@/wallet/knownRecipients';
import { allowancesOf, confirmQuestion, farAway, MAYBE_MORE, onlyFee, paying, paysOnly, peopleThere, receiversOf, RECIPIENT_RISK, recipientRisk, sentences, signerPrompt, spendersOf, type ReadAs, type SheetSaid, type SheetSaw } from '@/wallet/requestFlow';
import { getContactsStore } from '@/wallet/protectedStores';
import { amountText, apart, eachNumber, MOST_TOLD, moveWhat, muchOf, nameText, nftsInWords, otherSite, tokenText, unreadWhat, type Leaves, type Unread } from '@/wallet/requestWords';
import { allowanceExcessNow, allowancesPastNow } from '@/wallet/spending';
import { useHoldSiteNotices } from '@/wallet/siteNotice';
import { useProtectedSurface } from '@/core/guard/protect';
import { publicAgree, saysNft } from '@/wallet/tokenInfoCheck';
import { MOST_DECIMALS } from '@/core/deposits';
import { cleanTokenText } from '@/core/tokens/lookalike';
import { allTokens } from '@/wallet/tokenState';
import { twinText } from '@/wallet/twinText';
import { useTwin } from '@/wallet/useTwin';

import { AI_PANEL_LABEL, AiCheckBox, AiCheckPanel, useSigCheckAvailable, type AiCheckPhase } from './AiCheck';
import {
  allInList,
  allOfThese,
  allowanceBox,
  allowanceTitle,
  canTellLimit,
  collectionBox,
  collectionTitle,
  countText,
  exactLines,
  HOW_MUCH_LENT,
  knownFirst,
  letText,
  nftText,
  partyLabel,
  rightAmounts,
  rightBeside,
  rightInLine,
  rightRows,
  rightTitle,
  rightWords,
  siteFeeWords,
  trialBox,
  trialLines,
  trialWords,
  type RightRead,
  type Says,
  type Title,
} from './amountWords';
import type { SigCheckOutcome } from '@/wallet/sigCheck';
import { FEE_OVER, Fees } from './Fees';
import { browserLook } from './sheetLook';
import { SignedContent, SignedText } from './SignedText';
import { SiteName } from './SiteName';

export type SheetRequest =
  | { kind: 'connect'; host: string; accountName: string }
  | { kind: 'switch-chain'; host: string; to: Network }
  /** The site asks to be allowed to notify (docs/SITE_NOTIFY.md). Shown with the globe, never the site's own icon (audit R2-L7). */
  | { kind: 'notify'; host: string }
  /** After the yes to a site's timers, on a phone that would show them late: the way to the phone's setting for exact times. */
  | { kind: 'exact-times'; host: string }
  | {
      kind: 'sign';
      host: string;
      decoded: Decoded;
      isTransaction: boolean;
      fee: FeeQuote | null;
      /** A site's transaction whose fee could not be worked out: the row says so, and a tap asks again (onRetryFee). */
      feeFailed?: boolean;
      /** Why, where it is known: it stands in that row instead of 「見積もれませんでした」 (audit A4-J197). */
      feeWhy?: string;
      feeSymbol: string;
      /** The account that would sign: a move of tokens out of it is said to be a send (audit H2). */
      self?: Address;
      /**
       * A site's request: the account that signs, shown on the sheet and named in the PIN's question (audit R2-L5);
       * `inUse`, the account in use, set only when it is another one.
       */
      signer?: { name: string; address: Address; icon: AccountIcon; color: AccountColor; inUse?: string };
      /**
       * A site's transaction to the signing account itself, while the network's RPCs are asked whether the account
       * runs code (audit A2-M4): the swipe waits for their answer as for the fee. The answer may turn the sheet red.
       * The same for a call that carries coin, asked of its target: with no code there, it is a plain send (A2-L22).
       */
      reading?: boolean;
      /**
       * What trying a site's transaction showed (chain/trial.ts), for one whose amounts are not all in its data
       * (isTried of atStake.ts): null while it is being tried, the swipe waits for it as for the fee; left out where
       * nothing is tried (the owner's decision D8 of 2026-12-24: every request sheet says the amount it touches).
       */
      trial?: Trial | null;
      /** The sheet is up again after the owner's yes: tried once more, right before it was signed, more would have left them. Nothing was sent (D8). */
      changed?: true;
      /** Set when the request is a step of one of the owner's extensions and not a site's. */
      extension?: ExtensionRequest;
      /** A site's request as it sent it, its typed data the very text that is signed: くわしく見る shows from it what the app does not read (audit A4-I29), and the owner's own AI is shown it if they ask for a check (AiCheck.tsx). */
      raw?: SiteRequestRaw;
    };

/**
 * A step of an extension (AI拡張): the recipe knows the function being
 * called, so the sheet names it and lists its values, and shows what trying
 * it on the node found.
 */
export type ExtensionRequest = {
  /** The extension's name. */
  name: string;
  view: StepView;
  /** What trying this step showed; null while it is being tried (the swipe waits for it). */
  simulation: SimulationView | null;
  /** The token of a send or an allowance, when the run already knows its symbol and decimals: the heading uses these, and does not guess. */
  token?: TokenInfo;
};

/**
 * How dangerous the sheet treats a request as: an extension's step is red
 * when its contract's source is not published, or when it would fail; and
 * never shown as plainly safe (the green tick) when an address the
 * extension wrote in is handed over as a value, as a token sent to it.
 */
export function sheetRisk(request: Extract<SheetRequest, { kind: 'sign' }>): Risk {
  const ext = request.extension;
  if (ext && (ext.view.contract.standing === 'unknown' || ext.simulation?.kind === 'fails')) return 'danger';
  const risk = riskOf(request.decoded);
  if (ext && risk === 'safe' && ext.view.fixed.some((f) => f.as === 'value')) return 'caution';
  return risk;
}

type Answer = { approveAmount?: bigint; saw?: SheetSaw; proof?: ConfirmProof; feeRatio?: number; said?: SheetSaid };

type Props = {
  request: SheetRequest | null;
  /**
   * The app's own number for the request on the sheet (audit L5): the sheet starts afresh when it changes, not when
   * the same request comes back with its fee, and an answer carries it, so it is not taken for another request's.
   */
  requestKey?: number;
  /**
   * For a signature or a transaction: `saw` is what the sheet found when it was swiped, for whether Face ID or the PIN is
   * asked (audit L8; none of an extension's step, which its run looks at itself), and
   * `proof` how the swipe was confirmed (a screen reader's double tap has passed パスワード認証 already); `said`, what
   * the sheet has said that the request alone does not tell, for the question after the swipe (requestFlow.ts).
   */
  onApprove: (opts?: Answer & { requestKey?: number }) => void;
  onReject: () => void;
  /** A tap on the fee row of a transaction whose fee could not be worked out (`feeFailed`): estimate it again. */
  onRetryFee?: () => void;
  /**
   * In the browser: whether the site that asks can see an address. The sheet is then drawn as the browser's sheets
   * are (sheetLook): on the bar's ground, the line round it flowing for a connected site and grey for one that is
   * not. Left out where no site asks (an extension's run): a white sheet with the flowing line.
   */
  connected?: boolean;
  /**
   * The request stays, but its sheet is not drawn for now (another wallet screen lies over the browser, D119): what the
   * owner did on it (an amount typed, details opened, a fee chosen) is kept for when it comes back; its buttons and
   * swipe then wait again before they take a tap (audit L25, M17).
   */
  hidden?: boolean;
};

/**
 * `unread`: what the chain said of the contract was not a token's symbol and decimals. 'nft' when it says it is an
 * NFT collection (ERC-721 shares approve's first four bytes, and its "amount" is the number of one NFT); 'unknown'
 * when it could not be read at all. Either way nothing is said in token amounts.
 */
type TokenInfo = { symbol: string; decimals: number; unread?: Unread };

/** As many as a token can have: a contract can say 2^53 - 1, and the sheet would end the app while it is drawn. */
const isDecimals = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= MOST_DECIMALS;

/**
 * Symbol and decimals of a token: the owner's list first, then the one the app carries, then the chain (nobody is asked
 * about a token the wallet knows: while no server answered, the sheet called it one that cannot be read, and the question
 * after the swipe knew its name). The chain's symbol is whatever the contract says: without the characters that are drawn
 * as nothing or turn the line around, which would reach the sentences beside it, as in the history; one with nothing left
 * is not read (audit A4-J239).
 */
function useTokenInfo(network: Network | null, address: Address | null): TokenInfo | null {
  const [info, setInfo] = useState<{ key: string; value: TokenInfo } | null>(null);
  const key = `${network?.id}:${address}`;
  useEffect(() => {
    if (!network || !address) return;
    const known = allTokens(network.id).find((x) => x.address?.toLowerCase() === address.toLowerCase()) ?? knownToken(network, address);
    let live = true;
    if (known) {
      Promise.resolve().then(() => live && setInfo({ key, value: { symbol: known.symbol, decimals: known.decimals } }));
    } else {
      const c = getClient(network.id);
      // A collection that says it is an NFT one is one, whatever else it answers (some answer decimals too).
      const nft = saysNft(network.id, address);
      // Not one RPC's word (audit A2-L33): the network's public RPCs are asked the same alongside, and a token one of
      // them reads otherwise, or says is no token, is shown as one that could not be read (a lying 18 decimals would
      // make 5,000 USDC dust).
      const agreed = publicAgree(network.id, address);
      Promise.resolve()
        .then(() =>
          Promise.all([
            c.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
            c.readContract({ address, abi: erc20Abi, functionName: 'decimals' }),
            nft,
          ]),
        )
        .then(async ([symbol, decimals, isNft]) => [symbol, decimals, isNft, isNft || (await agreed({ symbol: String(symbol), decimals: Number(decimals) }))] as const)
        .then(([symbol, decimals, isNft, same]) => [cleanTokenText(String(symbol), 12), decimals, isNft, same] as const)
        .then(
          ([symbol, decimals, isNft, same]) =>
            live &&
            setInfo({ key, value: isNft ? { symbol: 'NFT', decimals: 0, unread: 'nft' } : same && symbol && isDecimals(Number(decimals)) ? { symbol, decimals: Number(decimals) } : { symbol: tl('トークン'), decimals: 0, unread: 'unknown' } }),
          // Nothing read: no symbol and no decimals are made up (18 decimals would make an NFT's number look like dust).
          () => void nft.then((isNft) => live && setInfo({ key, value: { symbol: tl('トークン'), decimals: 0, unread: isNft ? 'nft' : 'unknown' } })),
        );
    }
    return () => {
      live = false;
    };
  }, [key, network, address]);
  return info?.key === key ? info.value : null;
}

/** How long what the sheet shows has to be on screen before its buttons take a tap (audit L25, A4-I6). */
export const SETTLE_MS = 500;
/** How long after the swipe is on screen before it takes a finger (audit M17, D72). */
export const ARM_MS = 700;

/**
 * A tap counts only once what it lands on has been on screen for SETTLE_MS (audit L25): a second tap meant for
 * つなぐ must not land on 受け取る of the request shown in its place. `box` goes on the view that holds the content:
 * the wait starts when the phone says it is laid out, not when the app has made it ready (audit A4-I6: a page may hold
 * the phone's screen in between), as SwipeToConfirm's does.
 */
function useSettledTap(about: unknown, phase = '') {
  const since = useRef(Number.POSITIVE_INFINITY);
  const laidOut = useRef(false);
  const start = useCallback(() => {
    if (laidOut.current) return;
    laidOut.current = true;
    since.current = monotonicNow().ms;
  }, []);
  // The view taken away (another request drawn anew, or nothing drawn): the next one has yet to be laid out.
  const ref = useCallback((view: unknown) => {
    if (view) return;
    laidOut.current = false;
    since.current = Number.POSITIVE_INFINITY;
  }, []);
  // Changed in place, in a view that is on screen: the wait starts again at once. Before the phone draws the change
  // (a layout effect), so that this never comes after the new view's own layout.
  // `phase`: a change in the sheet's own content that moves its buttons (the AI's box growing, the sheet drawn again
  // after the AI's panel): the wait starts again.
  useLayoutEffect(() => {
    if (laidOut.current) since.current = monotonicNow().ms;
  }, [about, phase]);
  const settled = (fn: () => void) => () => {
    // A tap on what was never said to be laid out: it is on screen, then. That tap does not count, but the wait starts,
    // so that the buttons cannot stay dead.
    start();
    if (monotonicNow().ms - since.current >= SETTLE_MS) fn();
  };
  return { settled, box: { ref, onLayout: start, testID: 'request-box' } };
}

/**
 * 3-1 署名の確認 and 7-5 サイトとの接続, as one bottom sheet. Dangerous
 * requests (unlimited approve, Permit, setApprovalForAll, orders, unreadable
 * signatures, sign-in for another site) turn red and shake; the main button
 * is then ことわる and allowing needs the red swipe.
 */
export function RequestSheet({ request: asked, requestKey, onApprove: answer, onReject, onRetryFee, network, connected, hidden }: Props & { network: Network }) {
  // What is drawn: nothing while hidden (D119). What the sheet is about goes by what is asked (`about`, below).
  const request = hidden ? null : asked;
  const onApprove = (opts?: Answer) => answer(requestKey === undefined ? opts : { ...opts, requestKey });
  const t = useTheme();
  // No site's notice over a request (audit L27): they wait until the sheet has gone.
  useHoldSiteNotices(!!request);
  // Other apps' windows kept off the sheet while it asks (audit L34).
  useProtectedSurface('request', !!request);
  // An accessibility service the app does not know is on: every request is confirmed (audit R2-H1).
  const strict = useStrictGuard();
  const { style: shakeStyle, shake } = useShake();
  const [details, setDetails] = useState(false);
  const [capText, setCapText] = useState('');
  // The fee sheet, in place of the request (audit M12): the ratio chosen there is what the swipe approves.
  const [feeOpen, setFeeOpen] = useState(false);
  const [ratio, setRatio] = useState(() => feeRatioFor(network.id));
  // The owner's own AI on the request (AiCheck.tsx): its whole answer, in place of the sheet, as the fee's is.
  // Tied to the reading it was opened for (review of the fixes, B5-1): once the reading changes, it is closed.
  const [aiOpen, setAiOpen] = useState<{ of: string; assessment: Assessment } | null>(null);
  // A finished check, for the reading it was made of (the request, its risk and warning): kept while its panel is open.
  const [aiDone, setAiDone] = useState<{ of: string; outcome: SigCheckOutcome } | null>(null);
  // Where the AI's box is (idle, running, done): its size changes move the buttons below it.
  const [aiPhase, setAiPhase] = useState<AiCheckPhase>('idle');
  const aiName = useSigCheckAvailable();
  // Who a site's request pays (audit M16): yellow for an address the owner does not know, red for one that looks like
  // an address the owner knows without being it. (An extension's step is held to its own rule, extensionRun.)
  const sources = useRecipientSources();
  const signedBy = request?.kind === 'sign' && !request.extension ? (request.self ?? null) : undefined;
  const knownFrom = useMemo(() => (signedBy ? { ...sources, self: signedBy } : sources), [sources, signedBy]);
  const known = useMemo(() => knownAddresses(knownFrom), [knownFrom]);
  // Of several who get something, those whom the owner does not know are spoken of first (D8). (Not of an extension's step.)
  const strange = useMemo(() => (signedBy === undefined ? undefined : strangenessOf(known, signedBy ?? undefined)), [known, signedBy]);
  const lead0 = request?.kind === 'sign' ? leadOf(request.decoded, false, strange) : null;
  // (Of several that one signature takes back, one that the wallet does not know, wherever a site puts it: that is read.)
  const back0 = request?.kind === 'sign' && request.decoded.kind === 'permit' && request.decoded.revoke ? (request.decoded.batch ?? []) : [];
  const tokenAddr = request?.kind === 'sign' ? (back0.find((x) => !knownToken(network, x.token))?.token ?? tokenOf(request.decoded, strange)) : null;
  // An extension's step brings what its run knows of the token. When that is nothing (it could not be read), the
  // heading says the bare number and the token's address, and does not guess (a token's own symbol is whatever it
  // calls itself, and 18 decimals may be far off).
  const ext0 = request?.kind === 'sign' ? request.extension : undefined;
  const extToken = ext0 ? (ext0.token ?? (tokenAddr ? { symbol: tl('（{address} のトークン。送る数のまま）', { address: shortAddress(tokenAddr) }), decimals: 0 } : null)) : undefined;
  const read = useTokenInfo(network, extToken === undefined ? tokenAddr : null);
  const token = extToken ?? read;
  // The batch's own token when an allowance of another one leads it (Permit2's form names one itself): what is sent,
  // moved and allowed beside it is of this one (audit A4-J235). Else what a vault's or Aave's call pays someone else
  // with, or the title's call names: the first of these that the wallet does not know (audit A4-C332), whatever else the
  // sheet reads. (Beside a speck of USDC the 900 shares that went to somebody 「読めません」.)
  const ownAddr = request?.kind === 'sign' && !ext0 ? ownTokenOf(request.decoded) : null;
  const beside = ownAddr !== null && ownAddr !== tokenAddr;
  const named0 = request?.kind === 'sign' && !ext0 ? [...takenOf(request.decoded).map((x) => x.token), ...[lead0 && namedBy(lead0, network)].flatMap((x) => x ?? [])] : [];
  const takenAddr = beside ? ownAddr : (named0.find((a) => !isSelf(a, tokenAddr ?? undefined) && !knownToken(network, a)) ?? (tokenAddr === null ? (named0[0] ?? null) : null));
  const taken = useTokenInfo(network, takenAddr);
  // What an allowance without a limit reaches now, and what lies where a lasting right is given: read once for each
  // request (the owner's decision D8 of 2026-12-24). Of what is asked and not of what is drawn, so that a sheet put back
  // on the screen (D119) does not ask again.
  const fromSite = asked?.kind === 'sign' && !asked.extension ? asked : null;
  const stake = useAtStake(requestKey, fromSite?.decoded ?? null, network, fromSite?.self);
  // A site's send or allowance on a contract that is not read as a token (an NFT, or nothing read) is red. (So are several
  // tokens taken back by one signature, where the wallet does not know two of them: only one is read, and at an NFT's
  // contract 0 is a number.)
  const unread = extToken === undefined ? (read?.unread ?? null) : null;
  const notAllRead = back0.some((x) => !isSelf(x.token, tokenAddr ?? undefined) && !knownToken(network, x.token));
  // An allowance of 0 at a contract that is not read as a token gives the use of the NFT number 0 (withNumberZero). (Of one
  // that is still being read that is not known: the swipe waits.)
  const isToken = (a: Address, on?: 'base' | null): boolean => {
    const at = on === undefined ? network : on && NETWORKS[on];
    if (at && knownToken(at, a)) return true;
    const asRead = on !== undefined ? undefined : isSelf(a, tokenAddr ?? undefined) ? read : isSelf(a, takenAddr ?? undefined) ? taken : undefined;
    return asRead !== undefined && !asRead?.unread;
  };
  const payeeRisk: Risk = request?.kind === 'sign' && !request.extension ? RECIPIENT_RISK[recipientRisk(withNumberZero(request.decoded, isToken), knownFrom)] : 'safe';
  const risk = request?.kind === 'sign' ? maxRisk(unread || notAllRead ? 'danger' : sheetRisk(request), payeeRisk) : 'safe';
  const contacts = useJsonStore(getContactsStore());
  const twinTo = useTwin(sources.history);

  // What the sheet is about. A step of an extension is the same step while its fee and its trial arrive (they
  // come as new request objects), and so is a site's request (by the app's number for it, audit L5): the details
  // the owner opened, and an amount typed there, stay; a red sheet shakes once.
  const about: unknown = asked?.kind === 'sign' && asked.extension ? asked.extension.view : asked && requestKey !== undefined ? requestKey : asked;
  const [seen, setSeen] = useState<unknown>(null);
  if (about !== seen) {
    setSeen(about);
    setDetails(false);
    setCapText('');
    setFeeOpen(false);
    setAiOpen(null);
    setAiDone(null);
    setAiPhase('idle');
    setRatio(feeRatioFor(network.id));
  }
  // Shown again after being hidden: it shakes again, and its buttons wait again (D119).
  const drawn = request ? about : null;
  // Back from the AI's panel, the sheet is drawn anew: a red one shakes again.
  const panelUp = !!aiOpen;
  useEffect(() => {
    if (risk === 'danger' && drawn && !panelUp) shake();
  }, [risk, drawn, shake, panelUp]);
  const { settled, box } = useSettledTap(drawn, `${panelUp ? 'panel' : 'sheet'}:${aiPhase}`);
  // Another request is drawn anew, not changed in place under the owner's finger (audit L25).
  const contentKey = requestKey ?? 0;

  if (!request) return <BottomSheet visible={false} onClose={onReject}>{null}</BottomSheet>;
  const look = connected === undefined ? PLAIN : browserLook(t.scheme, connected);
  // The quiet boxes in the sheet: the background's colour on a white sheet, white on the browser's pale one.
  const plate = connected === undefined ? t.colors.bg : t.colors.surface;

  // Every request sheet asks other apps' picture-in-picture windows to keep clear of it (Android 13+; D142, A2-L59).
  if (request.kind === 'connect') {
    return (
      <BottomSheet {...look} visible keepClear scrollKey={contentKey} onClose={onReject} dismissOnScrim={false} accessibilityLabel={tl('このサイトとつなぎますか')}>
        <View key={contentKey} {...box} style={{ gap: 22 }}>
          <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 26 }]}>{tl('このサイトと\nつなぎますか？')}</Text>
          <View style={styles.pair}>
            <View style={styles.side}>
              <View style={[styles.siteIcon, { backgroundColor: plate }]}>
                <Icon name="globe" size={32} color={t.colors.sub} />
              </View>
            </View>
            <View style={styles.between}>
              <Icon name="doubleChevron" color={t.colors.sub} />
            </View>
            <View style={styles.side}>
              <View style={[styles.siteIcon, { backgroundImage: flowGradient(t.flow.brand, 135), boxShadow: flowGlow(t.flow.brand, t.scheme) }]}>
                <Icon name="user" size={32} color={t.colors.onAction} />
              </View>
              <Text style={[styles.sideText, { color: t.colors.ink }]}>{request.accountName}</Text>
            </View>
          </View>
          {/* Over the whole width, below both: in half of it a long name lost its beginning (audit A4-C270). */}
          <SiteName site={request.host} size={17} align="center" whole />
          <View style={{ gap: 10 }}>
            <Line icon="check" color={t.colors.ok} text={tl('アドレスと残高が見える')} />
            <Line icon="check" color={t.colors.ok} text={tl('お金は動かない')} />
          </View>
          {strict ? <Text style={[styles.strict, { color: t.colors.sub }]}>{tl(STRICT_LINE)}</Text> : null}
          <Button label={tl('つなぐ')} onPress={settled(() => onApprove())} />
          <Button label={tl('やめる')} variant="secondary" onPress={settled(onReject)} />
        </View>
      </BottomSheet>
    );
  }

  if (request.kind === 'notify') {
    return (
      <BottomSheet {...look} visible keepClear scrollKey={contentKey} onClose={onReject} dismissOnScrim={false} accessibilityLabel={tl('このサイトの通知を受け取りますか')}>
        <View key={contentKey} {...box} style={{ gap: 22 }}>
          <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 26 }]}>{tl('このサイトの\n通知を受け取りますか？')}</Text>
          <View style={styles.pair}>
            <View style={styles.side}>
              {/* The globe, as on the connect sheet: a site's chosen icon could be the wallet's gem (audit R2-L7). */}
              <View style={[styles.siteIcon, { backgroundColor: plate }]}>
                <Icon name="globe" size={32} color={t.colors.sub} />
              </View>
            </View>
            <View style={styles.between}>
              <Icon name="doubleChevron" color={t.colors.sub} />
            </View>
            <View style={styles.side}>
              <View style={[styles.siteIcon, { backgroundImage: flowGradient(t.flow.brand, 135), boxShadow: flowGlow(t.flow.brand, t.scheme) }]}>
                <Icon name="bell" size={32} color={t.colors.onAction} />
              </View>
              <Text style={[styles.sideText, { color: t.colors.ink }]}>{tl('このスマホ')}</Text>
            </View>
          </View>
          {/* Over the whole width, below both: in half of it a long name lost its beginning (audit A4-C270). */}
          <SiteName site={request.host} size={17} align="center" whole />
          <View style={{ gap: 10 }}>
            <Line icon="check" color={t.colors.ok} text={tl('決めた時刻に、スマホの通知が出る（30日先まで）')} />
            <Line icon="check" color={t.colors.ok} text={tl('別のページにいても、お知らせが出る')} />
            <Line icon="check" color={t.colors.ok} text={tl('このサイトの文が、EthPay の通知として出る')} />
            <Line icon="check" color={t.colors.ok} text={tl('通知の題に、このサイトの名前が付く')} />
          </View>
          <Button label={tl('受け取る')} onPress={settled(() => onApprove())} />
          <Button label={tl('やめる')} variant="secondary" onPress={settled(onReject)} />
        </View>
      </BottomSheet>
    );
  }

  if (request.kind === 'exact-times') {
    return (
      <BottomSheet {...look} visible keepClear scrollKey={contentKey} onClose={onReject} dismissOnScrim={false} accessibilityLabel={tl('時刻ちょうどに知らせますか')}>
        <View key={contentKey} {...box} style={{ gap: 22 }}>
          <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 26 }]}>{tl('時刻ちょうどに\n知らせますか？')}</Text>
          <View style={[styles.siteIcon, styles.alone, { backgroundImage: flowGradient(t.flow.brand, 135), boxShadow: flowGlow(t.flow.brand, t.scheme) }]}>
            <Icon name="hourglass" size={34} color={t.colors.onAction} />
          </View>
          <View style={{ gap: 10 }}>
            <Line icon="check" color={t.colors.ok} text={tl('次の画面で、EthPay を許可する')} />
            <Line icon="warning" color={t.colors.warn} text={tl('許可しないと、通知がおくれる')} />
          </View>
          <Button label={tl('設定を開く')} onPress={settled(() => onApprove())} />
          <Button label={tl('あとで')} variant="secondary" onPress={settled(onReject)} />
        </View>
      </BottomSheet>
    );
  }

  if (request.kind === 'switch-chain') {
    return (
      <BottomSheet {...look} visible keepClear scrollKey={contentKey} onClose={onReject} dismissOnScrim={false} accessibilityLabel={tl('ネットワークの切り替え')}>
        <View key={contentKey} {...box} style={{ gap: 18 }}>
          <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 24 }]}>
            {tl('ネットワークを\n{network} に切り替えますか？', { network: request.to.name })}
          </Text>
          <Text style={[styles.note, styles.center, { color: t.colors.sub }]}>{tl('{site} からの依頼です', { site: siteWhole(request.host) })}</Text>
          <Button label={tl('切り替える')} onPress={settled(() => onApprove())} />
          <Button label={tl('やめる')} variant="secondary" onPress={settled(onReject)} />
        </View>
      </BottomSheet>
    );
  }

  const ext = request.extension ?? null;
  // Of several who receive, those the owner does not know first (audit A4-C280).
  const plain = unknownFirst(request.decoded, known, request.self);
  // What the sheet speaks of. The allowance of everything that a market of Compound III takes is the right it gives there
  // (D7), and one of 0 may be the use of an NFT, or an operator's of all of them; the question after the swipe says the same. Whether it comes, the AI and
  // the signature go by the request as it is (`plain`; and `saw`, below).
  const isNft = (a: Address): boolean => (isSelf(a, tokenAddr ?? undefined) ? read : isSelf(a, takenAddr ?? undefined) ? taken : null)?.unread === 'nft';
  const d = ext ? plain : withMarkets(withNumberZero(withOperators(plain, isNft), isToken), network.id, stake);
  // A batch's own sends, moves and allowances are of its own token, not of the one that leads the sheet (audit A4-J235).
  const own = beside ? taken : token;
  const ownUnread = beside ? (taken?.unread ?? null) : unread;
  const danger = risk === 'danger';
  // An extension's allowance is the amount typed on its own screen: there is nothing to lower here.
  // The owner may lower a plain approve. An "increase" adds to what is already allowed, so a number typed there
  // would not be a limit: it is not offered. Nor for approveAndCall or an operator: a lowered one would be written
  // out as a plain approve (audit A2-M8). Nor for one that takes back what was allowed: a number would make it give again.
  const approveEditable = d.kind === 'approve' && !d.increase && d.via !== 'permit2' && !d.form && token !== null && !unread && !ext && !takesBack(d);
  // An extension's step is tried on the node first; the swipe waits for the answer, and is not offered for a step that would fail.
  // A site's send or allowance waits for its token to be read too: until then the sheet cannot say what moves. A call
  // to the account itself waits for what the chain says of the account (audit A2-M4), and a call that carries coin for
  // what it says of its target (audit A2-L22).
  // So does one while it is being tried, and while what it puts at stake is being read (D8).
  const tried = !ext && request.isTransaction && isTried(plain);
  const reading = (tokenAddr !== null && token === null) || (takenAddr !== null && taken === null) || !!request.reading || (!ext && stake.reading) || (tried && request.trial === null);
  const waiting = reading || (request.isTransaction && (!request.fee || (!!ext && !ext.simulation)));
  const fails = ext?.simulation?.kind === 'fails';
  // Read the same in every language: a "," that may be a decimal mark is refused, never taken as thousands (D164).
  const cap = approveEditable && capText ? parseCapAmount(capText, token!.decimals) : null;
  // A limit typed but not read (the field red): nothing is approved until it is typed again or cleared, never the
  // site's own amount in its place (D164).
  const capBad = approveEditable && !!capText && cap === null;
  // Kept open while it is red, so the reason the swipe waits stays in view.
  const detailsOpen = details || capBad;
  // With a cap typed in, the question is about that amount, not "everything"; so are the warning and the details (audit
  // A4-J201), and whether Face ID or the PIN is asked. Its colour goes by what the site asked for.
  const lowered = (x: Decoded): Decoded => (x.kind === 'approve' && cap !== null ? { ...x, amount: cap, unlimited: noLimit(cap) } : x);
  const shown = lowered(d);
  const strong = (text: string) => <Text style={{ color: danger ? t.colors.danger : t.colors.accent }}>{text}</Text>;
  const allRead = [...(token && !unread ? [{ ...token, address: tokenAddr }] : []), ...(taken && !taken.unread ? [{ ...taken, address: takenAddr }] : [])];
  const listed = namesOn();
  // (One the wallet does not know: by its own word, and told from the one it may call itself like.)
  const byItself = (address: Address | null, x: TokenInfo | null): ReadAs[] =>
    ext || !address || !x || listed(network, address) ? [] : [x.unread ? { address, unread: x.unread } : { address, name: asItSays(network, address, x) }];
  const readAs = [...byItself(tokenAddr, token), ...byItself(takenAddr, taken)];
  const nameOn = (on: Network['id'], a: Address): Named | null => {
    const at = on === network.id ? network : findNetwork(on);
    return (at && listed(at, a)) ?? (at === network ? (readAs.find((x) => isSelf(x.address, a))?.name ?? null) : null);
  };
  const facts: Facts | null = strange ? { on: network.id, stake, name: nameOn, strange } : null;
  // What the title's token is called, and a multicall's own. (One that is not read has a word in place of a name.)
  const nameOf = (address: Address | null, x: TokenInfo | null): Named | null => x && ((address && facts?.name(network.id, address)) || x);
  const ours = beside ? nameOf(takenAddr, taken) : nameOf(tokenAddr, token);
  // What was read of each token, by its address: an amount is said in the units of its own (audit A4-J234, A4-J235). (Of
  // one that calls itself like another only the number as it is written.)
  const reads: ReadToken[] = allRead.flatMap(({ address, ...x }) => {
    const name = nameOf(address, x)!;
    return name.posing ? [] : [{ symbol: nameText(name), decimals: name.decimals, address }];
  });
  // Of a multicall, what lets go of something: not what the account that signs sends or allows to itself, nor an allowance
  // for nobody. The title, the amounts and those who get something are of these; how many calls there are, and くわしく見る,
  // of all of them.
  const letting = (x: Decoded): Decoded => (facts && x.kind === 'batch' ? { ...x, calls: [...toOthers(callsOf(x), facts.strange, !!ownUnread)] } : x);
  const going = letting(d);
  const overLimit = pastTheAmount(letting(shown), network);
  const sheetLead = (x: Decoded) => leadOf(x, ownAddr !== null && !!ownUnread, strange);
  const lead = sheetLead(d);
  // (The title may be of the multicall's own token though another one led the request as it came: when an allowance of 0
  // turns out to be the use of an NFT.)
  const ofOwn = beside && isOfToken(lead) && isSelf(lead.token, takenAddr ?? undefined);
  const lone = ofOwn ? ours : nameOf(tokenAddr, token);
  const titleUnread = ofOwn ? ownUnread : unread;
  // What trying the request showed (D8), beside what its own data says: in the title where that names nothing else, and below.
  const says = facts && tried ? saysOf(going, lead, facts, ownUnread, request.self) : null;
  const place = placeOf(d, lead, strange, !!ownUnread);
  const trial = says ? trialWords(request.trial, says, coinOf(network), place) : null;
  const titleOf = (x: Decoded, b: (text: string) => ReactNode): Title =>
    trial?.title ? tr('サイトの操作で\n{strong} 出ていく見込みです', { strong: b(trial.title) }) : titleFor(x.kind === 'batch' ? lead : x, lone, network, b, ext?.view, titleUnread, request.self, facts);
  const title = titleOf(shown, strong);
  // The token sends in a batch that a red call leads: the title speaks of that call, so what they move in all is said
  // below it (audit A4-L62). So are the other moves out of the owner's holding: an NFT's number was nowhere (audit
  // A4-C281).
  const sends = sendsOf(ext ? d : inOrder(going, !!ownUnread));
  // (Not where the title is of all of them: placeOf.)
  const sent = realSends(d, strange, !!ownUnread).length && lead.kind !== 'send-token' && !(lead === d && place === 'own') && riskOf(lead) === 'danger' && !ownUnread ? sumOf(sends) : null;
  const besides = d.kind === 'batch' ? sentences(...otherMoves(going, lead, ours, sent, ownUnread, request.self, !!ext), ...orderLines(d, lead, facts)) : '';
  const theirs = d.kind === 'batch' && !ext ? theirMoves(d, lead, ours, ownUnread, request.self) : '';
  // Everyone it pays whom the owner does not know: each shown whole, by fours, to be compared (audit M16, A4-L62), the
  // one who is sent the most first. A meta-transaction's send is weighed as a send is (audit A2-L22, D114).
  const strangers = ext ? [] : unknownRecipients(inOrder(paying(going), !!ownUnread), known);
  // Those who get something else than a send, and only look like somebody the owner knows: whole too, with the same words.
  const alikes = ext ? [] : alikeGetters(paying(d), known).filter((x) => !strangers.some((y) => isSelf(y.address, x.address)));
  // Who an allowance is given to (audit A4-I26): on the sheet, whole (the owner's decision D29 of 2026-12-26), and left out
  // of the details; for a multicall, only in their list of calls once they are open: never twice. An extension's step names
  // it itself.
  // Of a multicall, everyone an allowance in it is given to, those whom the owner does not know first, then the one who
  // gets the most, whatever leads it (audit A4-C281, J07). (One of 0 gives nobody anything, of a token.)
  const spenders: Address[] =
    !facts || (takesBack(d) && !unread) ? [] : d.kind === 'batch' ? spendersOf(allowancesOf(callsOf(going), (at) => !!nameOn(network.id, at)), facts.strange) : [allowedBy(d) ?? []].flat();
  // Everyone who is whole in red, each once; not again among those above or below (D3: nothing twice on one screen).
  const parties = partiesOf(d, lead, spenders, facts, request.self, alikes.map((x) => x.address), ext ? [] : siteFeeOf(plain)?.to);
  const isParty = (a: Address) => parties.some((x) => x.to !== null && isSelf(x.to, a));
  // Another account of this wallet, by the name it has there: only one whose address the vault gave (audit L31).
  const nameOfOwn = (a: Address): string | undefined => (ext || isSelf(a, request.self) ? undefined : sources.own.find((x) => isSelf(x.address, a))?.name);
  const recipient = lead.kind === 'send-native' || lead.kind === 'send-token' || lead.kind === 'signed-transfer' || lead.kind === 'move' ? lead.to : null;
  // The others it pays, each in a row: the sheet's own recipient, and those of every send in a batch, and of every move of a
  // site's: a friend who got a token by transferFrom, or an NFT, stood nowhere on the sheet.
  const paid = [...(recipient ? [recipient] : []), ...(ext ? sends.map((x) => x.to) : recipientsOf(inOrder(going, !!ownUnread)))].filter(
    (a, i, all) => all.findIndex((b) => isSelf(b, a)) === i && !strangers.some((x) => isSelf(x.address, a)) && !isParty(a),
  );
  // Who only looks like an address that the owner knows, however they get something: the warning is right under each of
  // them (it stood under somebody else).
  const doubles = [...alikes, ...strangers.flatMap(({ address, like }) => (like ? [{ address, like }] : []))];
  const likeOf = (a: Address) => doubles.find((x) => isSelf(x.like.address, a))?.like;
  // Who is whole in red by their name: those who get a right, or an allowance (the owner may know them), the two of such a
  // pair, and another account of the owner's, whatever it gets.
  const partyName = (x: Party): string | undefined => {
    if (!x.to) return undefined;
    const like = likeOf(x.to);
    const isNamed = x.right || x.sent || like || doubles.some((y) => isSelf(y.address, x.to!));
    return (isNamed && findContact(contacts, x.to)?.name) || nameOfOwn(x.to) || (like && likeLabel(like));
  };
  // The address that one looks like is whole in the warning, but where the sheet has it whole already, by its name (D3):
  // where it gets something itself, or in a warning before.
  const inTurn = [...parties.flatMap((x) => doubles.filter((y) => x.to && isSelf(y.address, x.to))), ...doubles.filter((x) => !isParty(x.address))];
  const lookalikeWarning = (a: Address) => {
    const at = inTurn.findIndex((x) => isSelf(x.address, a));
    if (at < 0) return null;
    const { address, like } = inTurn[at];
    const isWhole = isParty(like.address) || strangers.some((x) => isSelf(x.address, like.address)) || inTurn.slice(0, at).some((x) => isSelf(x.like.address, like.address));
    // (Not where another one here is called the same: 「前に送ったアドレス」.)
    const named = isWhole && !doubles.some((x) => !isSelf(x.like.address, like.address) && likeLabel(x.like) === likeLabel(like));
    return (
      <View style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]}>
        <LookalikeText like={like} address={address} named={named} style={[styles.warnText, { color: t.colors.danger }]} />
      </View>
    );
  };
  // Somebody with the ends of another one in the request, or of the account that signs, is whole wherever they are written.
  // (Another one: who takes a fee too, who is whole in red, and whatever address くわしく見る has whole, as the contract that
  // is called, or a token that trying it showed.)
  const inDetails = detailLines(shown, network, reads, unread, request.self, facts);
  const byTrying = says && request.trial?.kind === 'seen' && 'to' in d ? trialLines(request.trial, says, d.to, nftsOut(d).all.map((x) => x.token)) : [];
  const everyone = ext ? [] : [...(request.self ? [request.self] : []), ...everyGetter(paying(d)), ...(siteFeeOf(plain)?.to ?? []), ...parties.flatMap((x) => x.to ?? []), ...[...inDetails, ...byTrying].flatMap(([, v]) => v.match(/\b0x[0-9a-fA-F]{40}\b/g) ?? [])];
  // (By their ends, once for the whole sheet: a multicall can have more than a hundred, and each of its sentences asks.)
  const endsOf = (a: string) => `${a.slice(0, 6)}${a.slice(-4)}`.toLowerCase();
  const withEnds = new Map<string, string[]>();
  for (const a of new Set(everyone.map((x) => x.toLowerCase()))) withEnds.set(endsOf(a), [...(withEnds.get(endsOf(a)) ?? []), a]);
  const hasDouble = (a: Address) => doubles.some((x) => isSelf(x.address, a)) || (withEnds.get(endsOf(a)) ?? []).some((b) => b !== a.toLowerCase());
  // Who has the row of an allowance, who else gets one being whole in red. (Of a multicall gone from here once the list of
  // its calls is open, which has them whole: audit A4-I26. But not where somebody else stands above the box in red: what
  // 「この相手」 may do would be read as said of them.) Of many the first, and how many there are: the list has them all.
  const allowed = d.kind === 'batch' && detailsOpen && !parties.length ? [] : spenders.filter((a) => !isParty(a));
  const allowedNow = allowed.length > MOST_TOLD ? allowed.slice(0, 1) : allowed;
  // Who has a row (WhoRow): whole (D29), but for one that a warning has whole, who is called as they are there, and by their
  // ends (D3). An extension's step has them whole among what it calls (ExtensionCall).
  const inLine = (a: Address): { name?: string; address: string } => {
    const like = likeOf(a);
    const name = findContact(contacts, a)?.name ?? nameOfOwn(a) ?? (like ? likeLabel(like) : undefined);
    return { name, address: like || ext ? short(a) : a };
  };
  const wholeInRow = (a: Address) => !ext && !likeOf(a) && [...paid, ...allowedNow].some((x) => isSelf(x, a));
  // (Whom a warning has whole, by their name there too: their ends are also another one's.)
  const byEnds = (a: Address) => (likeOf(a) ? [inLine(a).name, short(a)].filter(Boolean).join(' ') : short(a));
  // How much, and what it does, stands under who gets it, as the owner saw it (D8). But a site can put sixty people into
  // one request, and what it does would be several screens below them all: then it is right under the first.
  const many = !ext && parties.length + paid.length + strangers.filter((x) => !isParty(x.address)).length > MOST_ABOVE;
  // `open`: with くわしく見る open. An address that a sentence has by its ends is whole there then, and in no row below
  // (as who gets an allowance is); those of a multicall's calls are whole in the list of them, but for the contract that
  // is called. One whole above is not written again.
  // `forDouble`: whom its sentences have whole only because somebody else here has the same ends. No row is left out for that.
  const boxOf = (x: Decoded, refused: boolean, open: boolean): { warning: string | null; lines: string[]; forDouble: ReadonlySet<string> } => {
    const there = multicallThere(x);
    const called = there ? there.call.to : x.kind === 'meta-tx' ? x.target : 'to' in x ? x.to : null;
    const isListed = (a: Address) => (paying(x).kind === 'batch' || !!there) && !isSelf(a, called ?? undefined);
    // (Of several who are called the same, 「上の…」 would not say which: then by their ends, but for one whose ends are
    // those of somebody the owner knows. And of many only the first stands above.)
    const above = (a: Address): string | null => {
      if (strangers.length === 1 && !many && isSelf(a, strangers[0].address)) return tl('上の送り先');
      const labels = there || x.kind === 'meta-tx' ? (many ? parties.slice(0, 1) : parties).find((p) => p.to && isSelf(p.to, a))?.labels : undefined;
      if (!labels) return null;
      if (labels.includes(tl('実行される相手'))) return tl('上のコントラクト');
      const receives = (l: readonly string[]) => l.includes(tl('受け取り先'));
      const alikeCalled = parties.filter((p) => receives(p.labels) === receives(labels) && !p.labels.includes(tl('余った分の受け取り先')) && !p.labels.includes(tl('実行される相手')));
      return alikeCalled.length > 1 ? null : receives(labels) ? tl('上の受け取り先') : tl('上の相手');
    };
    const forDouble = new Set<string>();
    const write: Write = (a) => {
      const name = above(a);
      if (name) return name;
      if (likeOf(a)) return byEnds(a);
      if (!ext && isNobody(a)) return tl('{address}（だれのものでもないアドレス）', { address: short(a) });
      if (open && !ext && !isListed(a) && !wholeInRow(a)) return a;
      if (!hasDouble(a)) return short(a);
      forDouble.add(a.toLowerCase());
      return a;
    };
    // What someone else carries out, or another network does in one go, is told call by call.
    const inner = !facts
      ? null
      : x.kind === 'meta-tx'
        ? innerWords(x.inner, { native: network.chain.nativeCurrency.symbol, facts, write, self: request.self })
        : there && innerWords({ ...there.call, value: 0n }, { native: NETWORKS[there.network].chain.nativeCurrency.symbol, facts: { ...facts, on: there.network }, write, self: request.self });
    const others = inner && (inner.told || x.kind === 'meta-tx') ? inner : null;
    // How much, and what cannot be read of it, where neither the title nor the line on the owner's amount says it (audit
    // A4-C332); what a multicall hands over besides; what comes with a lasting right (D7); and what trying it showed (D8).
    const much = others ? others.lines : facts ? [...muchLines(going, lead, network, own, overLimit, facts, request.trial?.kind === 'seen' && request.trial.in.length + request.trial.nftsIn.length > 0), ...handedLines(d, lead), ...rightLines(d, lead, facts)] : [];
    // (Where the box says that nobody answered what the app asked about the request, it says that, and what helps. It does
    // not under a call that leads it, nor of one known to pay somebody else: payeeWarning.)
    const unanswered = 'silent' in d && !!d.silent && d.redFlag !== 'payee' && lead === d;
    const quiet = unanswered && !(request.trial?.kind === 'seen' && (trial?.title || trial?.rows.length || request.trial.more || request.trial.others));
    const told = much.some((line) => [tl('受け取り先にどれだけ届くのかは読めません。'), tl('だれが何を受け取るのかは読めません。')].includes(line));
    const unreadToo = unreadBeside(d, lead, facts).length > 0;
    const byTrial = says && !quiet ? trialBox({ trial: request.trial, says, place, blue: riskOf(d) !== 'danger' && !unread, refused, told, unread: unreadToo, exchange: 'to' in d && isUniswap(d.to), rows: !!trial?.rows.length }) : null;
    return {
      warning: warningFor(x, ext?.view, titleUnread, network.chain.nativeCurrency.symbol, request.self, network.id, besides, facts, { lead, sends: realSends(d, strange, !!ownUnread).length, write, theirs, call: others?.call, notRead: byTrial?.instead ? sentences(...byTrial.instead) : undefined, mayBe: byTrial?.mayBe, coinTitled: !!trial?.title, awaited: token === null ? tokenAddr : null, toOwn: !ext && receiversOf(d, request.self).every((a) => sources.own.some((x) => isSelf(x.address, a))) }),
      lines: [...new Set([...much, ...(byTrial?.lines ?? []).map((line) => sentences(...line))])],
      forDouble,
    };
  };
  // (That it would fail is in the fee's row already, where the estimate failed for it.)
  const refused = !!request.feeFailed && !request.fee && !!request.feeWhy;
  const boxClosed = boxOf(shown, refused, false);
  const { warning } = boxClosed;
  const boxNow = detailsOpen ? boxOf(shown, refused, true) : boxClosed;
  const past = overLimit ? pastLine(letting(shown), network, lead) : '';
  // What the site takes as its fee: on every sheet of a site's transaction, beside the network's (D22). Of the request as
  // it is: an allowance pays nobody, whatever right it gives at a service.
  const takes = ext ? null : siteFeeOf(plain);
  const siteFee = request.isTransaction && !ext ? siteFeeWords(takes, request.trial, !!request.reading) : null;
  // Someone a site's request pays that this wallet paid a moment ago, or is about to (audit A4-L60, J06): said in
  // yellow, as on the send screen, since a site can say 「失敗しました」 and ask again. Whether Face ID or the PIN is asked stays the owner's setting.
  const twin = ext ? null : twinOf(paying(d), twinTo, network);
  // Not called someone new right after being paid; the whole address stays, to be compared. (To compare it is said of one
  // that looks like a known one already. Nor is there anything to compare where the row says that it is nobody's.)
  const newcomers = strangers.filter((x) => !x.like && !isKnown(x.address, known) && !twin?.paid.has(x.address.toLowerCase()) && !(isNobody(x.address) && isParty(x.address)));
  const newLine = newcomers.length ? (
    <View style={[styles.warn, { backgroundColor: t.colors.accentSoft }]}>
      <Text style={[styles.warnText, { color: t.colors.accent }]}>
        {newcomers.length === 1
          ? d.kind === 'signed-transfer'
            ? tl('はじめての相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。')
            : tl('はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。')
          : tl('はじめて送る相手が {n} 人います。アドレス全体を、それぞれが見せているものと一文字ずつ比べてください。', { n: newcomers.length })}
      </Text>
    </View>
  ) : null;
  // Of one who is whole above for what else they get it is said right there: below, it stood under somebody else.
  const newAbove = newcomers.length === 1 && isParty(newcomers[0].address) ? newcomers[0].address : undefined;
  // What it found goes with the swipe, for whether Face ID or the PIN is asked: the red of the sheet asks nothing by itself
  // (the owner's decision D27 of 2026-12-25). (With 0 typed in, nobody gets anything, whoever they look like.)
  const saw = facts ? { saw: { told: !notAllRead && canTell(d, facts, isNft), alike: payeeRisk === 'danger' && !takesBack(shown), red: danger } } : null;
  // What the sheet has said that the request alone does not tell goes with the swipe, for the question after it (D8). Of
  // an extension's step its run knows nothing of it when it asks (extensionRun).
  const leaves = trial && (trial.title !== null || trial.rest !== null) ? { title: trial.title, rest: trial.rest } : null;
  const told: SheetSaid = { ...(d === plain ? null : { asRead: d }), ...(readAs.length ? { read: readAs } : null), ...(leaves ? { leaves } : null) };
  const said = Object.keys(told).length ? { said: told } : null;
  // What パスワード認証 says before a screen reader's double tap confirms: worded as web.tsx and extensionRun word theirs.
  const question = confirmQuestion({
    // The allowance as lowered here, as web.tsx asks after the swipe (audit L5).
    decoded: shown,
    isTransaction: request.isTransaction,
    networkId: network.id,
    plain: request.extension ? tl('レシピ「{name}」を実行します。', { name: request.extension.name }) : tl('サイトの依頼を確認します。'),
    ...(ext ? null : { self: request.self, known, ...said }),
  });
  // Led by the account that signs, as web.tsx asks (audit R2-L5).
  const signer = ext ? null : (request.signer ?? null);
  const assistPrompt = signer ? signerPrompt(signer, question) : question;
  // A site's transaction is approved at the ratio its fee row shows. An extension's step is signed by its run with
  // the fee at 1×: shown so, and without the fee sheet.
  const shownRatio = ext ? 1 : ratio;
  // (1× is what web.tsx takes when none is said.)
  const feeRatio = request.isTransaction && !ext && ratio !== 1 ? { feeRatio: ratio } : null;

  // What the owner's AI is shown, if they ask: the app's reading and warning as the sheet has them, apart from the site's own words.
  // Every red or yellow line the sheet draws, by its code: the AI is told of them (never of the addresses or names in
  // them), and the AI's panel shows them again, in the app's words.
  const appReasons: AppReason[] = [
    ...(warning ? (['warning'] as const) : []),
    ...(doubles.length ? (['payee-lookalike'] as const) : []),
    ...(newcomers.length ? (['payee-new'] as const) : []),
    ...(signer?.inUse ? (['other-account'] as const) : []),
    ...(d.kind === 'contract-call' && d.delegated ? (['delegated'] as const) : []),
    ...(payoutsOf(d).length && !onlyFee(d, request.self) ? (['payout-elsewhere'] as const) : []),
    ...(siteFee?.over ? (['site-fee'] as const) : []),
    ...(unread || notAllRead ? (['token-unread'] as const) : []),
    ...(overLimit ? (['past-amount'] as const) : []),
  ];
  const plainLead = sheetLead(plain);
  const checkInput: SigCheckInput | null =
    !ext && request.raw && request.self
      ? {
          ...request.raw,
          site: request.host,
          chainId: network.chain.id,
          // A network the owner added is named by its number only: the name they typed is theirs (it may say who they are).
          chainName: network.id.startsWith('custom:') ? `a network the user added (chain id ${network.chain.id})` : network.name,
          // As it was decoded: nothing that was read or tried for the sheet's words goes to the AI, no balance and no deposit (D8).
          decoded: plain,
          appRisk: risk,
          // Its kind, not its sentence: that can hold a short form of another of the owner's addresses (audit A4-I62).
          // (A batch with one token send is titled as that send; its warning is a batch's.)
          appWarning: warning ? warningKind(plainLead.kind === 'send-token' && !unread ? plain : plainLead, unread) : null,
          appReasons,
          ...(request.changed ? { changed: true } : null),
          self: request.self,
        }
      : null;

  // What くわしく見る adds. Not who is whole on the sheet already, as what they are there, nor who gets the allowance, nor an
  // address that the box has whole once it is open, nor the account that signs, nor a sign-in's site that the title names
  // (audit A4-J22).
  const whole = [...parties.map((x) => x.to), ...strangers.map((x) => x.address), ...(ext ? [] : paid)];
  const inBox = (v: string) => ADDRESS.test(v) && !boxNow.forDouble.has(v.toLowerCase()) && [boxNow.warning ?? '', ...boxNow.lines].some((line) => line.includes(v));
  const site = d.kind === 'message' && d.signIn && !d.signIn.matches ? signInSite(d.signIn) : null;
  // Who takes a fee is nowhere else, unless they are among those who receive, and are called that there. By their ends where
  // the row of an allowance or a warning has them whole, but for one whose ends are also another one's.
  const takers = (takes?.to ?? []).filter((a) => !whole.some((x) => x && isSelf(x, a))).map((a, i, all): [string, string] => [all.length > 1 ? tl('手数料の受け取り先 {index}', { index: i + 1 }) : tl('手数料の受け取り先'), likeOf(a) || (wholeInRow(a) && !hasDouble(a)) ? byEnds(a) : a]);
  const rows = [
    ...inDetails.filter(
      ([k, v], i) =>
        (i > 0 || d.kind === 'batch' || v !== allowed[0]) &&
        !([tl('相手'), tl('送り先'), tl('実行される相手'), tl('引き出せるようになる相手')].includes(k) && (whole.some((a) => a === v) || wholeInRow(v as Address))) &&
        !parties.some((x) => x.to === v && x.labels.includes(k)) &&
        !(k === tl('送り主') && signer && isSelf(v as Address, signer.address)) &&
        !inBox(v) &&
        !(k === tl('ログイン先') && v === site),
    ),
    // (These the sheet has nowhere else: who takes a fee, what trying it showed, an amount to its last digit.)
    ...takers,
    ...byTrying,
    ...(facts ? exactLines(amountsRead(letting(shown), facts)) : []),
    ...(ext ? extensionLines(ext.view) : []),
  ];
  const moreToSee = rows.length > 0 || approveEditable || !!request.raw?.typedData;

  // What the sheet asks, in short: its title, who, how much, its colour. What is read of it later can change these (a
  // token's name, a payee): the sheet then goes back to its top, and its swipe waits again (audit A4-C283). So can what
  // goes out besides (audit A4-J238), and all that was read or tried since (D8). Not the fee, nor an amount the owner
  // types (`shown`).
  const inWords = titleOf(d, (text) => text).join('');
  const again = request.changed ? tl(CHANGED) : '';
  // Amounts in a line of their own, below the addresses and above the warning.
  const stands = [...(facts ? rightRowsOf(lead, facts) : []), ...(trial?.rows ?? [])];
  const box0 = boxOf(d, false, false);
  const asks = [
    again,
    inWords,
    risk,
    ...parties.map((x) => `${x.labels.join(' ')} ${x.to}`),
    ...paid,
    ...strangers.map((x) => x.address + x.kind),
    ...alikes.map((x) => x.address),
    ...(d.kind === 'batch' ? spenders : []),
    ...stands.map((x) => `${x.label} ${x.value}`),
    box0.warning ?? '',
    ...box0.lines,
    siteFee?.text ?? '',
  ].join('|');

  const checkOf = `${contentKey}:${risk}:${warning ?? ''}:${appReasons.join(',')}`;
  // The reading changed under an open panel (a send confirmed, an account read): the panel goes, and the sheet is
  // drawn anew, shaking if red; the old answer is never opened again for the new reading.
  if (aiOpen && aiOpen.of !== checkOf) setAiOpen(null);
  if (aiOpen && aiOpen.of === checkOf && aiName && checkInput && aiDone?.of === checkOf) {
    return (
      // Back (or the sheet pulled down) on the panel goes back to the request, as its own button does: it is not a no.
      <BottomSheet {...look} visible keepClear scrollKey={contentKey} onClose={() => setAiOpen(null)} dismissOnScrim={false} accessibilityLabel={AI_PANEL_LABEL} topKey={asks}>
        <View key={contentKey} {...box}>
          <AiCheckPanel
            assessment={aiOpen.assessment}
            provider={aiName}
            appRisk={risk}
            appWarning={warning}
            appReasons={appReasons}
            usage={aiDone.outcome.usage}
            settled={settled}
            onBack={() => setAiOpen(null)}
          />
        </View>
      </BottomSheet>
    );
  }

  if (feeOpen && request.isTransaction && request.fee && !ext) {
    return (
      <BottomSheet outline={gemFlow} visible keepClear scrollKey={contentKey} onClose={() => setFeeOpen(false)} dismissOnScrim={false} accessibilityLabel={tl('手数料')} topKey={asks}>
        <View key={contentKey} {...box}>
          <FeePanel
            network={network}
            quote={request.fee}
            ratio={ratio}
            onBack={() => setFeeOpen(false)}
            onDone={(r) => {
              setRatio(r);
              setFeeRatio(network.id, r);
              setFeeOpen(false);
            }}
          />
        </View>
      </BottomSheet>
    );
  }

  // Who it pays, hands something to, or gives a lasting right to: everyone, whole, by fours (partiesOf). But one whom the
  // owner knows, and who is only sent something and may use something, in one line, as for either of these alone (D29).
  const inOne = (x: Party): x is Party & { to: Address } => !!x.sent && !!x.to && !likeOf(x.to) && !strangers.some((y) => isSelf(y.address, x.to!));
  const blocks = parties.map((x) => {
    const name = partyName(x);
    const red = danger || !x.sent;
    return (
      <Fragment key={`${x.labels.join(' ')} ${x.to}`}>
        <View style={[styles.allowed, { backgroundColor: red ? t.colors.dangerSoft : t.colors.accentSoft }]}>
          <Text style={[styles.toLabel, { color: red ? t.colors.danger : t.colors.accent }]}>{x.labels.join(tl('、'))}</Text>
          {inOne(x) ? (
            <WhoRow {...inLine(x.to)} />
          ) : (
            <>
              {name ? <Text style={[styles.allowedValue, { color: t.colors.ink }]}>{name}</Text> : null}
              {x.to && !partyText(x) ? <WholeAddress address={x.to} /> : <Text style={[styles.allowedValue, { color: t.colors.ink }]}>{partyText(x)}</Text>}
            </>
          )}
        </View>
        {x.to ? lookalikeWarning(x.to) : null}
        {x.to && isSelf(x.to, newAbove) ? newLine : null}
      </Fragment>
    );
  });
  // Who gets an allowance; among those by how much the first of them gets.
  if (allowed.length) {
    const weight = allowedWeight(d, lead, allowed[0]);
    const less = parties.findIndex((x) => x.weight < weight);
    blocks.splice(
      less < 0 ? blocks.length : less,
      0,
      <View key="allowed" style={[styles.allowed, { backgroundColor: danger ? t.colors.dangerSoft : t.colors.accentSoft }]}>
        <Text style={[styles.toLabel, { color: danger ? t.colors.danger : t.colors.accent }]}>{takesBack(shown) && !unread ? tl('相手') : mayUse(d)}</Text>
        {allowedNow.map((a, i) => (
          <WhoRow key={a} {...inLine(a)} next={i > 0} />
        ))}
        {allowed.length > allowedNow.length ? <Text style={[styles.allowedValue, { color: t.colors.ink }]}>{tl('など {n} 人', { n: allowed.length })}</Text> : null}
      </View>,
    );
  }
  // What one is called whom it pays: by a signature, somebody who may take it. (Who takes the site's fee as well is called
  // that too: くわしく見る does not name again who is whole here.)
  const paidAs = (a: Address) => [...(takes?.to.some((x) => isSelf(x, a)) ? [tl('手数料の受け取り先')] : []), d.kind === 'signed-transfer' ? mayUse(d) : tl('送り先')].join(tl('、'));
  // The others it pays whom the owner knows.
  const knownOnes = paid.map((a) => (
    <View key={a} style={[styles.allowed, { backgroundColor: t.colors.accentSoft }]}>
      <Text style={[styles.toLabel, { color: t.colors.accent }]}>{paidAs(a)}</Text>
      <WhoRow {...inLine(a)} />
    </View>
  ));
  // Red for the site's fee alone: that stands in the fee's own place, in the owner's words (D22), and the box has only what
  // else there is to say.
  const feeAlone = onlyFee(d, request.self) !== null;
  const networkFee = !request.isTransaction ? null : request.feeFailed && !request.fee && request.feeWhy ? (
    // The fee's row, with why there is none; a tap tries again, as on 「見積もれませんでした」 (audit A4-J197).
    <Pressable
      testID="fee-why"
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      accessibilityLabel={siteFee ? feeSaid(tl('ネットワーク'), request.feeWhy) : undefined}
      onPress={onRetryFee}
      style={[styles.networkRow, styles.wraps]}
    >
      <SaidOnIphone text={request.feeWhy} />
      <Text style={[styles.networkLabel, { color: t.colors.sub }]}>{siteFee ? tl('ネットワーク') : tl('手数料')}</Text>
      <Text style={[styles.feeWhy, { color: t.colors.danger }]}>{request.feeWhy}</Text>
    </Pressable>
  ) : (
    <FeeRow
      variant="sheet"
      among={!!siteFee}
      network={network}
      quote={request.fee}
      ratio={shownRatio}
      symbol={request.feeSymbol}
      error={!!request.feeFailed && !request.fee}
      onRetry={onRetryFee}
      onPress={ext || aiPhase === 'running' ? undefined : () => setFeeOpen(true)}
    />
  );
  const whatItDoes = (
    <>
      {/* What is expected to move, by a trial, and what lies there besides (D8): the label over the amounts, which are long on a narrow phone. */}
      {stands.map((x) => (
        <View key={x.label} testID="amount-row" accessible style={[styles.allowed, { backgroundColor: plate }]}>
          <Text style={[styles.toLabel, { color: t.colors.sub }]}>{x.label}</Text>
          <Text style={[styles.allowedValue, { color: t.colors.ink }]}>{x.value}</Text>
        </View>
      ))}
      {warning || (feeAlone && (overLimit || boxNow.lines.length)) ? (
        <View style={[styles.warn, { gap: 8, backgroundColor: danger ? t.colors.dangerSoft : t.colors.accentSoft }]}>
          {/* (An address that is whole in it can be copied, as in the rows below.) */}
          {boxNow.warning ? (
            <Text style={[styles.warnText, { color: danger ? t.colors.danger : t.colors.accent }]} selectable={boxNow.warning !== warning}>
              {boxNow.warning}
            </Text>
          ) : null}
          {/* (On the owner's amount: right after the sentence it speaks of, or after the lines of the calls of a multicall that someone else carries out.) */}
          {[...(overLimit && d.kind !== 'meta-tx' ? [past] : []), ...boxNow.lines, ...(overLimit && d.kind === 'meta-tx' ? [past] : [])].map((line) => (
            <Text key={line} style={[styles.warnText, { color: danger ? t.colors.danger : t.colors.accent }]}>
              {line}
            </Text>
          ))}
        </View>
      ) : null}
    </>
  );

  return (
    <BottomSheet {...look} visible keepClear scrollKey={contentKey} onClose={onReject} dismissOnScrim={false} accessibilityLabel={ext ? tl('レシピの実行') : tl('サイトからの依頼')} topKey={asks}>
      <SaidOnChange of={asks} text={sentences(asSentence(inWords), ...stands.map((x) => tl('{label}：{value}。', x)), warning ?? '', ...boxClosed.lines, siteFee?.over ? tl(FEE_OVER) : '')} hold={reading} />
      <SaidOnChange of={capBad ? 'bad' : ''} text={capBad ? tl(CAP_UNREAD) : ''} />
      <View key={contentKey} {...box} style={{ gap: 16 }}>
        <Animated.View style={[styles.head, shakeStyle]}>
          <View
            style={[
              styles.badge,
              { backgroundColor: danger ? t.colors.dangerSoft : risk === 'caution' ? t.colors.accentSoft : t.colors.okSoft },
            ]}
          >
            <Icon
              name={danger ? 'warning' : risk === 'caution' ? 'shield' : 'check'}
              size={36}
              color={danger ? t.colors.danger : risk === 'caution' ? t.colors.accent : t.colors.ok}
            />
          </View>
        </Animated.View>
        <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 24 }]} accessibilityRole="header">
          {title}
        </Text>
        {/* Up again after the yes, with something worse than before (D8): nothing went out. Heard as it comes up, or the
            same request would seem to be asked once more for no reason. */}
        {again ? (
          <View testID="changed" accessibilityLiveRegion="polite" style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]}>
            <SaidOnIphone text={again} />
            <Text style={[styles.warnText, { color: t.colors.danger }]}>{again}</Text>
          </View>
        ) : null}
        {/* The site's name whole, on as many lines as the phone's text needs: in one line the larger texts left none of it (audit M4). */}
        <Text style={[styles.note, styles.center, { color: t.colors.sub }]} {...(ext ? { numberOfLines: 1 } : null)}>
          {ext
            ? ext.view.step[1] > 1
              ? tl('レシピ「{name}」　手順 {step} / {steps}', { name: ext.name, step: ext.view.step[0], steps: ext.view.step[1] })
              : tl('レシピ「{name}」', { name: ext.name })
            : tl('{site} からの依頼', { site: siteWhole(request.host) })}
        </Text>

        {/* Which account signs, and a word when it is not the one in use (audit R2-L5). */}
        {signer ? (
          <View
            style={[styles.to, { backgroundColor: plate }]}
            accessible
            accessibilityLabel={
              request.isTransaction
                ? tl('払うアドレス、{name}、{address}', { name: signer.name, address: `${signer.address.slice(0, 6)}…${signer.address.slice(-4)}` })
                : tl('署名するアドレス、{name}、{address}', { name: signer.name, address: `${signer.address.slice(0, 6)}…${signer.address.slice(-4)}` })
            }
          >
            <AccountAvatar icon={signer.icon} color={signer.color} size={32} />
            {/* Side by side where there is room, else the address below the name. */}
            <View style={styles.signer}>
              <Text style={[styles.signerName, { color: t.colors.ink }]}>{signer.name}</Text>
              <Text style={[styles.signerAddress, { color: t.colors.sub }]}>{short(signer.address)}</Text>
            </View>
          </View>
        ) : null}
        {signer?.inUse ? (
          <View style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]}>
            <Text style={[styles.warnText, { color: t.colors.danger }]}>
              {request.isTransaction
                ? tl('この依頼は「{name}」から払います。使用中の「{inUse}」ではありません。', { name: signer.name, inUse: signer.inUse })
                : tl('この署名は「{name}」でします。使用中の「{inUse}」ではありません。', { name: signer.name, inUse: signer.inUse })}
            </Text>
          </View>
        ) : null}

        {/* The address is delegated, as the chain says (D97): a plain line, as the account's screen has it. */}
        {d.kind === 'contract-call' && d.delegated ? (
          <View style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]}>
            <Text style={[styles.warnText, { color: t.colors.danger }]}>{tl(DELEGATED_LINE)}</Text>
          </View>
        ) : null}

        {many ? blocks.slice(0, 1) : blocks}
        {many ? whatItDoes : null}
        {many ? blocks.slice(1) : null}
        {/* The validator a stake goes to: whole too (audit A4-L132). */}
        {d.kind === 'contract-call' && d.validator ? (
          <View style={[styles.allowed, { backgroundColor: t.colors.dangerSoft }]}>
            <Text style={[styles.toLabel, { color: t.colors.danger }]}>{tl('移す先のバリデーター')}</Text>
            <Text style={[styles.toWhole, { color: t.colors.ink }]} accessibilityLabel={d.validator}>
              {(d.validator.match(/^0x.{4}|.{4}/g) ?? []).join(' ')}
            </Text>
          </View>
        ) : null}
        {many ? null : knownOnes}
        {/* (Whole above already, when it is one of those.) */}
        {strangers.filter((x) => !isParty(x.address)).map((x) => (
          <Fragment key={x.address}>
            <View style={[styles.allowed, { backgroundColor: x.kind === 'lookalike' ? t.colors.dangerSoft : t.colors.accentSoft }]}>
              <Text style={[styles.toLabel, { color: x.kind === 'lookalike' ? t.colors.danger : t.colors.accent }]}>{paidAs(x.address)}</Text>
              {/* (By the name that the warning on another one has for them.) */}
              {likeOf(x.address) ? <Text style={[styles.allowedValue, { color: t.colors.ink }]}>{inLine(x.address).name}</Text> : null}
              <WholeAddress address={x.address} />
            </View>
            {lookalikeWarning(x.address)}
          </Fragment>
        ))}
        {newAbove ? null : newLine}
        {twin ? (
          <View testID="twin-warning" style={[styles.warn, { backgroundColor: t.colors.warnSoft }]}>
            <Text style={[styles.warnText, { color: t.colors.warn }]}>{twin.text}</Text>
          </View>
        ) : null}
        {/* (Of many, below those the owner does not know: one that is only like somebody they know is among these.) */}
        {many ? knownOnes : null}

        {(d.kind === 'message' || d.kind === 'order') && d.text !== undefined ? <SignedText text={d.text} plate={plate} /> : null}
        {/* A message that cannot be shown as words: the bytes that are signed, as 0x… (audit A2-M10, D102). */}
        {d.kind === 'raw-message' && d.bytes ? <SignedText text={d.bytes} plate={plate} /> : null}

        {ext ? <ExtensionCall view={ext.view} /> : null}
        {ext ? <SimulationBox simulation={ext.simulation} /> : null}

        {many ? null : whatItDoes}

        {request.isTransaction ? (
          <View>
            {/* Which network it goes out on, always in view and only here: ETH is ETH on several (audit A4-L45). */}
            <View style={[styles.networkRow, styles.wraps]} accessible>
              <Text style={[styles.networkLabel, { color: t.colors.sub }]}>{tl('ネットワーク')}</Text>
              <Text style={[styles.networkName, { color: t.colors.ink }]}>{network.name}</Text>
            </View>
            {siteFee ? <Fees site={siteFee}>{networkFee}</Fees> : networkFee}
          </View>
        ) : null}
        {/* Transactions only: the owner's own endpoint answers for it (audit H3, auth-gates-rpc.md §4). */}
        {request.isTransaction ? <RpcBadge networkId={network.id} /> : null}
        {/* The owner's own AI, below everything the app says itself; it changes none of it (sigCheck.ts). */}
        {checkInput && aiName ? (
          <AiCheckBox
            key={checkOf}
            input={checkInput}
            waiting={waiting}
            plate={plate}
            done={aiDone?.of === checkOf ? aiDone.outcome : null}
            onDone={(outcome) => setAiDone(outcome ? { of: checkOf, outcome } : null)}
            onOpen={(assessment) => setAiOpen({ of: checkOf, assessment })}
            onPhase={setAiPhase}
            settled={settled}
          />
        ) : null}

        {detailsOpen && moreToSee ? (
          <View style={[styles.details, { backgroundColor: plate }]}>
            {rows.map(([k, v], i) => (
              <View key={`${i} ${k}`} style={{ gap: 2 }}>
                <Text style={[styles.dk, { color: t.colors.sub }]}>{k}</Text>
                <Text style={[styles.dv, { color: t.colors.ink }]} selectable>
                  {v}
                </Text>
              </View>
            ))}
            {/* What is signed, where the rows do not say it (audit A4-I29), on the other colour, so that the box is seen. */}
            {request.raw?.typedData ? <SignedContent decoded={d} typedData={request.raw.typedData} plate={plate === t.colors.surface ? t.colors.bg : t.colors.surface} /> : null}
            {approveEditable ? (
              <TextField
                label={tl('許可する量（{symbol}）', { symbol: lone ? nameText(lone) : '…' })}
                value={capText}
                onChangeText={setCapText}
                keyboardType="decimal-pad"
                invalid={capBad}
                accessibilityHint={capBad ? tl(CAP_UNREAD) : undefined}
              />
            ) : null}
          </View>
        ) : null}

        {strict ? <Text style={[styles.strict, { color: t.colors.sub }]}>{tl(STRICT_LINE)}</Text> : null}
        {danger ? (
          <>
            <Button label={ext ? tl('やめる') : tl('ことわる')} onPress={settled(onReject)} />
            {fails ? null : (
              <SwipeToConfirm
                label={ext ? tl('スワイプで実行する') : tl('スワイプで許可する')}
                danger
                disabled={waiting || capBad}
                armDelayMs={ARM_MS}
                armKey={asks}
                assistPrompt={assistPrompt}
                onConfirm={(proof) => onApprove({ ...saw, proof, ...feeRatio, ...said, ...(cap !== null ? { approveAmount: cap } : null) })}
              />
            )}
          </>
        ) : (
          <>
            <SwipeToConfirm
              label={request.isTransaction ? tl('スワイプで実行する') : tl('スワイプで署名する')}
              disabled={waiting || capBad}
              armDelayMs={ARM_MS}
              armKey={asks}
              assistPrompt={assistPrompt}
              onConfirm={(proof) => onApprove({ ...saw, proof, ...feeRatio, ...said, ...(cap !== null ? { approveAmount: cap } : null) })}
            />
            <Button label={ext ? tl('やめる') : tl('ことわる')} variant="secondary" onPress={settled(onReject)} />
          </>
        )}
        {/* (Nothing to add, as for a send of coin to someone new, who is whole above: no button to open nothing.) */}
        {moreToSee ? (
          <Pressable accessibilityRole="button" onPress={() => setDetails((x) => !x)} style={styles.more}>
            <Text style={[styles.moreText, { color: t.colors.accent }]}>
              {detailsOpen ? tl('とじる') : approveEditable ? tl('くわしく見る・上限を決める') : tl('くわしく見る')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** The most of a site's name that is written out: a site can take one of 253 letters, and would fill the sheet with it. */
const MOST_OF_A_NAME = 100;
/**
 * A site's name in a sentence, which may go on over several lines: whole, but for the head of a very long one, never its
 * end, which says whose site it is (audit M4); and no line ends at a hyphen, where the rest would read as the name of
 * another site (a word joiner after each, as in SiteName; audit A4-C270).
 */
const siteWhole = (host: string): string => (host.length > MOST_OF_A_NAME ? `…${host.slice(-MOST_OF_A_NAME)}` : host).replaceAll('-', '-\u2060');

/** The title as it is said aloud: some end without a mark, and ran on into the first row. */
const asSentence = (title: string): string => (/[。．.?？!！]\s*$/.test(title) ? title : tl('{text}。', { text: title }));

/** Said on a sheet that is up again after the owner's yes: tried once more before it was signed, it was worse than what they had seen (the owner's decision D8 of 2026-12-24). */
const CHANGED = msg('さっき見せた内容から変わったので、まだ送っていません。もう一度確かめてください。');

/** Why the swipe waits while the amount typed for an allowance is red: heard, as the colour is seen (audit A4-C322). */
const CAP_UNREAD = msg('この量は読めません。小数点は「.」で打ってください。');

/** A sheet that has been up for less is still being read out by the screen reader itself. */
const HEARD_AFTER_MS = 300;

/**
 * Says `text` aloud when `of` changes while the sheet is up: what it asks, read at last or turned red (audit A4-C272).
 * Not as the sheet comes up, and not for a fee or what the owner types. `hold`: more is on its way (a token, a balance, a
 * trial), so that the whole is said, and once.
 */
function SaidOnChange({ of, text, hold }: { of: string; text: string; hold?: boolean }) {
  const last = useRef(of);
  const since = useRef<number | null>(null);
  useEffect(() => {
    since.current ??= monotonicNow().ms;
    if (hold || last.current === of) return;
    last.current = of;
    if (text && monotonicNow().ms - since.current >= HEARD_AFTER_MS) AccessibilityInfo.announceForAccessibility(text);
  }, [of, text, hold]);
  return null;
}

/**
 * Says `text` with VoiceOver as it comes up, after what is being read (the sheet itself may be: an estimate can fail in
 * the moment it rises, and one that is up again after the yes says why). For the iPhone only, as in ui/Spoken.tsx:
 * Android reads the live region it stands in, and would say it twice (audit A4-J213).
 */
function SaidOnIphone({ text }: { text: string }) {
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
  }, [text]);
  return null;
}

/** A site's call to the signing account itself (audit A2-M4, the owner's decision D97 of 2026-12-13). */
const SELF_WARNING = msg('自分のアドレスへの呼び出しです。ほかの財布で委任（アップグレード）したアドレスでは、お金とトークンを全部動かせます。');
/** Said on that sheet when the chain says the address runs code (D97), as the account's screen says it. */
export const DELEGATED_LINE = msg('このアドレスは委任されています');
/** A call that pays someone other than the owner (D100, D101), and a call to Uniswap the app does not read (D100). */
export const PAYEE_WARNING = msg('受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。');
/** The same where not everything goes to that one address: of several calls, and of several who receive (audit A4-C280). */
const PAYEE_AMONG = msg('受け取り先があなたではない操作が入っています。');
/** The same where the address is one of a network that is not Ethereum's kind: it may well be the owner's (audit A4-J172). */
export const PAYEE_FAR = msg('別のネットワークのアドレスに届きます。あなたのアドレスかどうかは、EthPay では分かりません。受け取り先の全体を、あなたのアドレスと見比べてください。');
/** The same where the app cannot show it as the wallets there do: there is nothing to compare it with (audit A4-J180). */
export const PAYEE_FAR_RAW = msg('別のネットワークのアドレスに届きます。そのネットワークのウォレットとは書き方が違うので、あなたのアドレスかどうかを見比べられません。よく知っているサイトのときだけ実行してください。');
const ROUTER_WARNING = msg('Uniswap への、読み解けない形の操作です。受け取り先を確かめられません。よく知らないサイトなら、ことわってください。');

const PAST_THE_AMOUNT = msg('設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。');
const PAST_ONCE = msg('設定した額より多い許可です。1 回だけ、後から入れたお金も含めて、この量まで動かせます。');
const PAST_UNTIL = msg('設定した額より多い許可です。許可が終わる日まで、後から入れたお金も含めて、この量まで動かせます。');
/** The same where the title does not say how much (audit A4-C330): of a multicall, and of several tokens. */
const PAST_BY: Record<string, string> = {
  [PAST_THE_AMOUNT]: msg('設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、{amounts} まで動かせます。'),
  [PAST_ONCE]: msg('設定した額より多い許可です。1 回だけ、後から入れたお金も含めて、{amounts} まで動かせます。'),
  [PAST_UNTIL]: msg('設定した額より多い許可です。許可が終わる日まで、後から入れたお金も含めて、{amounts} まで動かせます。'),
};

/**
 * The line on an allowance past the owner's amount (audit A4-I28): the owner's sentence, 「取り消すまで」, for one that
 * lasts until it is taken back; Permit2's end by themselves, after one use or on a day (the day is in くわしく見る). An
 * end more than a year ahead is as good as none, and keeps the owner's sentence. 「この量」 is the amount in the title,
 * that of the only call (`lead`) in a multicall too; where that has none, the amounts themselves. Of a call that someone
 * else carries out, the line on it says how much.
 */
function pastLine(request: Decoded, network: Network, lead: Decoded): string {
  const d = request.kind === 'batch' && lead !== request && callsOf(request).length === 1 ? lead : paying(request);
  const ends = d.kind === 'permit' || d.kind === 'approve' ? d.expiration : undefined;
  const line = d.kind === 'permit' && d.once ? PAST_ONCE : ends !== undefined && !farAhead(ends) ? PAST_UNTIL : PAST_THE_AMOUNT;
  if (d.kind === 'approve' || (d.kind === 'permit' && batchKinds(d) === 1)) return tl(line);
  if (d !== request) return tl('設定した額より多い許可が入っています。取り消すまで、後から入れたお金も含めて、その量まで動かせます。');
  // All of them (audit A4-J246): the site chooses the order, and which a cut would leave out. (The owner's amount is held
  // against all allowances of a token together. Of the rows of one signature, muchLines has the largest.)
  const idOf = idsOn(network);
  const given = d.kind === 'permit' ? allowedBySignature(d) : [];
  return tl(PAST_BY[line], { amounts: allowancesPastNow(d, network.id).map((x) => `${formatAmount(given.find((y) => idOf(y.token) === x.id)?.amount ?? x.amount, x.decimals, 6)} ${x.symbol}`).join(tl('、')) });
}

/** By its address, what the owner's amounts go by for a token of the wallet's list. */
function idsOn(network: Network): (at: Address) => string | undefined {
  const tokens = allTokens(network.id);
  return (at) => tokens.find((x) => x.address?.toLowerCase() === at.toLowerCase())?.id;
}

/**
 * An allowance past its token's 送金認証の設定 (with the last 24 hours), and not unlimited (that is red, and says so: in
 * the title, or in the warning of a signature for several tokens, audit A4-L47): one line on the sheet, which stays
 * yellow (audit M8, the owner's decision of 2026-12-11). Only said here: the ask after the swipe is decided by
 * requestFlow.confirmation. A line that cannot be worked out is left out rather than stopping the sheet.
 */
function pastTheAmount(d: Decoded, network: Network): boolean {
  try {
    return allowanceExcessNow(d, network.id) === 'over';
  } catch {
    return false;
  }
}

/** What a call takes from the owner at an NFT market, something coming back for all of it: a sale (audit A4-M18). The tokens that come back, as far as they can be read; null for any other call. */
function soldFor(d: Decoded, self?: Address): { token: Address; amount: bigint }[] | null {
  const all = payoutsOf(d);
  return all.length && all.every((x) => x.sold) && paysOnly(d, all, self) ? all.flatMap((x) => x.sold!) : null;
}

/** The NFTs that go to someone else by a market's call (audit A4-M17): as they stand there, and those whose number is read, each number once. */
function nftsOut(d: Decoded) {
  const all = payoutsOf(d).flatMap((x) => x.nfts ?? []);
  const read = all.flatMap((x) => (x.id === null ? [] : [{ token: x.token, id: x.id, amount: x.amount }]));
  return { all, each: eachNumber(read), blind: all.length - read.length };
}

/** Those NFTs by their numbers, or how many. One of a number is said as an ERC-721's. */
function nftsSaid(d: Decoded): string[] {
  const { each, blind } = nftsOut(d);
  return nftsInWords(each.map((x) => (x.amount === 1n ? { ...x, amount: null } : x)), blind);
}

/** What くわしく見る adds of them: their collections, and each number where the sheet says only how many (by the same count, audit A4-J245). */
function nftLines(d: Decoded): [string, string][] {
  const { all, each } = nftsOut(d);
  const rows = each.length > MOST_TOLD ? each : [];
  return [...new Set(all.map((x) => x.token))].flatMap((token) => [
    [tl('コレクション'), token] as [string, string],
    ...rows.filter((x) => x.token === token).map((x, i): [string, string] => [tl('番号・量 {index}', { index: i + 1 }), tl('{id}・{amount}', { id: x.id, amount: x.amount ?? 1n })]),
  ]);
}

/** What the calls that pay someone else take of each token: a vault's shares, or what an Aave call names. */
function takenOf(d: Decoded): { token: Address; amount: bigint }[] {
  if (d.kind !== 'contract-call' && d.kind !== 'batch') return [];
  return summed(payoutsOf(d).flatMap((x) => [...(x.shares !== undefined ? [{ token: d.to, amount: x.shares }] : []), ...(x.takes ?? [])]));
}

/**
 * How much a request takes or allows, where the title does not say it (audit A4-C332): what goes to someone else by a
 * vault's or Aave's call, and what the allowances of a multicall or of a signature for several tokens let go, besides
 * those past the owner's amount (`over`: pastLine names them). What cannot be read is said to be so. `own`: what was read
 * of the token a multicall itself is at; of one that is none, each number is told, as an NFT's stands for itself.
 * `unread`: the lead's is none, which the title says. `facts`: what the owner has now of what is allowed without a limit;
 * `comes`: trying the request showed what comes in (D8). Of a call that someone else carries out: innerWords.
 */
function muchLines(d: Decoded, lead: Decoded, network: Network, own: TokenInfo | null, over: boolean, facts: Facts, comes: boolean): string[] {
  const said = (list: { token: Address; amount: bigint; all?: boolean }[], goes = false) =>
    knownFirst(list.map((x) => ({ ...x, token: facts.name(network.id, x.token), at: x.token }))).flatMap(({ token, amount, at, all = noLimit(amount) }) => {
      if (!token) return [];
      if (!all) return [letText(token, amount, null)];
      // (Of what goes to someone else at once, "all of it" is what the call says; how much, trying it may show.)
      return [goes ? tl('{symbol} を全部', { symbol: nameText(token) }) : allInList(token, facts.stake.balance(network.id, at))];
    });
  // All of it (audit A4-J244, A4-J246): what a cut left out was said nowhere, and the site chooses the order.
  const joined = (list: string[]) => list.join(tl('、'));
  const out: string[] = [];
  if ((d.kind === 'contract-call' || d.kind === 'batch') && d.redFlag === 'payee') {
    const taken = takenOf(d);
    const nfts = nftsSaid(d);
    const sold = soldFor(d);
    const known = said(taken, true);
    const gone = [...nfts, ...known];
    if (gone.length) out.push(tl('出ていく量：{amounts}', { amounts: joined(gone) }));
    if (sold) {
      const back = said(summed(sold), true);
      if (back.length) out.push(tl('代わりに受け取る量：{amounts}', { amounts: joined(back) }));
      else if (!comes) out.push(tl('代わりに何を受け取るのかは読めません。'));
    }
    // (Nor where nobody answered whether others receive too: what is told of is not all, audit A4-J226.)
    // (Of who gets nothing but a fee, the row for it says how much.)
    if (d.silent || known.length < taken.length || payoutsOf(d).some((x) => x.more || !saysHowMuch(x))) out.push(tl('受け取り先にどれだけ届くのかは読めません。'));
  }
  if (d.kind === 'batch' || (d.kind === 'permit' && batchKinds(d) > 1)) {
    const calls = callsOf(d);
    // Of a contract that is not read as a token, each number for itself; but for the one in the title.
    const isNumber = (c: Decoded): c is Extract<Decoded, { kind: 'approve' }> => !!own?.unread && c.kind === 'approve' && c.via !== 'permit2';
    const numbers = calls.filter(isNumber).filter((c) => !(isNumber(lead) && c.amount === lead.amount));
    const sums = d.kind === 'permit' ? allowedBySignature(d) : allowedBeside(calls.filter((c) => !isNumber(c)), lead);
    // All of several tokens, by one signature: each with what the owner has of it now, and that what comes in later goes
    // too (D8; that there is no limit was all that was said of them, audit A4-L47).
    const all0 = d.kind === 'permit' && !d.revoke ? sums.filter((x) => noLimit(x.amount)) : [];
    if (all0.length) out.push(allOfThese(all0.map(({ token }) => ({ token: facts.name(network.id, token), unread: !!own?.unread && 'token' in d && d.token === token, held: facts.stake.balance(network.id, token) })), d.kind === 'permit' && d.once ? 'once' : true));
    // Said already: all of it, in the title or (a signature) in the line above; and what is past the owner's amount.
    const idOf = idsOn(network);
    const past = over ? allowancesPastNow(d, network.id).map((x) => x.id) : [];
    const list = sums
      .filter((x) => x.amount > 0n && !(lead.kind === 'approve' && lead.unlimited && lead.token === x.token) && !(d.kind === 'permit' && noLimit(x.amount)))
      .filter((x) => !past.includes(idOf(x.token) ?? ''))
      // (All of it where one of the calls is marked as that (decode.ts: by itself, or together), and not by the sum, as the
      // question after the swipe has it: two halves for the account that signs, or for nobody, are so many, audit A4-J293;
      // and beside 2^96 - 1, which is all of it, another 5 does not make a number of the two, audit A4-J295.)
      .map((x) => ({ ...x, all: calls.some((c) => c.kind === 'approve' && c.token === x.token && !!c.unlimited) }));
    const known = said(list);
    const nfts = own?.unread === 'nft' ? nftsInWords(numbers.map((c) => ({ id: c.amount, amount: null })), 0) : [];
    const amounts = { amounts: joined([...nfts, ...known]) };
    if (known.length + nfts.length) out.push(d.kind === 'permit' ? tl('引き出せるようになる量：{amounts}', amounts) : tl('使えるようになる量：{amounts}', amounts));
    if (known.length < list.length || (own?.unread === 'unknown' && numbers.length)) out.push(tl('中に、名前や量を読めないトークンがあります。'));
  }
  // An order goes with a signature that lets tokens be taken once (Permit2's "witness"): what comes back for them, and to
  // whom, is in it.
  if (d.kind === 'permit' && d.witness) out.push(tl('だれが何を受け取るのかは読めません。'));
  // A call with the shape of a token's, and coin: who is in it is not told.
  if (d.kind === 'contract-call' && d.tokenShaped) out.push(tl('だれが何を受け取るのかは読めません。'));
  return out;
}

/**
 * Somebody who gets something, below their label: by the name the owner has for them, and the address whole in one line,
 * made as small as the sheet is narrow (the owner's decision D29 of 2026-12-26: beside the label or by its ends it was hard
 * to read). `next`: below another one.
 */
function WhoRow({ name, address, next }: { name?: string; address: string; next?: boolean }) {
  const t = useTheme();
  return (
    <View style={[styles.who, next && styles.next]}>
      {name ? <Text style={[styles.allowedValue, { color: t.colors.ink }]}>{name}</Text> : null}
      {/* (Nowhere else to be copied from.) */}
      <Text numberOfLines={1} adjustsFontSizeToFit selectable style={[ADDRESS.test(address) ? styles.inOneLine : styles.allowedValue, { color: t.colors.ink }]}>
        {address}
      </Text>
    </View>
  );
}

/**
 * An address whole, by fours in two lines, to be compared letter by letter; one element for a screen reader. Below its
 * label, over the whole width: beside it, the larger the phone's text, the smaller it became (audit A4-C271).
 */
function WholeAddress({ address }: { address: Address }) {
  const t = useTheme();
  return (
    <View accessible accessibilityLabel={address}>
      {groupedLines(address).map((line, i) => (
        // One line each, made smaller where the sheet is narrow: a line that wraps breaks the fours.
        <Text key={`${i} ${line}`} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[styles.toWhole, { color: t.colors.ink }]}>
          {line}
        </Text>
      ))}
    </View>
  );
}

function Line({ icon, color, text }: { icon: IconName; color: string; text: string }) {
  return (
    <View style={styles.line}>
      <Icon name={icon} color={color} />
      <Text style={[styles.lineText, { color }]}>{text}</Text>
    </View>
  );
}

/**
 * What the owner may be about to pay for a second time with `d` (recentTwin), in the send screen's words, and whom of
 * those it pays was paid just now (lower case); null when there is none (audit A4-L60).
 */
function twinOf(d: Decoded, twinTo: ReturnType<typeof useTwin>, network: Network): { text: string; paid: Set<string> } | null {
  const to = [...new Set(recipientsOf(d).map((a) => a.toLowerCase() as Address))];
  const twin = twinTo(to, network.id);
  if (!twin) return null;
  const paidJustNow = (a: Address) => {
    const own = twinTo(a, network.id);
    return [own, own?.next].some((x) => x && !x.other && !x.refused);
  };
  return { text: twinText(twin), paid: new Set(to.filter(paidJustNow)) };
}

/** What the sheet knows for its words (D8): `on`, the network the request is on; what was read of what it puts at stake; what a token is called, null for one that neither the wallet nor the sheet has read; and who is a stranger to the owner (strangenessOf). */
type Facts = { on: Network['id']; stake: AtStake; name: (on: Network['id'], token: Address) => Named | null; strange: Strange };

const coinOf = (network: Network): Named => ({ symbol: network.chain.nativeCurrency.symbol, decimals: network.chain.nativeCurrency.decimals });

/** What was read of what a right puts at stake; without `f` nothing was (an extension's step). */
function readOfRight(r: Right, contract: Address, f: Facts | null, on = f?.on): RightRead {
  if (!f || !on) return { deposits: { kind: 'unknown' }, lent: null, takes: (r.takes ?? []).map((x) => ({ token: null, upTo: x.amount, held: null })) };
  return { deposits: f.stake.deposits(on, contract, r), lent: f.stake.lent(on, contract), takes: knownFirst(takesOf(r).map((x) => ({ token: f.name(on, x.token), upTo: x.amount, held: f.stake.balance(on, x.token) }))) };
}

/**
 * Whether the sheet can say what it is asked for (SheetSaw): of what a call sends, or lets somebody take up to an amount, what
 * the token is, or that it has NFTs; and the limit of a lasting right. Not of a token that only calls itself like one that
 * the owner knows: how much of it that is the sheet says that it cannot tell. A signature alone says no number of an NFT, but
 * an amount of 「読めないトークン」.
 */
function canTell(d: Decoded, facts: Facts, isNft: (token: Address) => boolean): boolean {
  const isNamed = (token: Address) => {
    const name = facts.name(facts.on, token);
    return name !== null && !name.posing;
  };
  switch (d.kind) {
    case 'signed-transfer':
      return isNamed(d.token);
    // (What takes an allowance back lets nobody take anything, of whatever token: only that it is one has to be read.)
    case 'permit':
      return (d.batch ?? [d]).every((x) => (d.revoke ? facts.name(facts.on, x.token) !== null : isNamed(x.token)));
    case 'send-token':
    case 'approve':
      return isNamed(d.token) || isNft(d.token) || (takesBack(d) && facts.name(facts.on, d.token) !== null);
    case 'move':
      return d.shape !== 'transferFrom' || isNamed(d.token) || isNft(d.token);
    case 'batch':
      return d.calls.every((c) => canTell(c, facts, isNft));
    case 'meta-tx':
      return !!d.inner && canTell(d.inner, facts, isNft);
    case 'contract-call':
      if (d.there?.call) return !!d.there.network && canTell(d.there.call, { ...facts, on: d.there.network }, () => false);
      return !d.right || canTellLimit(d.right, readOfRight(d.right, d.to, facts));
    default:
      return true;
  }
}

/** What lies there beyond what the title of a right has room for. */
const rightRowsOf = (lead: Decoded, f: Facts) => (lead.kind === 'contract-call' && lead.right ? rightRows(lead.right, readOfRight(lead.right, lead.to, f)) : []);

/** All of a right that its words go by, but who gets it. Two that are alike put the same at stake: said once, however many get one. */
const rightKey = (contract: Address, r: Right): string => [contract, r.kind, r.upTo, r.allowed, r.over, r.wallet, r.read, isLost(r), ...(r.takes ?? []).map((x) => `${x.token} ${x.amount}`)].join();

/** Lines on the lasting rights of a request, below what the box says first: what else there is to the one the sheet speaks of, and each other one a multicall gives, the heaviest first (D7). */
function rightLines(d: Decoded, lead: Decoded, f: Facts): string[] {
  const own = lead.kind === 'contract-call' ? lead : null;
  const there = own?.there?.network && own.there.call?.kind === 'contract-call' && own.there.call.right ? own.there : null;
  const call = there?.call as Extract<Decoded, { kind: 'contract-call' }> | undefined;
  const first = own?.right ? rightWords(own.right, readOfRight(own.right, own.to, f)).lines : call?.right ? rightWords(call.right, readOfRight(call.right, call.to, f, there!.network!), false).lines : [];
  const said = new Set(own?.right ? [rightKey(own.to, own.right)] : []);
  // Of two different ones over the same deposit, how much that is stands once: in the title or the box for the first.
  const words = new Set(own?.right ? [true, false].flatMap((titled) => rightWords(own.right!, readOfRight(own.right!, own.to, f), titled).box) : []);
  const kinds = new Set<string>();
  // Of all who may borrow up to a limit, how much that is together, as of allowances (allowedBeside); at the first of them.
  const limited = callsOf(d).filter((c) => c !== lead && c.kind === 'contract-call' && !!c.right && typeof borrowsUpTo(c.right) === 'bigint');
  const inAll = limited.reduce((all, c) => all + (c.kind === 'contract-call' && c.right ? (borrowsUpTo(c.right) ?? 0n) : 0n), 0n);
  let isLimitSaid = false;
  const others = heaviestFirst(d).flatMap((c) => {
    if (c === lead || c.kind !== 'contract-call' || !c.right) return [];
    const isLimited = limited.includes(c);
    if (isLimited ? isLimitSaid : said.has(rightKey(c.to, c.right))) return [];
    if (isLimited) isLimitSaid = true;
    said.add(rightKey(c.to, c.right));
    const right = isLimited ? { ...c.right, upTo: inAll } : c.right;
    const [what, ...more] = rightBeside(right, readOfRight(right, c.to, f));
    // (A limit is one more loan, also where it is as high as the first. That it is not known is said once.)
    const fresh = more.filter((x) => x && (!words.has(x) || (isLimited && x !== HOW_MUCH_LENT())));
    fresh.forEach((x) => words.add(x));
    // (Of a third one there may be nothing to say but what the second's line has.)
    if (kinds.has(what) && !fresh.length) return [];
    kinds.add(what);
    return [sentences(what, ...fresh)];
  });
  return [...first, ...others];
}

/** The token that a call names itself, where the sheet has yet to read what it is called: what an order sells (D5), or what may be taken by a right (D4). */
function namedBy(d: Decoded, network: Network): Address | null {
  if (d.kind !== 'contract-call') return null;
  return [d.sells, ...(d.right?.takes ?? [])].find((x) => x && !knownToken(network, x.token))?.token ?? null;
}

/**
 * How much the sheet says that a request takes, from the request's own data (Says): what trying it showed stands beside
 * that (D8). `unread`: the token of a multicall's own sends and moves is not read as one.
 */
function saysOf(d: Decoded, lead: Decoded, f: Facts, unread: TokenInfo['unread'] | null, self?: Address): Says {
  const calls = callsOf(d);
  const named = (x: { token: Address; amount: bigint }) => !noLimit(x.amount) && f.name(f.on, x.token) !== null;
  const moves = calls.filter((c): c is Extract<Decoded, { kind: 'move' }> => c.kind === 'move' && isSelf(c.from, self));
  const gone = [...calls.filter((c): c is Extract<Decoded, { kind: 'send-token' }> => c.kind === 'send-token'), ...moves.filter((c) => c.shape === 'transferFrom')];
  const taken = takenOf(d);
  const nfts = nftsOut(d);
  const paid = payoutsOf(d);
  // At a contract that the app does not know by its address, a function's name is all there is to go by: it can take more
  // than its call says, and it can fail just when it is tried.
  const isKnownContract = (to: Address): boolean => {
    if (isUniswap(to) || networkBehind(to) !== null) return true;
    const token = f.name(f.on, to);
    return !!token && !token.stranger;
  };
  const namesIt = taken.length > 0 || nfts.each.length > 0 || ('value' in d && d.value > 0n);
  return {
    coin: 'value' in d ? d.value : 0n,
    tokens: summed([...(unread ? [] : gone), ...taken, ...soldBeside(d, d)]).filter(named),
    nfts: summed([
      ...nfts.each.flatMap((x) => (x.token ? [{ token: x.token, amount: x.amount ?? 1n }] : [])),
      ...moves.filter((c) => c.shape !== 'transferFrom').flatMap((c) => c.items.map((x) => ({ token: c.token, amount: x.amount }))),
      ...(unread === 'nft' ? gone.map((c) => ({ token: c.token, amount: 1n })) : []),
    ]).flatMap(({ token, amount }) => (amount > 0n ? [{ token, count: amount }] : [])),
    back: summed(soldFor(d, self) ?? []).filter(named),
    deposit: taken.filter(named).map((x) => ({ ...x, decimals: f.name(f.on, x.token)!.decimals })),
    // Of a single call that pays someone else, where it names all that goes to them. (Of several, one may not be read.)
    all: d.kind === 'contract-call' && namesIt && paid.length > 0 && !d.silent && !nfts.blind && paid.every((x) => !x.more && (x.shares !== undefined || !!x.takes || !!x.nfts)) && taken.every(named) && isKnownContract(d.to),
  };
}

/** The amounts of what a request puts at stake, as they were read or its call names them, each token's once: くわしく見る has all the digits of those the sheet calls very large. */
function amountsRead(d: Decoded, f: Facts): (Named & { amount: bigint })[] {
  const held = (on: Network['id'], tokens: Address[]) =>
    [...new Set(tokens)].flatMap((a) => {
      const [token, amount] = [f.name(on, a), f.stake.balance(on, a)];
      return token && !token.posing && amount ? [{ ...token, amount }] : [];
    });
  const of = (x: Decoded, on: Network['id']): (Named & { amount: bigint })[] => {
    if (x.kind === 'batch') return x.calls.flatMap((c) => of(c, on));
    if (x.kind === 'meta-tx') return x.inner ? of(x.inner, on) : [];
    if (x.kind === 'approve') return x.unlimited ? held(on, [x.token]) : [];
    if (x.kind === 'permit') return x.revoke || !x.unlimited ? [] : held(on, allowedBySignature(x).filter((e) => noLimit(e.amount)).map((e) => e.token));
    if (x.kind !== 'contract-call') return [];
    const there = x.there?.network && x.there.call ? of(x.there.call, x.there.network) : [];
    const sells = x.sells && !noLimit(x.sells.amount) ? f.name(on, x.sells.token) : null;
    if (sells && !sells.posing) return [{ ...sells, amount: x.sells!.amount }];
    return x.right ? [...there, ...rightAmounts(x.right, readOfRight(x.right, x.to, f, on)), ...held(on, (x.right.takes ?? []).flatMap((t) => (t.amount === null ? [t.token] : [])))] : there;
  };
  const all = of(d, f.on);
  return all.filter((x, i) => all.findIndex((y) => y.symbol === x.symbol && y.decimals === x.decimals && y.amount === x.amount) === i);
}

/** Someone a request names, shown whole: all that they are in it, and their address; `to` null for one that cannot be read, and for a key (`key`), which is no address. `right`: they get a lasting right; `sent`: a multicall sends them something and lets them use something too; `paid`: they are here as who receives, or who takes a fee (some languages have one word for that and for whom something is sent to). `weight`: how much they get (weigh.ts). */
type Party = { labels: string[]; to: Address | null; weight: number; key?: true; right?: true; sent?: true; paid?: true };

/** Who receives by a call that pays them, everyone. */
const paidParties = (d: Decoded, label = tl('受け取り先')): Party[] => payoutsOf(d).map((p) => ({ labels: [label], to: p.payee, weight: WEIGHT.once, paid: true }));

/** What somebody is called who may take or use what a request lets go: a signature gives them the right to withdraw it, whatever its kind (the owner's words, D27 of 2026-12-25). */
const mayUse = (d: Decoded): string => (d.kind === 'permit' || d.kind === 'signed-transfer' ? tl('引き出せるようになる相手') : tl('使えるようになる相手'));

/** Who gets a right, everyone. */
const rightParties = (r: Right): Party[] => [r.to, ...(r.more ?? [])].map((to, i): Party => ({ labels: [partyLabel(r)], to, weight: weighsRight(r), right: true, ...(i === 0 && r.key ? { key: true } : null) }));

/** One of them where there is no address to be compared: nobody's among them, wherever it stands in a call. */
const partyText = (x: Party): string | null => (x.to ? (isNobody(x.to) ? tl('だれのものでもないアドレス') : null) : x.key ? tl('鍵（アドレスではありません）') : tl('読めません'));

/**
 * Somebody whose address only looks like one that the owner knows (alikeGetters), where the sheet would not have them by
 * fours, to be compared: who gets an allowance (in one line), or gets something by a request inside this one (by their
 * ends: a signature that somebody else carries out, a multicall on another network). By all that they get there.
 */
function asAlike(d: Decoded, lead: Decoded, who: Address, self?: Address): Party[] {
  const inside = paying(d);
  const all = [inside, ...(inside.kind === 'contract-call' && inside.there?.call ? [inside.there.call] : [])].flatMap((x): Party[] => [
    ...paidParties(x, onlyFee(x, self) ? tl('手数料の受け取り先') : undefined),
    ...handedOf(x),
    ...callsOf(x).flatMap(partiesIn),
    ...(x.kind === 'permit' ? [{ labels: [mayUse(x)], to: x.spender, weight: WEIGHT.allowance }] : []),
  ]);
  const theirs = all.filter((x) => x.to !== null && isSelf(x.to, who));
  return theirs.slice(0, 1).map((x) => ({ ...x, labels: [...new Set(theirs.flatMap((y) => y.labels))], weight: Math.max(allowedWeight(d, lead, who), ...theirs.map((y) => y.weight)), ...(theirs.some((y) => y.paid) ? { paid: true } : null) }));
}

/** Added to the weight of the one the title speaks of, who stands before all the others, also where one of these gets as much or more. */
const AHEAD = 10;

/** How much somebody gets by the allowances of a request: the heaviest of theirs. */
const allowedWeight = (d: Decoded, lead: Decoded, who: Address): number => Math.max(0, ...callsOf(d).map((c) => (isSelf(who, allowedBy(c) ?? undefined) ? weighs(c) + (c === lead ? AHEAD : 0) : 0)));

/**
 * Everyone who is shown whole in red, by fours, to be compared: who a Uniswap payout or a vault's withdrawal pays when it
 * is not the owner (D100, D101, audit A4-C280); whom a request names on the other network (audit A4-M14); who a contract,
 * or a shop's money, is handed to (audit A4-C331); and who gets a lasting right (D7). Each address once, with all that it
 * is in the request; also that it gets an allowance (`spenders`), and those who get one and are sent something, who stood
 * there by their ends and again whole; and everyone whose address only looks like one that the owner knows (`alike`). Of
 * those who take the site's fee (`takers`) one who is here for something else is called that too (audit A4-J287).
 * First the one the title speaks of (`lead`), then who gets the most (weigh.ts), and of those who get as much the one
 * whom the owner does not know, whatever order a site puts them in: thirty of them may fill several screens. An
 * extension's step (no `facts`) lists the addresses it names itself, and keeps the order of its calls.
 */
function partiesOf(d: Decoded, lead: Decoded, spenders: readonly Address[], facts: Facts | null, self?: Address, alike: readonly Address[] = [], takers: readonly Address[] = []): Party[] {
  const ext = !facts;
  const whoIn = (x: Decoded): Party[] => [
    // (Not who takes a fee, where the request is red for that alone: they are in くわしく見る, D22.)
    ...(onlyFee(d, self) ? [] : paidParties(x)),
    ...namedThere(x, facts, self),
    ...handedOf(x, ext),
    ...(ext ? [] : rightsOf(x).flatMap(rightParties)),
    ...(ext || x.kind !== 'batch' ? [] : recipientsOf(x).flatMap((to): Party[] => (spenders.some((a) => isSelf(a, to)) ? [{ labels: [tl('送り先')], to, weight: WEIGHT.once, sent: true }] : []))),
  ];
  const out: Party[] = [];
  for (const x of whoIn(d)) {
    const same = out.find((y) => (x.to ? y.to !== null && isSelf(y.to, x.to) : y.to === null && y.key === x.key));
    if (!same) {
      const allowed = x.to !== null && spenders.some((a) => isSelf(a, x.to!));
      const labels = [...x.labels, ...(allowed ? [tl('使えるようになる相手')] : [])].filter((l, i, list) => list.indexOf(l) === i);
      out.push({ ...x, labels, weight: allowed ? Math.max(x.weight, allowedWeight(d, lead, x.to!)) : x.weight });
    } else {
      same.labels.push(...x.labels.filter((l) => !same.labels.includes(l)));
      same.weight = Math.max(same.weight, x.weight);
      if (x.right) same.right = true;
      if (x.paid) same.paid = true;
    }
  }
  if (ext) return out;
  for (const to of alike) if (!out.some((x) => x.to !== null && isSelf(x.to, to))) out.push(...asAlike(d, lead, to, self));
  // (くわしく見る does not name them again.)
  for (const x of out) if (x.to && !x.paid && takers.some((a) => isSelf(a, x.to!))) x.labels.unshift(tl('手数料の受け取り先'));
  // (A key, and one that cannot be read, are nobody that the owner knows. What goes to nobody is lost: that stands before
  // whoever they do know.)
  const rank = (x: Party) => (!x.to ? 1 : isNobody(x.to) ? 0.5 : facts.strange(x.to));
  out.sort((a, b) => b.weight - a.weight || rank(b) - rank(a));
  // (Of thirty who all get what the title speaks of, one: the others are not to hide who gets more by another call.)
  const titled = lead === d ? [] : whoIn(lead);
  const first = out.find((x) => titled.some((y) => x.to && y.to && isSelf(x.to, y.to))) ?? out.find((x) => x.labels.some((l) => titled.some((y) => y.labels.includes(l))));
  return first ? [{ ...first, weight: first.weight + AHEAD }, ...out.filter((x) => x !== first)] : out;
}

/**
 * What an order is called, by what its type tells of it (many sites name theirs just "Order"). An NFT order's type has
 * one name for selling and for buying, where the signer's own money goes out: never called a sale (audit A4-L54).
 */
const ORDER_NAME: Record<OrderAsset, string> = { nft: msg('売り買いの注文'), token: msg('トークンの交換の注文'), any: msg('売り買いの注文') };
/** The price is not read (only the order's type is): said so, and not that it should be checked (audit A4-L16), which sent the owner to the site's own page. */
const ORDER_WARNING: Record<OrderAsset, string> = {
  nft: msg('署名すると、売り買いの注文が出されます。何をいくらで出すのかは、このアプリでは読めません。サイトの表示だけを信じないでください。'),
  token: msg('署名すると、トークンを交換する注文が出されます。額は、このアプリでは読めません。サイトの表示だけを信じないでください。'),
  any: msg('署名すると、売り買いの注文が出されます。何をいくらで出すのかは、このアプリでは読めません。サイトの表示だけを信じないでください。'),
};

/** The most people who stand one by one above what the sheet says of the request. */
const MOST_ABOVE = 4;

/** The same request with the calls of a multicall in the order they are told in, whatever order a site puts them in (weigh.ts). */
const inOrder = (d: Decoded, unread: boolean): Decoded => (d.kind === 'batch' ? { ...d, calls: heaviestFirst(d, undefined, unread) } : d);

const addsAdmin = (d: Decoded): boolean => handsOver(d) === 'admin';

/**
 * Whom a request hands a contract or a shop's money to; `to` null when it cannot be read. Every call's of a multicall,
 * whichever leads it (audit A4-J37), the last one first (heaviestFirst): it is the last that stays, and a site can put
 * thirty others before it. `ext`: an extension's step, whose calls keep their order.
 */
const handedOf = (d: Decoded, ext = false): Party[] =>
  (ext ? callsOf : heaviestFirst)(paying(d)).flatMap((c): Party[] =>
    c.kind === 'contract-call' && c.handedTo !== undefined ? [{ labels: [c.redFlag !== 'owner' ? tl('新しい届け先') : addsAdmin(c) ? tl('新しい管理者') : tl('新しい持ち主')], to: c.handedTo, weight: weighs(c) }] : [],
  );

/**
 * What a multicall hands over besides what the title speaks of (`lead`), each kind once, and that nobody can say how much
 * that is (D8). Who gets it is whole on the sheet, but a site can put thirty others there with them, and what they become
 * would be found only among those.
 */
function handedLines(d: Decoded, lead?: Decoded): string[] {
  const [titled, all] = [lead ? handsOver(lead) : null, new Set(callsOf(d).map(handsOver))];
  const also = (x: 'owner' | 'admin' | 'payout') => x !== titled && all.has(x);
  // (Once: the title's own sentence has it too, and it is one contract.)
  const inIt = titled === 'owner' || titled === 'admin' ? '' : tl('そこにいくら入っているかは分かりません。');
  return [
    ...(also('owner') ? [sentences(tl('コントラクトの持ち主も変わります。'), inIt)] : []),
    ...(also('admin') ? [sentences(tl('コントラクトの管理者も増えます。'), also('owner') ? '' : inIt)] : []),
    ...(also('payout') ? [sentences(tl('お金の届け先も変わります。'), tl('その額は分かりません。'))] : []),
  ];
}

/** Those of a multicall that are not read, but for the one the title speaks of. (What an order sells has a line: orderLines.) */
const unreadBeside = (d: Decoded, lead: Decoded, facts: Facts | null): Decoded[] => callsOf(d).filter((c) => c !== lead && isUnread(c) && !(c.kind === 'contract-call' && sold(c, facts)));

/**
 * What a batch's moves out of the owner's holding take besides the call the sheet speaks of: a token's amount in all,
 * NFTs by their numbers, or how many kinds (audit A4-C281). Its sends too where its own token is not read as one: they
 * have no amount to be said, and are NFTs or a token without a name (audit A4-J235). `sent`: what its sends move besides,
 * of the same token (`ours`): one sum with the moves, or one sentence could stand twice (D3). (`ext`: an extension's step
 * has a sentence for each, as before.)
 */
function otherMoves(d: Decoded, lead: Decoded, ours: Named | null, sent: bigint | null, unread: TokenInfo['unread'] | null, self: Address | undefined, ext: boolean): string[] {
  const gone = callsOf(d).filter((c): c is Leaves => c !== lead && (c.kind === 'send-token' ? !!unread : c.kind === 'move' && isSelf(c.from, self) && !movesNothing(c, !!unread)));
  const { amounts, nfts, blind } = apart(gone, unread);
  const both = [sent, amounts.length ? sumOf(amounts) : null].filter((x) => x !== null);
  const sums = ext || !both.length ? both : [both.reduce((all, x) => all + x, 0n)];
  const out = [...sums.map((x) => (ours ? letText(ours, x, null) : '… …')), ...nftsInWords(nfts, blind.length)];
  return out.map((what) => tl('{what} も出ていきます。', { what }));
}

/**
 * What a site's multicall moves of somebody else's, but for the call the sheet speaks of: they let the owner move it once,
 * and it may be another account of the owner's own. It makes the sheet red, whatever stands in its title, so it says why,
 * and what to do; not again where the title's call is one of these (warningFor). Of all its calls: what comes to the owner
 * by one is somebody's all the same.
 */
function theirMoves(d: Decoded, lead: Decoded, ours: Named | null, unread: TokenInfo['unread'] | null, self: Address | undefined): string {
  const isTheirs = (c: Decoded): c is Extract<Leaves, { kind: 'move' }> => c.kind === 'move' && !isSelf(c.from, self);
  const { amounts, nfts, blind } = apart(callsOf(d).filter(isTheirs).filter((c) => c !== lead && !movesNothing(c, !!unread)), unread);
  const all = [...(amounts.length ? [ours ? letText(ours, sumOf(amounts), null) : '… …'] : []), ...nftsInWords(nfts, blind.length)];
  if (!all.length) return '';
  const what = all.join(tl('、'));
  return isTheirs(lead) ? tl('ほかのアドレスの {what} も動かします。', { what }) : tl('ほかのアドレスの {what} も、あなたに出された許可で動かします。心当たりがなければ、ことわってください。', { what });
}

/** What several token sends move in all. */
const sumOf = (sends: { amount: bigint }[]): bigint => sends.reduce((all, x) => all + x.amount, 0n);

/** Who a request lets use tokens or NFTs, when it gives an allowance (audit A4-I26); null for a take-back of a collection or a signature, and anything else. */
function allowedBy(d: Decoded): Address | null {
  if (d.kind === 'approve') return d.spender;
  if (d.kind === 'approve-all') return d.approved ? d.operator : null;
  return d.kind === 'permit' && !d.revoke ? d.spender : null;
}

type There = NonNullable<Extract<Decoded, { kind: 'contract-call' }>['there']>;
/** A multicall that is run on another network of the app's: its calls are told one by one, as those of one that someone else carries out are (innerWords). */
const multicallThere = (d: Decoded): { network: 'base'; call: Extract<Decoded, { kind: 'batch' }> } | null =>
  d.kind === 'contract-call' && d.there?.network && d.there.call?.kind === 'batch' ? { network: d.there.network, call: d.there.call } : null;

/** Who gets something by one call there: what it sends, the use of what it allows, or a lasting right (D7), one that nobody can read among them. (A contract that is handed over: handedOf.) */
const partiesIn = (c: Decoded): Party[] =>
  c.kind !== 'contract-call' ? gettersOf(c).map((to): Party => ({ to, weight: weighs(c), ...(allowedBy(c) ? { labels: [tl('使えるようになる相手')] } : { labels: [tl('受け取り先')], paid: true }) })) : c.right ? rightParties(c.right) : [];

/**
 * Whom a call that acts on another network names there: who gets what it sends, who may use what it allows, who gets a
 * right (D7) or the contract itself, else the contract it runs (audit A4-M14); and who gets back what is left over of the
 * coin, when that is somebody else. Of a multicall there, who is paid, who it hands the contract to, and the one who gets
 * the most of all, whom the question after the swipe names (peopleThere); the box has the others by their ends
 * (innerWords), but on a network that is none of the app's, where it tells none of the calls: there everyone. An
 * extension's step (no `facts`) names of a multicall only who is paid.
 */
function namedThere(d: Decoded, facts: Facts | null, self?: Address): Party[] {
  const ext = !facts;
  const there = d.kind === 'contract-call' ? d.there : undefined;
  const x = there?.call;
  const back: Party[] = there?.refund && !ext ? [{ labels: [tl('余った分の受け取り先')], to: there.refund, weight: WEIGHT.once }] : [];
  if (!x || !('to' in x || x.kind === 'approve' || x.kind === 'approve-all')) return back;
  const most = x.kind === 'batch' && facts ? peopleThere(x, facts.strange, self).first : undefined;
  const getters = x.kind !== 'batch' ? partiesIn(x) : ext ? [] : callsOf(x).flatMap(partiesIn);
  const all: Party[] = [
    // (Not who takes a fee and nothing else, as at home: partiesOf.)
    ...(onlyFee(x, self) ? [] : paidParties(x)),
    ...(ext ? [] : handedOf(x)),
    ...(x.kind !== 'batch' ? getters : getters.filter((p) => (there?.network ? !!most && !!p.to && isSelf(p.to, most) : !p.to || !isSelf(p.to, self)))),
  ];
  const run: Party = { labels: [tl('実行される相手')], to: x.kind === 'approve' ? x.token : x.kind === 'approve-all' ? x.collection : x.to, weight: WEIGHT.other };
  return [...(all.length ? all : [run]), ...back];
}

/** The token of a call on another network, when that is one of the app's and the wallet knows it. */
const listedThere = ({ network, call: x }: There): Named | null => (network && x && isOfToken(x) ? knownToken(NETWORKS[network], x.token) : null);

/** What a move there takes of the owner's, in words (audit A4-J247); null for one of what somebody else holds, and for a token that is not listed. */
function movedThere(there: There, self?: Address): string | null {
  const { call: x } = there;
  if (!there.network || x?.kind !== 'move' || !isSelf(x.from, self)) return null;
  if (x.shape !== 'transferFrom') return moveWhat(x, String);
  const token = listedThere(there);
  return token ? `${formatAmount(x.amount, token.decimals, 6)} ${token.symbol}` : null;
}

/**
 * What such a call does there with what the owner holds there (audit A4-M14), and how much that is (D8). Whom it names is
 * whole on the sheet, so not here. `told`: the first call of a multicall, in words (innerWords). An extension's step
 * (no `facts`) keeps the words it had.
 */
function thereText(there: There, self: Address | undefined, facts: Facts | null, told?: string): string {
  const { call: x, coin } = there;
  const ofSite = (text: string) => (facts ? text : '');
  const unknown = ofSite(tl('いくら動くかは分かりません。'));
  // Of a network that the app cannot name it knows no token, nor what its coin is.
  if (!there.network) return sentences(tl('別のネットワークで、あなたの名前の操作が実行されます。そこにあるお金やトークンが動くことがあります。'), unknown);
  const { name: network, chain } = NETWORKS[there.network];
  const coins = `${formatAmount(coin, 18, 6)} ${chain.nativeCurrency.symbol}`;
  const coinThere = coin > 0n ? tl('{network} にあるあなたの {amount} も出ていきます。', { network, amount: coins }) : '';
  if (told !== undefined) return sentences(tl('{network} で、次の操作が、あなたの名前で実行されます：{call}。', { network, call: told }), coinThere);
  const token = listedThere(there);
  const amount = token && (x?.kind === 'send-token' || x?.kind === 'approve') ? `${formatAmount(x.amount, token.decimals, 6)} ${token.symbol}` : null;
  if (x?.kind === 'send-native' && addsToCoin(there)) {
    return tl('{network} で、受け取り先に {amount} が届きます。そのうち {part} は、{network} にあるあなたのお金です。', { network, amount: `${formatAmount(x.value, 18, 6)} ${chain.nativeCurrency.symbol}`, part: coins });
  }
  if (x?.kind === 'send-native') return tl('{network} にあるあなたの {amount} が、受け取り先に送られます。', { network, amount: coins });
  // (Whatever else the call does there: the site picks the contract, and one that takes the coin can have any of these.)
  const also = ofSite(coinThere);
  const moved = movedThere(there, self);
  if (moved) return sentences(tl('{network} にあるあなたの {amount} が、受け取り先に送られます。', { network, amount: moved }), also);
  if (x?.kind === 'send-token') {
    return amount
      ? sentences(tl('{network} にあるあなたの {amount} が、受け取り先に送られます。', { network, amount }), also)
      : sentences(tl('{network} にあるあなたのトークンが、受け取り先に送られます。', { network }), ofSite(tl('いくらかは分かりません。')), also);
  }
  const later = ofSite(tl('これから入る分も同じです。'));
  if (x?.kind === 'approve-all' && x.approved) {
    const held = facts ? facts.stake.nfts(there.network, x.collection) : null;
    return sentences(
      held === null || held === 0n ? tl('{network} にあるあなたの NFT を、いつでも全部動かせる許可が出ます。', { network }) : tl('{network} にあるあなたの {token} を、いつでも全部動かせる許可が出ます。', { network, token: nftText(held ?? null) }),
      later,
      held === null ? ofSite(tl('今いくつ持っているかは分かりません。')) : held === 0n ? tl('今は 1 個も持っていません。') : '',
      also,
    );
  }
  if (x?.kind === 'approve' && x.amount > 0n) {
    // (One by Permit2 ends by itself; the day is in くわしく見る, as of one given on this network.)
    const ends = !!facts && x.via === 'permit2' && !farAhead(x.expiration ?? 0n);
    if (!x.unlimited || !(facts || token)) {
      const what = { network, amount: amount ?? '' };
      return amount
        ? sentences(ends ? tl('{network} にあるあなたの {amount} を、許可が終わる日まで動かせる許可が出ます。', what) : tl('{network} にあるあなたの {amount} を、いつでも動かせる許可が出ます。', what), also)
        : sentences(ends ? tl('{network} にあるあなたのトークンを、許可が終わる日まで動かせる許可が出ます。', { network }) : tl('{network} にあるあなたのトークンを、いつでも動かせる許可が出ます。', { network }), ofSite(tl('いくらかは分かりません。')), also);
    }
    const held = facts ? facts.stake.balance(there.network, x.token) : null;
    // (All of it is all of it, also of a token the wallet does not know there: only how much that is needs its decimals.)
    const what = token ? { network, token: held ? amountText({ ...token, amount: held }) : held === undefined ? `… ${token.symbol}` : token.symbol } : null;
    const all = what
      ? ends
        ? tl('{network} にあるあなたの {token} を、許可が終わる日まで全部動かせる許可が出ます。', what)
        : tl('{network} にあるあなたの {token} を、いつでも全部動かせる許可が出ます。', what)
      : ends
        ? tl('{network} にあるあなたの未登録のトークンを、許可が終わる日まで全部動かせる許可が出ます。', { network })
        : tl('{network} にあるあなたの未登録のトークンを、いつでも全部動かせる許可が出ます。', { network });
    return sentences(
      all,
      later,
      held === 0n ? tl('今の残高は 0 です。') : held === null || (held && !token) ? ofSite(tl('今の残高は分かりません。')) : '',
      also,
    );
  }
  if (x?.kind === 'contract-call' && x.right) return sentences(tl('{network} で、あなたの名前の許可が出ます。', { network }), ...rightWords(x.right, readOfRight(x.right, x.to, facts, there.network), false).box, also);
  // What is taken back is said as in a multicall there (innerLine).
  if (facts && token && x?.kind === 'approve' && takesBack(x)) return sentences(tl('{network} で、次の操作が、あなたの名前で実行されます：{call}。', { network, call: tl('{symbol} の許可を取り消す', { symbol: token.symbol }) }), coinThere);
  // (Taking a permission back touches no amount.)
  const back = x?.kind === 'approve' || x?.kind === 'approve-all';
  return sentences(
    tl('{network} で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。', { network }),
    coinThere,
    back ? '' : coin > 0n ? ofSite(tl('ほかに何がいくら出ていくかは分かりません。')) : unknown,
  );
}

/** What くわしく見る adds of such a call: the token, how much where the warning could not say it (thereText), and what is run. Not what is whole on the sheet (audit A4-J62). */
function thereLines(d: Decoded, there: There, self: Address | undefined, facts: Facts | null): [string, string][] {
  const { call: x } = there;
  if (!x) return [];
  const ext = !facts;
  const named = (a: Address) => namedThere(d, facts, self).some((n) => n.to && isSelf(n.to, a));
  const amount = x.kind === 'send-token' || (x.kind === 'approve' && (ext || !x.unlimited)) ? (listedThere(there) ? null : x.amount) : null;
  return [
    ...('token' in x && !named(x.token) ? [[tl('トークン'), x.token] as [string, string]] : []),
    ...(x.kind === 'approve-all' && !named(x.collection) ? [[tl('コレクション'), x.collection] as [string, string]] : []),
    ...(amount !== null ? [[tl('量'), noLimit(amount) ? tl('無制限') : amount.toString()] as [string, string]] : []),
    ...(x.kind === 'approve' && x.via === 'permit2' && !takesBack(x) && !ext ? [[tl('許可が終わる日'), allowanceEnd(x.expiration ?? 0n)] as [string, string]] : []),
    ...(x.kind === 'move' ? moveLines(x, movedThere(there, self) !== null && (x.shape !== 'multi' || eachNumber(x.items).length === 1)) : []),
    ...(!there.network && there.coin > 0n ? [[tl('量'), formatAmount(there.coin, 18, 18)] as [string, string]] : []),
    // (One that gives a right names who gets it on the sheet, and the contract only here; so does one that hands the contract over, and any that pays someone.)
    ...(((x.kind === 'contract-call' && (x.right || x.handedTo !== undefined || (!ext && payoutsOf(x).length > 0))) || (x.kind === 'batch' && !ext)) && !named(x.to) ? [[tl('コントラクト'), x.to] as [string, string]] : []),
    ...(x.kind === 'contract-call' ? [[tl('実行される関数'), fnLine(x, x.selector)[1]] as [string, string]] : []),
    ...(x.kind === 'batch' ? callLines(x.calls, there.network ? listedOn(there.network) : [], !ext) : []),
  ];
}

const isSelf = (a: Address, self?: Address) => !!self && a.toLowerCase() === self.toLowerCase();

function titleFor(
  d: Decoded,
  /** What its token is called; null while that is read. */
  token: Named | null,
  network: Network,
  b: (text: string) => ReactNode,
  ext: StepView | undefined,
  unread: TokenInfo['unread'] | null,
  self: Address | undefined,
  /** What was read of what it puts at stake (D8); null for an extension's step, which keeps the words it had. */
  facts: Facts | null,
): Title {
  const native = network.chain.nativeCurrency.symbol;
  const sym = token ? nameText(token) : '…';
  const fmt = (v: bigint) => (token ? formatAmount(v, token.decimals, 6) : '…');
  const much = (v: bigint) => (token ? muchOf(token, v) : '… …');
  // (One that a call of its own leads is titled as that call.)
  if (d.kind === 'batch') {
    // Several token sends: how many, and how much in all (audit A4-L62). Coin sent along is in the warning.
    const sends = realSends(d, facts?.strange, !!unread);
    if (sends.length > 1 && !d.redFlag) return tr('{n} 件の送金で、合計\n{strong} を送りますか？', { n: sends.length, strong: b(much(sumOf(sends))) });
    if (d.value > 0n) return tr('サイトの操作で\n{strong} 出ていきます', { strong: b(`${formatAmount(d.value, 18, 6)} ${native}`) });
    if (callCount(d) === 1 && !ext) return tr('このサイトの{strong}を実行しますか？', { strong: b(tl('操作')) });
    return tr('このサイトの {strong}をまとめて実行しますか？', { strong: b(tl('{n} 件の操作', { n: callCount(d) })) });
  }
  if (d.kind === 'move') {
    const what = moveWhat(d, much, unread);
    return isSelf(d.from, self) ? tr('{strong} を送りますか？', { strong: b(what) }) : tr('{from} の\n{strong} を動かしますか？', { from: short(d.from), strong: b(what) });
  }
  // Several tokens, and a take-back, before a token that cannot be read: a site puts what it likes first in the list
  // (audit A4-L55).
  if (d.kind === 'permit' && batchKinds(d) > 1) {
    const kinds = tl('{n} 種類のトークン', { n: batchKinds(d) });
    return d.revoke ? tr('このサイトへの\n{strong}\n署名をしますか？', { strong: b(tl('{symbol} の許可を取り消す', { symbol: kinds })) }) : tr('{strong}の\n引き出し権限を与える\n署名をしますか？', { strong: b(kinds) });
  }
  // An allowance of 0 takes one back, as that signature does; at a contract that is no token it may be of the NFT number 0.
  if (facts && takesBack(d) && !unread) return tr('{strong} の許可を取り消しますか？', { strong: b(sym) });
  // Nor is there an amount of one that calls itself like a token the wallet knows: that it is another. (All of it: below.)
  const poses = !!token?.posing && !('unlimited' in d && d.unlimited);
  if ((unread || poses) && (d.kind === 'approve' || d.kind === 'send-token' || (d.kind === 'permit' && !d.revoke) || d.kind === 'signed-transfer')) {
    const [what, signed] = poses ? [sym, sym] : [unreadWhat(unread, d.amount), tl('読めないトークン')];
    if (d.kind === 'approve') return tr('このサイトに\n{strong}を動かす許可を出しますか？', { strong: b(what) });
    if (d.kind === 'send-token') return tr('{strong} を送りますか？', { strong: b(what) });
    return tr('{strong}の\n引き出し権限を与える\n署名をしますか？', { strong: b(signed) });
  }
  if (ext) {
    // An extension's step: the allowance names who gets it; any other call names its function.
    if (d.kind === 'approve') {
      const upTo = b(tl('{amount} {symbol} まで', { amount: fmt(d.amount), symbol: sym }));
      return ext.allowanceTo ? tr('{spender} に\n{strong}使う許可を出しますか？', { spender: ext.allowanceTo, strong: upTo }) : tr('この相手 に\n{strong}使う許可を出しますか？', { strong: upTo });
    }
    if (d.kind === 'contract-call') return tr('コントラクトの関数\n{strong} を実行しますか？', { strong: b(ext.functionName) });
  }
  // All of a token, or of a collection: how much that is now (the owner's words of 2026-12-24).
  if (facts && (d.kind === 'approve' || (d.kind === 'permit' && !d.revoke)) && d.unlimited) return allowanceTitle(facts.name(facts.on, d.token), facts.stake.balance(facts.on, d.token), d.kind === 'permit', b);
  if (facts && d.kind === 'approve-all' && d.approved) return collectionTitle(facts.stake.nfts(facts.on, d.collection), b);
  switch (d.kind) {
    case 'send-native':
      return tr('{strong} を送りますか？', { strong: b(`${formatAmount(d.value, 18, 6)} ${native}`) });
    case 'send-token':
      return tr('{strong} を送りますか？', { strong: b(much(d.amount)) });
    case 'approve':
      return d.unlimited
        ? tr('このサイトに\n{strong}あずけますか？', { strong: b(tl('{symbol} を全部', { symbol: sym })) })
        : d.increase
          ? tr('このサイトが使える量を\n{strong}増やしますか？', { strong: b(tl('{amount} {symbol} ぶん', { amount: fmt(d.amount), symbol: sym })) })
          : tr('このサイトに\n{strong}使う許可を出しますか？', { strong: b(tl('{amount} {symbol} まで', { amount: fmt(d.amount), symbol: sym })) });
    case 'approve-all':
      return d.approved
        ? tr('このサイトに\n{strong}あずけますか？', { strong: b(tl('NFT を全部')) })
        : tr('NFT の{strong}ますか？', { strong: b(tl('あずけを取り消し')) });
    case 'permit':
      if (d.revoke) return tr('このサイトへの\n{strong}\n署名をしますか？', { strong: b(tl('{symbol} の許可を取り消す', { symbol: unread ? tl('読めないトークン') : sym })) });
      return tr('{strong} の\n引き出し権限を与える\n署名をしますか？', { strong: b(much(d.amount)) });
    // A send by a signature alone as well: whoever holds it takes the money (the owner's words, D27 of 2026-12-25).
    case 'signed-transfer':
      return tr('{strong} の\n引き出し権限を与える\n署名をしますか？', { strong: b(much(d.amount)) });
    case 'order':
      return tr('{strong}に署名しますか？', { strong: b(tl(ORDER_NAME[d.asset])) });
    case 'raw-message':
      return tr('{strong}署名です', { strong: b(tl('中身の分からない')) });
    case 'message':
      return d.signIn && !d.signIn.matches
        ? tr('{strong}へのログインです', { strong: b(otherSite(d.signIn)) })
        : tr('このサイトに{strong}しますか？', { strong: b(tl('署名')) });
    case 'typed-data':
      return tr('このサイトに\n{strong}をしますか？', { strong: b(tl('中身の分からない署名')) });
    case 'meta-tx':
      return tr('このサイトに\n{strong}を任せますか？', { strong: b(tl('あなたの代わりの操作')) });
    case 'contract-call':
      // Named for what they do (audit L17); the warning says the rest.
      if (d.redFlag === 'payout') return tr('{strong}\nを変えますか？', { strong: b(tl('お金の届け先')) });
      if (addsAdmin(d)) return tr('コントラクトの{strong}を増やしますか？', { strong: b(tl('管理者')) });
      if (d.redFlag === 'owner') return tr('コントラクトの{strong}を変えますか？', { strong: b(tl('持ち主')) });
      if (d.redFlag === 'own-shop') return tr('{strong}への操作を実行しますか？', { strong: b(tl('あなたのお店')) });
      // A call to the signing account itself (audit A2-M4, D97).
      if (d.redFlag === 'self') return tr('{strong}を実行しますか？', { strong: b(tl('自分のアドレスへの呼び出し')) });
      // Done on another network, as the owner; and the stake of a validator (audit A4-M14, A4-L132).
      if (d.there) return tr('{strong}を実行しますか？', { strong: b(d.there.network ? tl('{network} での操作', { network: NETWORKS[d.there.network].name }) : tl('別のネットワークでの操作')) });
      // What the owner has at a service, and who gets a right over it (D7). An extension's step has the title above.
      if (d.redFlag === 'right' && d.right) return rightTitle(d.right, readOfRight(d.right, d.to, facts), b);
      if (d.redFlag === 'order' && sold(d, facts)) return tr('{strong}\nを売る注文を出しますか？', { strong: b(sold(d, facts)!) });
      // As the signature of the same order is (audit A4-L128).
      if (d.redFlag === 'order') return tr('{strong}に署名しますか？', { strong: b(tl(ORDER_NAME[d.asset ?? 'nft'])) });
      if (d.redFlag === 'hash') return tr('{strong}\nをしますか？', { strong: b(tl('中身の分からない承認')) });
      if (d.redFlag === 'stake') return tr('{strong}を実行しますか？', { strong: b(tl('ステークの移動')) });
      return d.value > 0n
        ? tr('サイトの操作で\n{strong} 出ていきます', { strong: b(`${formatAmount(d.value, 18, 6)} ${native}`) })
        : tr('このサイトの{strong}を実行しますか？', { strong: b(tl('操作')) });
    case 'deploy':
      return tr('{strong}操作です', { strong: b(tl('コントラクトを作る')) });
  }
}

/** What an order that a call puts up sells, where the call says it and the token is read: 「100 USDC」 (D5). */
const sold = (d: Extract<Decoded, { kind: 'contract-call' }>, facts: Facts | null): string | null => (d.sells ? soldWords(d.sells, facts) : null);
function soldWords({ token: address, amount }: { token: Address; amount: bigint }, facts: Facts | null): string | null {
  const token = facts?.name(facts.on, address);
  if (!token) return null;
  return noLimit(amount) && !token.posing ? tl('{symbol} 全部', { symbol: nameText(token) }) : tokenText(token, amount);
}
/** What the orders of a multicall sell besides the one that the title speaks of, where they say it. */
const orderLines = (d: Decoded, lead: Decoded, facts: Facts | null): string[] =>
  soldBeside(d, lead).flatMap((x) => {
    const what = soldWords(x, facts);
    return what ? [tl('{what} を売る注文も出します。', { what })] : [];
  });

/** "0xBAd0 ・・ 0Bad", as the sheet writes an address. */
const short = (a: string) => tl('{start} ・・ {end}', { start: a.slice(0, 6), end: a.slice(-4) });

/** How a sentence of the box writes an address: by its ends, whole, or that it is above. */
type Write = (a: Address) => string;
/** What a call that someone else carries out is told with. */
type InnerView = { native: string; facts: Facts; write: Write; self?: Address };

/** Who may take whatever there is of something by a call: all of a token or a collection, or by a lasting right. Null for any other, whose amount is its own. */
function takersOf(d: Decoded): Address[] | null {
  if (d.kind === 'approve') return d.unlimited ? [d.spender] : null;
  if (d.kind === 'approve-all') return d.approved ? [d.operator] : null;
  return d.kind === 'contract-call' && d.right?.to && !isLost(d.right) ? holdersOf(d.right) : null;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * Such a call in one line. A send of a token the wallet knows says how much (audit A2-L47, D112 ③); any other contract's
 * name and decimals are its own say. All of a token or of a collection, what lies where a right is given, and what an
 * order sells, with how much that is (D8). Null for a call the app does not read. `who`: those who get it, in place of the
 * one this call names; `what`: how the contract of a token that is not read is written.
 */
function innerLine(d: Decoded, { native, facts, write, self }: InnerView, who?: string, what: Write = write): string | null {
  const known = isOfToken(d) ? facts.name(facts.on, d.token) : null;
  switch (d.kind) {
    case 'send-native':
      return tl('{amount} {symbol} を {to} に送る', { amount: formatAmount(d.value, 18, 6), symbol: native, to: write(d.to) });
    case 'send-token':
      if (known) return tl('{amount} {symbol} を {to} に送る', { amount: formatAmount(d.amount, known.decimals, 6), symbol: known.symbol, to: write(d.to) });
      return tl('トークン（{token}）を {to} に送る', { token: what(d.token), to: write(d.to) });
    case 'move': {
      if (isOfToken(d) && !known && isSelf(d.from, self)) return tl('トークン（{token}）を {to} に送る', { token: what(d.token), to: write(d.to) });
      const moved = known ? `${formatAmount(d.amount, known.decimals, 6)} ${known.symbol}` : isOfToken(d) ? tl('トークン（{token}）', { token: what(d.token) }) : moveWhat(d, String);
      return isSelf(d.from, self) ? tl('{what} を {to} に送る', { what: moved, to: write(d.to) }) : tl('{what} を、{from} から {to} へ動かす', { what: moved, from: write(d.from), to: write(d.to) });
    }
    case 'approve': {
      // How much, as a send's line says it (audit A4-C332).
      if (known) {
        const given = { symbol: known.symbol, spender: who ?? write(d.spender) };
        if (d.unlimited) return tl('{what}、{spender} が使えるようにする', { what: allInList(known, facts.stake.balance(facts.on, d.token)), spender: given.spender });
        if (takesBack(d)) return tl('{symbol} の許可を取り消す', { symbol: nameText(known) });
        const amount = formatAmount(d.amount, known.decimals, 6);
        return d.increase ? tl('{amount} {symbol} ぶん、{spender} が使える量を増やす', { ...given, amount }) : tl('{amount} {symbol} まで、{spender} が使えるようにする', { ...given, amount });
      }
      return d.unlimited
        ? tl('トークン（{token}）を {spender} が全部使えるようにする', { token: what(d.token), spender: who ?? write(d.spender) })
        : tl('トークン（{token}）を {spender} が使えるようにする', { token: what(d.token), spender: write(d.spender) });
    }
    case 'approve-all':
      return d.approved
        ? tl('NFT（{collection}）を全部（{count}）、{operator} が動かせるようにする', { collection: what(d.collection), count: countText(facts.stake.nfts(facts.on, d.collection)), operator: who ?? write(d.operator) })
        : tl('NFT（{collection}）のあずけを取り消す', { collection: what(d.collection) });
    case 'contract-call': {
      if (d.right) return rightInLine(d.right, readOfRight(d.right, d.to, facts), who ?? whoInLine(holdersOf(d.right), write));
      const sells = d.redFlag === 'order' ? sold(d, facts) : null;
      return sells ? tl('{what} を売る注文を出す', { what: sells }) : null;
    }
    default:
      return null;
  }
}

/** Everyone who gets something by such a call, in its line: one or two by their ends; of more, one and how many. */
const whoInLine = (all: readonly Address[], write: Write): string =>
  !all.length ? tl('読めない相手') : all.length > 2 ? tl('{address} など {n} 人', { address: write(all[0]), n: all.length }) : all.length > 1 ? tl('{a} と {b}', { a: write(all[0]), b: write(all[1]) }) : write(all[0]);

/**
 * What someone else may carry out in the owner's name, or a multicall does on another network: `call`, for the box's
 * sentence, and lines of their own. Of a multicall every call that is read, however many, the heaviest first (weigh.ts):
 * alike ones once, and in one line all who may take the same thing, since how much there is of it is said once (D3). Right
 * after the first of them, before the others (a site may put sixty with those): that it hands the contract over, and how
 * many cannot be read. That a token has no name the app can say, after the first line that has it. The coin that goes with
 * it. That how much is not known where it is not (D5). Null: not even the call can be read. `told`: at least one call was.
 */
function innerWords(d: Decoded | null, view: InnerView): { call?: string; lines: string[]; told: boolean } {
  if (!d) return { lines: [tl('いくら動くかは分かりません。')], told: false };
  const { native, facts, write } = view;
  const [all, value] = [callsOf(d), 'value' in d && d.kind !== 'send-native' ? d.value : 0n];
  const coin = { amount: formatAmount(value, 18, 6), symbol: native };
  const known = (token: Address) => !!facts.name(facts.on, token);
  const told = new Map<string, { call: Decoded; n: number; who: Address[]; nameless: boolean }>();
  for (const c of heaviestFirst(d, facts.strange)) {
    const who = takersOf(c);
    const line = innerLine(c, view, who ? '' : undefined);
    if (line === null) continue;
    const same = told.get(line) ?? { call: c, n: 0, who: [], nameless: false };
    const nameless = isOfToken(c) && !known(c.token) && !(c.kind === 'approve' && takesBack(c));
    told.set(line, { ...same, n: same.n + 1, who: [...same.who, ...(who ?? []).filter((a) => !same.who.some((x) => isSelf(x, a)))], nameless: same.nameless || nameless });
  }
  // The address of a token that is not read stands once.
  const written = new Set<string>();
  const what: Write = (a) => {
    if (written.has(a.toLowerCase())) return tl('上と同じ');
    written.add(a.toLowerCase());
    return write(a);
  };
  const lines = [...told.values()].map(({ call, n, who }) => {
    const line = innerLine(call, view, who.length ? whoInLine(who, write) : undefined, what)!;
    return n > 1 && who.length < 2 ? tl('{call}（{n} 件）', { call: line, n }) : line;
  });
  const hands = lines.length ? handedLines(d) : [];
  const unread = all.length - [...told.values()].reduce((sum, x) => sum + x.n, 0) - (hands.length ? all.filter(handsOver).length : 0);
  const [first = tl('中身は読めません'), ...rest] = lines;
  const nameless = [...told.values()].findIndex((x) => x.nameless);
  const noName = (after: number) => (after === nameless ? [tl('このトークンの名前と量は読めません。')] : []);
  if (d.kind === 'contract-call' && !lines.length) {
    return {
      call: value > 0n ? tl('コントラクト {to} を呼ぶ（{selector}）。{amount} {symbol} が出ていく', { ...coin, to: write(d.to), selector: d.selector }) : tl('コントラクト {to} を呼ぶ（{selector}）', { to: write(d.to), selector: d.selector }),
      lines: [...(d.handedTo === undefined ? [tl('だれが何を受け取るのかは読めません。')] : []), value > 0n ? tl('ほかに何がいくら出ていくかは分かりません。') : tl('いくら動くかは分かりません。')],
      told: false,
    };
  }
  return {
    told: lines.length > 0,
    call: value > 0n ? tl('{call}。{amount} {symbol} が出ていく', { ...coin, call: first }) : first,
    lines: [
      ...noName(0),
      ...hands,
      ...(unread && lines.length ? [sentences(tl('中身を読めない操作も {n} 件あります。', { n: unread }), tl('その操作で何がいくら出ていくかは分かりません。'))] : []),
      // (A multicall that holds nothing is told as one that is not read.)
      ...(lines.length ? [] : [value > 0n ? tl('ほかに何がいくら出ていくかは分かりません。') : tl('いくら動くかは分かりません。')]),
      ...rest.flatMap((line, i) => [line, ...noName(i + 1)]),
    ],
  };
}

/** 「5 ETH も出ていきます。」 for a call the network's own coin goes with; nothing for one without. */
const coinToo = (d: Decoded, native: string): string =>
  (d.kind === 'batch' || d.kind === 'contract-call' || d.kind === 'deploy') && d.value > 0n ? tl('{amount} {symbol} も出ていきます。', { amount: formatAmount(d.value, 18, 6), symbol: native }) : '';

/** What the sheet says of a call, or of a multicall's calls taken together, that is red for who receives; nothing for any other (D100, D101), nor of a fee alone, which has a place of its own (D22). `toOwn`: they are other accounts of this wallet. */
function payeeWarning(d: Extract<Decoded, { kind: 'contract-call' | 'batch' }>, native: string, self: Address | undefined, write: Write, toOwn = false): string {
  // Not read only because nobody answered: that is why, and what helps (audit A4-J179). One known to pay somebody else
  // besides is red for that, and not to be tried again (audit A4-J215); that there may be others is said (audit A4-J226).
  if (d.silent && d.redFlag !== 'payee') return tl('接続先が答えないので、この操作の中身を確かめられません。少し待ってから、サイトでもう一度操作してください。');
  if (d.redFlag === 'unreadable') {
    return d.kind === 'batch' || isMulticall(d.selector) ? tl('中身を読み解けない、まとめた操作です。よく知らないサイトなら、ことわってください。') : tl('中身を読み解けない操作です。よく知らないサイトなら、ことわってください。');
  }
  if (d.redFlag === 'router') return tl(ROUTER_WARNING);
  if (d.redFlag !== 'payee') return '';
  const n = receiversOf(d, self).filter((a) => !isNobody(a)).length;
  const far = farAway(d, self);
  return sentences(
    soldFor(d, self) ? tl('あなたの NFT が相手に渡ります。代わりに受け取る物を、よく確かめてください。') : onlyFee(d, self) ? '' : far ? tl(far === 'raw' ? PAYEE_FAR_RAW : PAYEE_FAR) : toOwn && n ? tl('受け取り先は、あなたの別のアカウントです。') : n > 1 ? tl('受け取り先があなたではない操作です。{n} 人が受け取ります。', { n }) : callCount(d) > 1 ? tl(PAYEE_AMONG) : tl(PAYEE_WARNING),
    d.noCoin ? tl('ただし、いっしょに出ていく {symbol} は、受け取り先ではなく {address} に届きます。', { symbol: native, address: write(d.to) }) : '',
    d.silent ? tl(MAYBE_MORE) : '',
  );
}

/**
 * What the box says first. `facts`: what was read of what the request puts at stake (D8); null for an extension's step,
 * which keeps the words it had. `write`: how it writes an address. `call`: what someone else may carry out, or a multicall
 * does on another network (innerWords). `notRead`: what trying the request showed, in place of the sentence for a call that
 * is not read; `mayBe`: a line below it says already what such a call may do; `coinTitled`: the title says what leaves, the
 * coin with it. `theirs`: what it moves of somebody else's, last, for it ends in what to do. `warned`: what follows it ends in 「よく知らないサイトなら、ことわってください。」 too. `toOwn`: all who receive are
 * other accounts of this wallet. Of a multicall, `lead`: the call that it is spoken of by (leadOf); `sends`: how many token
 * sends its title has (realSends).
 */
function warningFor(
  d: Decoded,
  ext: StepView | undefined,
  unread: TokenInfo['unread'] | null,
  native: string,
  self: Address | undefined,
  networkId: Network['id'],
  besides: string,
  facts: Facts | null,
  o: { lead: Decoded; sends: number; write: Write; theirs?: string; call?: string; notRead?: string; mayBe?: boolean; coinTitled?: boolean; warned?: boolean; toOwn?: boolean; awaited?: Address | null },
): string | null {
  const coin = coinToo(d, native);
  const notKnownSite = o.warned ? '' : tl('よく知らないサイトなら、ことわってください。');
  // That how much is not known, on a site's request (D8).
  const ofSite = (text: string) => (facts ? text : '');
  // Of a token that calls itself like one the wallet knows, its title has the name alone: no amount is told of it.
  const named = 'token' in d ? facts?.name(facts.on, d.token) : null;
  const ofPoser = named?.posing ? tl('いくらかは分かりません。') : '';
  // Of a signature that lets tokens be taken, in the owner's own words, which have the amount again (D27 of 2026-12-25).
  const mayTake = (amount: bigint) =>
    ofPoser ? sentences(tl('相手は、この署名を使ってあなたのトークンを引き出すことができるようになります。'), ofPoser) : tl('相手は、この署名を使ってあなたの {amount} を引き出すことができるようになります。', { amount: named ? muchOf(named, amount) : '… …' });
  const notReadYet = o.notRead ?? tl('中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。');
  if (d.kind === 'batch') {
    const { lead, sends, theirs = '' } = o;
    const ofLead = (warned?: boolean) => warningFor(lead, ext, unread, native, self, networkId, '', facts, { lead, sends, write: o.write, warned }) ?? '';
    // Counted all the way in, as くわしく見る lists them (audit A4-L52).
    const all = callCount(d);
    const more = (n: number) => (n > 0 ? tl('ほかに {n} 件の操作もいっしょに実行します。', { n }) : '');
    // A call in it that the app does not read is said as it is when it comes alone (audit A4-M1): put in a multicall,
    // it had lost that sentence.
    const notRead = isTried(d) ? notReadYet : '';
    // Red for who receives, all of its calls taken together (audit A4-C280): said first, or after what its red call says.
    // The coin in the title, or in the sentence on where it goes, is not said again.
    // Nor is it said that nobody answered where a call in it is red whatever they answer: it would tell the owner
    // to try that one again (audit A4-J215).
    const pays = d.silent && d.redFlag !== 'payee' && lead !== d ? '' : payeeWarning(d, native, self, o.write, o.toOwn);
    // (Red for the site's fee alone, it is told as one that pays somebody, but for that sentence: D22.)
    const isPaying = !!pays || onlyFee(d, self) !== null;
    // How many of its calls, but for the one that leads, are not read: a site can put one that empties a deposit, or lets
    // somebody take everything, beside an allowance the owner knows (D7, D8) or beside a payout of a cent, and trying it
    // shows only what moves now. Not a call that pays somebody, which is told: of those the reading says how many (`unread`).
    const others = facts ? unreadBeside(d, lead, facts) : [];
    const notReadIn = !isPaying ? others.length : d.redFlag === 'payee' && facts ? others.filter((c) => riskOf(c) === 'danger').length + (d.unread ?? 0) : 0;
    const which = (n: number, of: number) => (n < of ? tl('そのうち {n} 件は、中身を読めません。', { n }) : tl('その中身は読めません。'));
    const mayBe = o.mayBe ? '' : tl('預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。');
    // (Not where a sentence says of the lead, or of all of them, that it is not read.)
    const leadRead = !isUnread(lead) || (lead.kind === 'contract-call' && sold(lead, facts) !== null);
    const notReadToo = lead !== d && leadRead && notReadIn ? sentences(which(notReadIn, all - 1), mayBe) : '';
    // Beside a send, or several, what trying them showed takes the place of the only sentence on such a call, and a speck
    // that the site sends along is enough for that: how many there are is said before it.
    const besideSends = (of: number) => sentences(o.notRead && notReadIn ? which(notReadIn, of) : '', notRead);
    // How many they are is in the title already, unless that tells of the coin (audit A4-J40), and one alone is not
    // several. That くわしく見る has what they are is said only of those that are read: of any other it has four bytes.
    const counted = all > 1 && (d.value > 0n || o.coinTitled) ? tl('{n} 件の操作をまとめて実行します。', { n: all }) : '';
    const theyAre =
      facts && all === 1 ? '' : d.value > 0n || o.coinTitled ? tl('{n} 件の操作をまとめて実行します（「くわしく見る」に全部あります）。', { n: all }) : tl('それぞれの中身は「くわしく見る」にあります。');
    if (isPaying && lead === d) return sentences(pays, ...(notReadIn ? [counted, tl('中身を読めない操作も {n} 件あります。', { n: notReadIn }), mayBe] : [theyAre]), besides, theirs);
    if (isPaying) {
      const warned = d.redFlag !== 'payee' && !d.silent;
      return sentences(ofLead(warned), pays, more(all - 1), notReadToo, besides, coin, theirs);
    }
    if (lead === d) {
      if (sends > 1) return sentences(facts?.name(facts.on, d.to)?.posing ? tl('いくらかは分かりません。') : tl('それぞれの額は「くわしく見る」にあります。'), more(all - sends), besideSends(all - sends), besides, coin, theirs);
      // (The coin is in the title. An extension's step keeps what it had. Without what trying it showed, the sentence for
      // a call that is not read follows, which says it of all of them.)
      return sentences(...(o.notRead && notReadIn && all > 1 ? [counted, which(notReadIn, all)] : [theyAre]), notRead, besides, ext ? coin : '', theirs);
    }
    const red = !!unread || riskOf(lead) === 'danger';
    return sentences(ofLead(), more(all - 1), red ? notReadToo : besideSends(all - 1), besides, coin, theirs) || null;
  }
  if (d.kind === 'move') {
    return isSelf(d.from, self)
      ? sentences(tl('サイトが、あなたのトークンを直接送ろうとしています。ふつうの取引では、あまりしないことです。送り先と量をよく確かめてください。'), ofPoser)
      : sentences(tl('ほかのアドレスのトークンを、あなたに出された許可で動かします。心当たりがなければ、ことわってください。'), ofPoser);
  }
  const notAToken = sentences(tl('このコントラクトからは、トークンの名前や桁が読めないので、いくらかは分かりません。NFT そのものかもしれません。'), notKnownSite);
  // What is taken back the title says, and it touches no amount: only that something cannot be read is said of it.
  if (d.kind === 'permit' && d.revoke) {
    // (Of several one alone is read. While it is, nothing is said of it: audit A4-J290.)
    const nameless = batchKinds(d) > 1 ? !!d.batch?.some((x) => !facts?.name(facts.on, x.token) && !(o.awaited && isSelf(x.token, o.awaited))) : !!unread;
    if (!nameless) return null;
    return batchKinds(d) > 1
      ? sentences(tl('中に、名前や桁を読めないものがあります。'), notKnownSite)
      : tl('このコントラクトからは、トークンの名前や桁が読めません。NFT そのものかもしれません。よく知らないサイトなら、ことわってください。');
  }
  if (facts && !unread && takesBack(d)) return null;
  if (d.kind === 'approve' && d.via === 'permit2' && !(facts && d.unlimited && !unread) && !(ext && takesBack(d))) {
    return sentences(tl('Permit2 に前に出した許可を使って、このサイトがあなたのトークンを動かせるようになります。'), unread === 'unknown' ? notAToken : ofPoser);
  }
  if (d.kind === 'contract-call' && d.redFlag === 'permit2') return tl('Permit2（トークンの許可をあずかる仕組み）への、読み解けない操作です。実行しないでください。');
  // (The network asks a tiny fee for this one: not first.)
  if (d.kind === 'contract-call' && d.redFlag === 'stake') return sentences(tl('ステークした ETH を、別のバリデーターへ移します。移す先があなたのものでなければ、取り戻せません。'), ofSite(tl('いくらかは分かりません。')), coin);
  if (d.kind === 'contract-call' && d.there) return sentences(addsToCoin(d.there) ? '' : coin, thereText(d.there, self, facts, o.call), tl('そこでは、もう確認は出ません。心当たりがなければ、ことわってください。'));
  // These have a title of their own, which says what the call is (an extension's step has another title: there the box says
  // it), but nothing of coin sent along. A site picks the function, so it could take the one line with the amount off the
  // sheet (audit A4-M2): it is said here, first. How much else is at stake the app cannot tell of the first four, and says
  // so (D8). No word of a shop in the first two: the register is not in the first release (the owner's decision D16 of
  // 2026-12-24), and any contract can have a function by that name.
  if (d.kind === 'contract-call' && d.redFlag === 'payout') {
    return sentences(coin, ext ? tl('お金の届け先を変える操作です。これから入るお金が、ほかのアドレスに行くようになります。') : tl('これから入るお金が、ほかのアドレスに行くようになります。'), ofSite(tl('その額は分かりません。')), tl('サイトに頼まれてすることはありません。ことわってください。'));
  }
  const inIt = ofSite(tl('そこにいくら入っているかは分かりません。'));
  if (addsAdmin(d)) {
    const admin = ext ? tl('コントラクトの管理者を増やす操作です。新しい管理者は、持ち主と同じことができます。サイトに頼まれてすることはありません。ことわってください。') : tl('新しい管理者は、持ち主と同じことができます。サイトに頼まれてすることはありません。ことわってください。');
    return sentences(coin, admin, inIt);
  }
  if (d.kind === 'contract-call' && d.redFlag === 'owner') {
    const owner = ext ? tl('コントラクトの持ち主を変える操作です。中のお金も、新しい持ち主が動かせるようになります。サイトに頼まれてすることはありません。ことわってください。') : tl('中のお金も、新しい持ち主が動かせるようになります。サイトに頼まれてすることはありません。ことわってください。');
    return sentences(coin, owner, inIt);
  }
  if (d.kind === 'contract-call' && d.redFlag === 'own-shop') return sentences(coin, tl('あなたのお店のコントラクトへの操作です。お店の設定は、お店の画面から変えます。サイトに頼まれてすることはありません。ことわってください。'), ofSite(tl('いくら動くかは分かりません。')));
  if (d.kind === 'contract-call' && d.redFlag === 'self') return sentences(coin, tl(SELF_WARNING));
  // A lasting right over what the owner has somewhere (D7), in the title but for an extension's step.
  if (d.kind === 'contract-call' && d.redFlag === 'right' && d.right) return sentences(coin, ...rightWords(d.right, readOfRight(d.right, d.to, facts), !ext).box);
  if (d.kind === 'contract-call' && d.redFlag === 'hash') return sentences(coin, tl('注文や取引を、番号だけで承認します。何がいくらで動くのかは、このアプリでは読めません。'), notKnownSite);
  if (d.kind === 'contract-call' && d.redFlag === 'order') {
    const asset = d.asset ?? 'nft';
    if (sold(d, facts)) return sentences(coin, tl('だれかが注文を受けると、その分が出ていきます。代わりに何がいくら入ってくるのかは、このアプリでは読めません。サイトの表示だけを信じないでください。'), noLimit(d.sells!.amount) || facts?.name(facts.on, d.sells!.token)?.posing ? tl('いくらになるかは分かりません。') : '');
    return sentences(coin, tl(ORDER_WARNING[asset]), asset === 'nft' ? tl('あなたの NFT かお金が出ていきます。') : '');
  }
  // (A multicall that cannot be read, in one at Uniswap: what follows says so of all of it, with the same advice. An
  // extension's step keeps what it had.)
  if (facts && d.kind === 'contract-call' && d.redFlag === 'unreadable' && o.warned) return null;
  // A payout to someone else, from Uniswap or a vault (audit A2-M7, A2-M8; D100, D101): its recipient is shown whole.
  if (d.kind === 'contract-call' && (d.redFlag === 'payee' || d.redFlag === 'router' || d.redFlag === 'unreadable')) return payeeWarning(d, native, self, o.write, o.toOwn);
  if (unread === 'nft' && d.kind === 'approve') return sentences(tl('この NFT を、このサイトがあなたの許可なく動かせるようになります。'), notKnownSite);
  if (unread === 'nft' && d.kind === 'send-token') return tl('NFT を送ります。送り先と番号をよく確かめてください。');
  if (d.kind === 'permit' && batchKinds(d) > 1) {
    // Before a token that cannot be read, which a site can put first (audit A4-L55): that there is one, a line below says
    // (muchLines).
    return sentences(tl('相手は、この署名を使ってそれぞれを引き出すことができるようになります（「くわしく見る」に全部あります）。'), notKnownSite);
  }
  if (unread && (d.kind === 'approve' || d.kind === 'send-token' || d.kind === 'permit' || d.kind === 'signed-transfer')) return notAToken;
  if (ext) {
    if (ext.contract.standing === 'unknown') return tl('このコントラクトは、ソースが公開されていません。中身を確かめられないので、実行しないことをおすすめします。');
    if (d.kind === 'approve') return d.amount === 0n ? tl('前に出した許可を取り消します。') : tl('許可した量までは、この相手があなたの許可なく動かせます。');
    // Something the extension decides (written in, or a contract's answer), not the owner, may say who receives or
    // who is given power, whatever the function is called: said every time.
    if (ext.fixed.some((f) => f.as === 'value')) return tl('あなたが入れていないアドレスや値（「書きこまれた値」「読み取ったアドレス」などの札の付いたもの）が、この手順で使われます。受け取る相手や、任せる相手になることがあります。心当たりがなければ、やめてください。');
    // The function and its values are named above: nothing here is unread.
    if (d.kind === 'contract-call' || d.kind === 'send-token') return null;
  }
  // All of a token: what the owner has of it now is in the title, and what comes in later goes too (D8).
  if (facts && (d.kind === 'approve' || (d.kind === 'permit' && !d.revoke)) && d.unlimited) {
    const by = d.kind === 'permit' ? (d.once ? 'once' : 'signature') : d.via;
    return sentences(...allowanceBox({ token: facts.name(facts.on, d.token), held: facts.stake.balance(facts.on, d.token), by, ends: d.expiration !== undefined && !farAhead(d.expiration) }));
  }
  if (facts && d.kind === 'approve-all' && d.approved) return sentences(...collectionBox(facts.stake.nfts(facts.on, d.collection)));
  switch (d.kind) {
    case 'approve':
      return d.unlimited ? tl('このサイトが、あなたの許可なくいつでも全部を動かせるようになります。') : sentences(tl('許可した量までは、このサイトがあなたの許可なく動かせます。'), ofPoser);
    case 'approve-all':
      return d.approved ? tl('このコレクションの NFT を、このサイトがいつでも全部動かせるようになります。') : null;
    case 'permit':
      return sentences(mayTake(d.amount), notKnownSite);
    case 'order':
      // One in words says itself what is sold and for how much, right above (audit A4-J138).
      if (d.price !== undefined) return tl('署名すると、上の文のとおりに NFT を売る注文が出されます。price は wei で書いた値段で、{amount} ETH です。', { amount: formatAmount(d.price, 18, 18) });
      return sentences(tl(ORDER_WARNING[d.asset]), d.asset === 'nft' ? tl('あなたの NFT かお金が出ていきます。') : '');
    case 'raw-message':
      return tl('何に使われるか、いくら動くかは分かりません。お金を抜き取られることがあります。');
    case 'message':
      // No "money does not move" (audit M7, D71): a signature of words can still be a key or a sign-in elsewhere.
      if (d.signIn?.uri !== undefined) return tl('文の中の行き先（URI）が、いま見ているサイトとちがいます。偽のサイトかもしれません。');
      if (d.signIn) return d.signIn.matches ? tl('このサイトへのログインです。') : tl('いま見ているサイトと、ログイン先がちがいます。偽のサイトかもしれません。');
      if (d.keyLike) return tl('サイトのための鍵やアカウントを作る署名です。信頼できるサイトだけにしてください。');
      return tl('この文に署名します。心当たりがなければやめてください。');
    case 'signed-transfer':
      return mayTake(d.amount);
    case 'send-token':
      return ofPoser || null;
    case 'meta-tx':
      return o.call !== undefined ? tl('署名すると、ほかの人があなたの名前で、次の操作を実行できます：{call}', { call: o.call }) : tl('署名すると、ほかの人があなたの名前で操作を実行できます。中身は読めません。');
    case 'typed-data':
      return tl('お金を動かす署名かもしれません。何に使われるか、いくら動くかは分かりません。よく知らないサイトなら、ことわってください。');
    case 'contract-call':
      return d.tokenShaped
        ? tl('トークンの送金か使う許可の形をした呼び出しに、ネットワークの通貨まで付けて送ろうとしています。ふつうはしないことです。実行しないでください。')
        : notReadYet;
    case 'deploy':
      return coin || null;
    default:
      return null;
  }
}

/** The full address and signature behind an extension's step, and the values it read or worked out. */
function extensionLines(v: StepView): [string, string][] {
  return [
    [tl('コントラクト'), v.contract.address],
    [tl('関数の形'), v.signature],
    ...v.values.map((x): [string, string] => [x.label, x.text]),
    // Every address among the values, in full.
    ...v.args.flatMap((a): [string, string][] => (a.full ? [[tl('{name}（アドレスの全文）', { name: a.name }), a.full]] : [])),
    // Numbers shown as an amount of something, as the numbers themselves.
    ...v.raw.map((x): [string, string] => [tl('{name}（送る数そのまま）', { name: x.name }), x.text]),
  ];
}

const ORIGIN: Record<Origin, string> = {
  typed: msg('あなたの入力'),
  'worked-out': msg('読み取り・計算'),
  self: msg('あなた'),
  fixed: msg('書きこまれた値'),
  'read-address': msg('読み取ったアドレス'),
  'chosen-number': msg('アドレスの入った数'),
  mixed: msg('あなたが入れていない値をふくむ'),
};

const STANDING: Record<Standing, { text: string; tone: 'ok' | 'sub' | 'danger' }> = {
  exact: { text: msg('ソース公開済み'), tone: 'ok' },
  // A partial match: the code is the published one, but names in it (of values, of functions) may be the publisher's own.
  partial: { text: msg('ソース公開済み（細部は未確認）'), tone: 'sub' },
  fixture: { text: msg('開発用の見本'), tone: 'sub' },
  token: { text: msg('あなたのトークン'), tone: 'sub' },
  unknown: { text: msg('ソース未公開'), tone: 'danger' },
};

/** The sheet outside the browser: white, with the gem's colours flowing round it. */
const PLAIN = { outline: gemFlow } as const;

/** Who is called, which function, and with what: read from the recipe's ABI and the built transaction. */
function ExtensionCall({ view }: { view: StepView }) {
  const t = useTheme();
  const standing = STANDING[view.contract.standing];
  const tone = standing.tone === 'ok' ? t.colors.ok : standing.tone === 'danger' ? t.colors.danger : t.colors.sub;
  const soft = standing.tone === 'ok' ? t.colors.okSoft : standing.tone === 'danger' ? t.colors.dangerSoft : t.colors.surface;
  return (
    <View style={[styles.details, { backgroundColor: t.colors.bg }]}>
      <View style={styles.callHead}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.dk, { color: t.colors.sub }]}>{tl('相手のコントラクト')}</Text>
          <Text style={[styles.callName, { color: t.colors.ink }]} numberOfLines={1}>
            {view.contract.name ?? short(view.contract.address)}
          </Text>
          {/* A name is whatever the contract's authors called it: the address is what tells two contracts apart. */}
          {view.contract.name ? (
            <Text style={[t.type.num, styles.callAddress, { color: t.colors.sub }]}>
              {short(view.contract.address)}
            </Text>
          ) : null}
        </View>
        <View style={[styles.tag, { backgroundColor: soft }]}>
          <Text style={[styles.tagText, { color: tone }]}>{tl(standing.text)}</Text>
        </View>
      </View>
      <View style={{ gap: 2 }}>
        <Text style={[styles.dk, { color: t.colors.sub }]}>{tl('関数')}</Text>
        <Text style={[t.type.num, styles.callFn, { color: t.colors.ink }]}>{view.functionName}</Text>
      </View>
      {view.args.map((a, i) => {
        const fixed = a.origin === 'fixed' || a.origin === 'read-address' || a.origin === 'chosen-number' || a.origin === 'mixed';
        return (
          <View key={i} style={{ gap: 2 }}>
            <View style={styles.argRow}>
              <View style={styles.argName}>
                <Text style={[styles.dk, { color: t.colors.sub }]} numberOfLines={1}>
                  {a.name}
                </Text>
                {/* Who supplied the value: what the extension itself wrote in is told apart from what the owner entered. */}
                <Text style={[styles.origin, { color: fixed ? t.colors.accent : t.colors.sub }]} numberOfLines={1}>
                  {tl(ORIGIN[a.origin])}
                </Text>
              </View>
              <Text style={[styles.argText, { color: t.colors.ink }]} selectable>
                {a.text}
              </Text>
            </View>
            {a.addresses.map((address) => (
              <Text key={address} style={[t.type.num, styles.fixedAddress, { color: t.colors.ink }]} selectable>
                {address}
              </Text>
            ))}
          </View>
        );
      })}
      {view.value ? (
        <View style={styles.argRow}>
          <Text style={[styles.dk, styles.argName, { color: t.colors.sub }]}>{tl('送る額')}</Text>
          <Text style={[styles.argText, { color: t.colors.ink }]}>{view.value}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The network a signature names: by its name when it is this one (another is refused before the sheet, audit H1). */
function chainText(chainId: number | undefined, network: Network): string {
  // A signature that names no network can be used on any (audit A2-L47, D112 ②).
  if (chainId === undefined) return tl('どのネットワークでも使える署名です');
  return chainId === network.chain.id ? network.name : `chainId ${chainId}`;
}

/** More than a year ahead (seconds since 1970): as good as no end. */
const farAhead = (before: bigint, now = Date.now()): boolean => Number(before) * 1000 - now > 365 * 86_400_000;

/** Until when a signature can be used (seconds since 1970). Far ahead is said so: such a signature stays usable. */
function untilText(before: bigint, now = Date.now()): string {
  const ms = before * 1000n;
  if (ms > 253_402_300_799_000n) return tl('とても先（期限なし）');
  const d = new Date(Number(ms));
  const text = formatDateTime(d);
  return farAhead(before, now) ? tl('とても先（{date}）', { date: text }) : text;
}

/** Until when a signature that gives a permission can be used, and when the allowance ends: two things, two rows (audit A4-I27). */
const signatureEnd = (deadline: bigint | undefined): [string, string] => [tl('署名を使える期限'), deadline === undefined ? tl('期限なし') : untilText(deadline)];
/** Permit2 ends one given with 0 in the block it is given in. */
const allowanceEnd = (ends: bigint | undefined): string => (ends === undefined ? tl('なし（取り消すまで続きます）') : ends === 0n ? tl('すぐに終わります') : untilText(ends));

/** A token that the sheet has read, and at which address: amounts of it are said in its units, no other's (audit A4-J234). */
type ReadToken = Pick<TokenInfo, 'symbol' | 'decimals'> & { address: Address | null };
const readOf = (reads: readonly ReadToken[], a: Address): ReadToken | null => reads.find((x) => isSelf(a, x.address ?? undefined)) ?? null;
/** The wallet's own tokens of a network among them: a bundle may name more than the sheet reads (audit A4-J246). */
const listedOn = (network: Network['id']): ReadToken[] => allTokens(network).flatMap((x) => (x.address ? [{ symbol: x.symbol, decimals: x.decimals, address: x.address }] : []));

/**
 * One call of a batch, in one line: its function's name and, for an allowance, who gets how much. A send's amount, and an
 * allowance's, in the units of its token, to the last digit, when that is read (audit A4-L62, A4-J228). `holders`: also
 * who gets a lasting right (D7), where the sheet has them by their ends only (innerLine).
 */
function callLine(d: Decoded, reads: readonly ReadToken[], holders: boolean): string {
  const said = (amount: bigint, of: Address) => {
    const token = readOf(reads, of);
    return token ? `${formatAmount(amount, token.decimals, token.decimals)} ${token.symbol}` : amount.toString();
  };
  // Addresses are whole: nowhere else on the sheet has them (audit A4-I26).
  if (d.kind === 'approve') {
    // Permit2's form names a token of its own, not the contract that is called: which one (audit A4-J246).
    const token = d.via === 'permit2' ? readOf(reads, d.token) : null;
    // (Each by its own number: several may be all of it only together, which the title and the box say, audit A4-J274.)
    const much = !noLimit(d.amount) ? said(d.amount, d.token) : token ? tl('{symbol} を全部', { symbol: token.symbol }) : tl('無制限');
    return `${functionName(d)} ${d.spender} ${d.via === 'permit2' && !token ? `${d.token} ` : ''}${much}`;
  }
  // What it moves too: the token's amount when it is read, else its number (audit A4-C281).
  if (d.kind === 'move') {
    const what = d.shape === 'transferFrom' ? said(d.amount, d.token) : d.shape === 'nft' ? moveWhat(d, String) : d.items.map((x) => tl('NFT（{id} 番を {amount} 個）', { id: x.id, amount: x.amount })).join(', ');
    return `${functionName(d)} ${d.from} → ${d.to} ${what}`;
  }
  if (d.kind === 'approve-all') return `${functionName(d)} ${d.operator} ${d.approved ? tl('全部') : tl('許可の取り消し')}`;
  if (d.kind === 'send-token') return `${functionName(d)} ${d.to} ${said(d.amount, d.token)}`;
  if (d.kind === 'contract-call' && (d.redFlag === 'permit2' || d.redFlag === 'unreadable')) return tl('{fn}（読めません）', { fn: functionName(d) });
  if (holders && d.kind === 'contract-call' && d.right) return [functionName(d), ...rightParties(d.right).map((x) => partyText(x) ?? x.to!)].join(' ');
  return functionName(d);
}

/** A batch's calls, a line each; those of a batch inside it follow its own line, as 「操作 2-1」 (audit A4-I26). */
const callLines = (calls: Decoded[], reads: readonly ReadToken[], holders: boolean, at = ''): [string, string][] =>
  calls.flatMap((c, i): [string, string][] => [[tl('操作 {index}', { index: `${at}${i + 1}` }), callLine(c, reads, holders)], ...(c.kind === 'batch' ? callLines(c.calls, reads, holders, `${at}${i + 1}-`) : [])]);

/** The details' 関数 line: the function's name where the app can tell it, with its first four bytes. */
function fnLine(d: Decoded, selector: string): [string, string] {
  const name = functionName(d);
  return [tl('関数'), name === selector ? selector : tl('{name}（{selector}）', { name, selector })];
}

/**
 * The 関数 line of a send, a move or an allowance made by another standard form (DAI's push and move, transferAndCall,
 * approveAndCall, ERC-777's calls; audit A2-M8), which carries its first four bytes: the line it had before it was read.
 * Such a call may do more than its plain form (call the recipient with data of its own). None for the plain forms.
 */
const formLine = (d: Decoded & { selector?: string }): [string, string][] => (d.selector ? [fnLine(d, d.selector)] : []);

/**
 * The network's own coin that goes with a call, to the last digit (audit A4-M2); no row for none, nor (`said`) where the
 * title or the box has those very digits: the same amount is not twice on one screen (the owner's decision D3 of 2026-12-24).
 */
const coinLine = (value: bigint, network: Network, said: boolean): [string, string][] => {
  const all = formatAmount(value, 18, 18);
  return value > 0n && !(said && all === formatAmount(value, 18, 6)) ? [[tl('送る額'), `${all} ${network.chain.nativeCurrency.symbol}`]] : [];
};

/**
 * The numbers of the NFTs a move takes, or its amount as it is written, where the title does not say them: every one of
 * them (the decoder reads up to 100), as nowhere else are they told (audit A4-I20). `titled`: the title speaks of it.
 */
function moveLines(d: Extract<Decoded, { kind: 'move' }>, titled: boolean): [string, string][] {
  if (titled) return [];
  if (d.shape === 'transferFrom') return [[tl('番号・量'), d.amount.toString()]];
  return d.items.map((x, i) => [d.items.length > 1 ? tl('番号・量 {index}', { index: i + 1 }) : tl('番号・量'), tl('{id}・{amount}', { id: x.id, amount: x.amount })]);
}

/**
 * The tokens that a call names itself, by their addresses: what an order sells (D5), and what may be taken by a right
 * (D4), with the number as it is written where the sheet cannot say it in the token's units. So too for a right's limit.
 */
function namedLines(d: Extract<Decoded, { kind: 'contract-call' }>, facts: Facts): [string, string][] {
  const all = [...(d.sells ? [d.sells] : []), ...(d.right ? takesOf(d.right) : [])];
  const inUnits = typeof d.right?.upTo === 'bigint' && !(d.right.read === 'aave-debt' && facts.stake.lent(facts.on, d.to));
  // (Of one that poses as another the sheet says no amount.)
  const said = (token: Address) => {
    const name = facts.name(facts.on, token);
    return !!name && !name.posing;
  };
  return [
    ...all.map(({ token, amount }, i): [string, string] => [
      all.length > 1 ? tl('トークン {index}', { index: i + 1 }) : tl('トークン'),
      said(token) ? token : tl('{token}\n量：{amount}', { token, amount: amount === null || noLimit(amount) ? tl('無制限') : amount.toString() }),
    ]),
    ...(inUnits ? [[tl('量'), d.right!.upTo!.toString()] as [string, string]] : []),
  ];
}

/**
 * The details' rows. `reads`: the tokens that were read; the sheet then says amounts of them in their units. `unread`:
 * the title's token is none ('nft': the title says its number); undefined where the title speaks of something else. How
 * much is in the title, the warning or here: somewhere, and not twice (audit A4-J217, A4-J240, A4-J243). `facts`: null for
 * an extension's step, whose rows are as they were. `inner`: of a call that someone else carries out.
 */
function detailLines(d: Decoded, network: Network, reads: readonly ReadToken[], unread: TokenInfo['unread'] | null | undefined, self: Address | undefined, facts: Facts | null, inner = false): [string, string][] {
  const told = 'token' in d && (!!readOf(reads, d.token) || unread === 'nft');
  switch (d.kind) {
    case 'move':
      return [
        [tl('送り主'), d.from],
        [tl('送り先'), d.to],
        [tl('トークン'), d.token],
        ...moveLines(d, unread !== undefined && (d.shape === 'transferFrom' ? told : d.shape === 'nft' || eachNumber(d.items).length === 1)),
        ...formLine(d),
      ];
    case 'batch':
      return [[tl('相手'), d.to], ...coinLine(d.value, network, !!facts), ...nftLines(d), ...callLines(d.calls, [...reads, ...listedOn(network.id)], inner)];
    case 'send-native':
      return [[tl('相手'), d.to]];
    case 'send-token':
      return [[tl('相手'), d.to], [tl('トークン'), d.token], ...(told ? [] : [[tl('番号・量'), d.amount.toString()] as [string, string]]), ...formLine(d)];
    case 'approve': {
      const back = !!facts && takesBack(d) && (unread === null || !!readOf(reads, d.token));
      return [
        [back ? tl('相手') : tl('使えるようになる相手'), d.spender],
        [tl('トークン'), d.token],
        // Only where the title cannot say it (audit A4-J217): 「120.5 USDC まで」, and here 「120500000」, read as another
        // amount. That it is everything an NFT's number does not say (a contract may be both an NFT's and a token's); the
        // warning on a meta-transaction's says it of any token (audit A4-J248).
        ...(back || readOf(reads, d.token) || (d.unlimited ? unread === undefined : unread === 'nft') ? [] : [[tl('量'), noLimit(d.amount) ? tl('無制限') : d.amount.toString()] as [string, string]]),
        ...(d.via === 'permit2' ? [[tl('しくみ'), 'Permit2'] as [string, string]] : []),
        ...(d.via === 'permit2' && !back ? [[tl('許可が終わる日'), allowanceEnd(d.expiration ?? 0n)] as [string, string]] : []),
        ...(d.contract ? [[tl('コントラクト'), d.contract] as [string, string]] : []),
        ...formLine(d),
      ];
    }
    case 'approve-all':
      // Nothing is sent to them: they may move every NFT of the collection, as an allowance's row says it (audit A4-I45).
      return [[d.approved ? tl('使えるようになる相手') : tl('相手'), d.operator], [tl('コレクション'), d.collection], ...formLine(d)];
    case 'permit': {
      // How much, only where neither the title nor the warning says it, as of an allowance (the owner's decision D24 of
      // 2026-12-25; from D96 on it stood here of every signature, as the bare number): of a token that is not read, of
      // one with several rows, whose sum or largest is what they say, and of a row of 0 among others.
      const known = [...reads, ...listedOn(network.id)];
      const rowOf = (x: PermitEntry): string => {
        const token = readOf(known, x.token);
        if (token && (d.revoke || (x.amount > 0n && d.batch?.filter((y) => y.token === x.token).length === 1))) return x.token;
        const amount = noLimit(x.amount) ? tl('無制限') : token ? `${formatAmount(x.amount, token.decimals, token.decimals)} ${token.symbol}` : x.amount.toString();
        return tl('{token}\n量：{amount}', { token: x.token, amount });
      };
      return [
        [d.revoke ? tl('相手') : mayUse(d), d.spender],
        ...(d.batch ?? []).map((x, i): [string, string] => [tl('トークン {index}', { index: i + 1 }), rowOf(x)]),
        ...(d.batch ? [] : [[tl('トークン'), d.token] as [string, string]]),
        ...(d.batch || readOf(reads, d.token) ? [] : [[tl('量'), d.unlimited ? tl('無制限') : d.amount.toString()] as [string, string]]),
        signatureEnd(d.deadline),
        // A take-back gives nothing that could end, and a Permit2 transfer is used once.
        ...(d.revoke || d.once ? [] : [[d.batch ? tl('許可が終わる日（いちばん遅いもの）') : tl('許可が終わる日'), allowanceEnd(d.expiration)] as [string, string]]),
        [tl('しくみ'), d.permit2 ? 'Permit2' : d.dai ? tl('Permit（DAI の形）') : 'Permit (EIP-2612)'],
        // Permit2's form, for another contract than Permit2 (audit A4-I21); not when that is who gets it, shown above.
        ...(d.contract !== undefined && d.contract !== d.spender ? [[tl('コントラクト'), d.contract ?? '-'] as [string, string]] : []),
        // Where it can be used (audit A2-L47, D112 ②).
        [tl('ネットワーク'), chainText(d.chainId, network)],
      ];
    }
    case 'contract-call':
      // (The contract that moves a stake has no functions: its first four bytes are a validator's key.) Of a right, 「相手」
      // is who gets it, whole on the sheet (D7), but for one in a call that someone else carries out; an extension's
      // step has the contract in rows of its own.
      return [
        ...(inner && d.right ? rightParties(d.right).map((x): [string, string] => [x.labels[0], partyText(x) ?? x.to!]) : []),
        ...(d.right && !facts ? [] : [[d.right ? tl('コントラクト') : tl('相手'), d.to] as [string, string]]),
        // (Of coin that adds to what is over there, the box says how much arrives in all, and not this.)
        ...coinLine(d.value, network, !!facts && !(d.there && addsToCoin(d.there))),
        ...(d.validator ? [] : [fnLine(d, d.selector)]),
        ...nftLines(d),
        ...(facts ? namedLines(d, facts) : []),
        ...(d.there ? thereLines(d, d.there, self, facts) : []),
      ];
    case 'signed-transfer':
      return [
        [mayUse(d), d.to],
        [tl('トークン'), d.token],
        // (Its title never says a number: 「読めないトークン」.)
        ...(readOf(reads, d.token) ? [] : [[tl('量'), d.amount.toString()] as [string, string]]),
        // Only when it cannot be used yet.
        ...(Number(d.validAfter) * 1000 > Date.now() ? [[tl('使えるようになる日時'), untilText(d.validAfter)] as [string, string]] : []),
        [tl('期限'), untilText(d.validBefore)],
        [tl('しくみ'), tl('{name}（EIP-3009）', { name: d.receive ? 'ReceiveWithAuthorization' : 'TransferWithAuthorization' })],
        [tl('ネットワーク'), chainText(d.chainId, network)],
      ];
    case 'typed-data':
      return [[tl('種類'), oneLine(d.primaryType)], [tl('サイトが名乗っている名前'), oneLine(d.domainName)], [tl('コントラクト'), d.contract ?? '-'], [tl('ネットワーク'), chainText(d.chainId, network)]];
    case 'meta-tx': {
      // (The warning says how much an allowance of a token the wallet knows is: innerLine.)
      const token = d.inner && isOfToken(d.inner) ? facts?.name(facts.on, d.inner.token) : null;
      const all = d.inner ? detailLines(d.inner, network, token ? [{ ...token, address: (d.inner as { token: Address }).token }] : [], undefined, undefined, facts, true) : [];
      // The contract that is called is one address: as 「トークン」 or 「コレクション」 where it is one, not as both.
      const isTarget = ([, v]: [string, string]) => ADDRESS.test(v) && isSelf(v as Address, d.target ?? undefined);
      const plain = !d.inner || d.inner.kind === 'contract-call' || d.inner.kind === 'batch' || d.inner.kind === 'send-native';
      const inner = plain ? all.filter((x) => !isTarget(x)) : all;
      return [
        [tl('しくみ'), d.primaryType === 'ForwardRequest' ? tl('ForwardRequest（ERC-2771）') : d.primaryType],
        ...(inner.some(isTarget) ? [] : [[tl('実行される相手'), d.target ?? tl('読めません')] as [string, string]]),
        ...inner,
        // Of a form that is not the standard's nothing is read, its end neither.
        ...(d.target ? [signatureEnd(d.deadline)] : []),
        [tl('ネットワーク'), chainText(d.chainId, network)],
      ];
    }
    case 'order':
      // An order that is words names no market, and stands above as it is (audit A4-J102).
      return d.text === undefined ? [[tl('マーケット（サイトが名乗っている名前）'), oneLine(d.marketplace)]] : [];
    case 'message':
      // The URI in place of the first line's site, when that is only the page's own (audit A4-I22).
      if (d.signIn?.uri !== undefined) return [['URI', oneLine(d.signIn.uri, 2000)]];
      return d.signIn ? [[tl('ログイン先'), oneLine(d.signIn.domain)]] : [];
    default:
      return [];
  }
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  pair: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  between: { height: 72, justifyContent: 'center' },
  side: { flex: 1, alignItems: 'center', gap: 10 },
  siteIcon: { width: 72, height: 72, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  sideText: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
  alone: { alignSelf: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lineText: { fontSize: 16, fontWeight: '800' },
  head: { alignItems: 'center' },
  badge: { width: 76, height: 76, borderRadius: 38, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 15, fontWeight: '700' },
  warn: { borderRadius: 18, padding: 14 },
  warnText: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  details: { borderRadius: 18, padding: 14, gap: 10 },
  dk: { fontSize: 13, fontWeight: '800' },
  callHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  callName: { fontSize: 17, fontWeight: '800' },
  callAddress: { fontSize: 13 },
  callFn: { fontSize: 18 },
  tag: { height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: 'center' },
  tagText: { fontSize: 12, fontWeight: '800' },
  argRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  argName: { width: 96, lineHeight: 22 },
  origin: { fontSize: 11, fontWeight: '800' },
  fixedAddress: { fontSize: 12, lineHeight: 18, textAlign: 'right' },
  argText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22, textAlign: 'right' },
  dv: { fontSize: 13, fontWeight: '700' },
  more: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
  strict: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
  to: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  // (No `flex: 1` in it: with nothing as its width, the name would never go to a line of its own.)
  signer: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12 },
  signerName: { flexGrow: 1, flexShrink: 1, fontSize: 17, fontWeight: '800' },
  signerAddress: { fontSize: 15, fontWeight: '700' },
  toLabel: { fontSize: 13, fontWeight: '800' },
  toWhole: { fontSize: 16, fontWeight: '800', lineHeight: 23 },
  // (No line height: it would stay as it is where the letters are made smaller.)
  inOneLine: { fontSize: 16, fontWeight: '700' },
  who: { gap: 2 },
  next: { marginTop: 6 },
  // Its label is long in some languages: over the address, not beside it.
  allowed: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  allowedValue: { fontSize: 17, fontWeight: '800' },
  // As the fee's row under it (FeeRow, 'sheet').
  networkRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 6, minHeight: 32, gap: 12 },
  /** What does not fit beside its label stands below it. */
  wraps: { flexWrap: 'wrap', rowGap: 0 },
  networkLabel: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  networkName: { flexShrink: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
  feeWhy: { flexShrink: 1, fontSize: 15, lineHeight: 22, textAlign: 'right' },
  moreText: { fontSize: 15, fontWeight: '700' },
});
