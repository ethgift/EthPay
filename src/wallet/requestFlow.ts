import type { Address, Hex } from 'viem';

import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { findNetwork, NETWORKS, txNetwork, type NetworkId } from '@/core/chain/networks';
import { addressHere, alikeGetters, alikeOf, knownAddresses, recipientsOf, strangenessOf, unknownRecipients, withSigner, worstRecipient, type KnownAddress, type KnownSources, type RecipientKind } from '@/core/contacts/lookalike';
import { allowedBySignature, batchKinds, noLimit, payoutsOf, rightsOf, riskOf, takesBack, UNLIMITED_FROM, type Decoded, type Payout, type Risk } from '@/core/decode/decode';
import { addsToCoin, allowedBeside, isUnread, leadOf, movesNothing, ownTokenOf, placeOf, realSends, soldBeside, tokenOf, toOthers } from '@/core/decode/lead';
import { FEE_ALL } from '@/core/decode/payee';
import type { Right } from '@/core/decode/rights';
import { allCalls, borrowsUpTo, gettersOf, handsOver, heaviestFirst, holdersOf, isForOneself, isLost, isNobody, isToStranger, takesOf, WEIGHT, weighs, weighsRight, type Strange } from '@/core/decode/weigh';
import type { Stamp } from '@/core/guard/stamp';
import { addSend, hasRecord, keptName, setStatus, type SendRecord } from '@/core/history/history';
import { alwaysAsked, movesMoney, needsAuth } from '@/core/provider/authPolicy';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { signWithNonce } from '@/core/tokens/transfer';
import { language, msg, t } from '@/i18n';

import { namesOn, type Named } from './atStake';
import { getClient, getHistoryStore } from './chainState';
import { waitAndSettle } from './outcome';
import { getSiteAuthStore } from './protectedStores';
import { apart, eachNumber, moveWhat, muchOf, nameText, nftsInWords, otherSite, tokenText, unreadWhat, type Leaves, type Unread } from './requestWords';
import { allowanceExcessNow, everySendAsks, sentAt, sizeNow } from './spending';
import { allTokens } from './tokenState';

/**
 * What happens to a request that did not come from the app's own send
 * screens, after the owner's swipe: whether Face ID or the PIN is asked
 * for, the signing and sending, and the record that makes sends and
 * allowances count toward 送金認証の設定. Shared by the browser (a site's
 * request) and by extensions (a recipe's step), so both are held to the
 * same rules.
 */

/** (Kept here for the callers that read it from the request flow.) */
export { sizeNow };

/**
 * Who a request pays, to the owner (audit M16): 'lookalike' when a recipient looks like an address the owner knows
 * (contacts, own accounts, those sent to from the app's own send screens: audit A2-L2, D126) without being it, or is one
 * of a pair already warned about since the app was opened, 'first' when one is none of these, else 'known'. Also
 * 'lookalike' where somebody who gets an allowance, a right or a contract, or whom a call pays, only looks like an
 * address the owner knows (alikeGetters), the account that signs among these (`self`). The sheet is yellow for 'first' and
 * red for 'lookalike', and draws by the stronger of this and `riskOf`, which is left as it is. A look-alike is always
 * confirmed with Face ID or the PIN, as in the app's own send: 「似ているアドレスへの送金」 in Settings (the owner's
 * decision D28 of 2026-12-26; confirmation).
 */
export function recipientRisk(decoded: Decoded, o: KnownSources): RecipientKind {
  const [d, known] = [paying(decoded), knownAddresses(o)];
  // (What a multicall sends to the account that signs, beside anything else, is on no sheet, and no reason for a colour.)
  const sent = decoded.kind === 'batch' ? { ...decoded, calls: [...toOthers(allCalls(decoded), strangenessOf(known, o.self))] } : d;
  return alikeGetters(d, known).length ? 'lookalike' : (worstRecipient(sent, known)?.kind ?? 'known');
}

/**
 * What a request pays with, to be weighed for its recipients: a meta-transaction's call, which someone else carries out
 * in the signer's name (audit A2-L22, the owner's decision D114 of 2026-12-13: its send gets the same recipient row and
 * look-alike comparison as a send); the request itself otherwise.
 */
export const paying = (d: Decoded): Decoded => (d.kind === 'meta-tx' && d.inner ? d.inner : d);

/** Whether a request is known to send something: coin, tokens or an NFT, in a multicall too, or coin with a call. */
const sendsSomething = (d: Decoded): boolean => recipientsOf(d).length > 0 || ('value' in d && d.value > 0n);

/** The sheet's colour for who a request pays. */
export const RECIPIENT_RISK: Record<RecipientKind, Risk> = { known: 'safe', first: 'caution', lookalike: 'danger' };

/** What the sheet read of a contract that the wallet does not know: what its token calls itself (atStake.ts, asItSays), or that it has NFTs, or that nothing could be read. */
export type ReadAs = { address: Address } & ({ name: Named; unread?: undefined } | { unread: Unread; name?: undefined });

/**
 * What the request sheet has said that the request alone does not tell: it is handed over with the swipe, so that the
 * question after that says the same (the owner's decision D8 of 2026-12-24). Each left out where there is none of it.
 */
export type SheetSaid = {
  /**
   * The request as the sheet spoke of it, where the servers told it more than the request's own data does: an allowance
   * at a market of Compound III as the right that it gives there (atStake.ts, withMarkets).
   */
  asRead?: Decoded;
  /** What it read of the tokens that the wallet does not know. */
  read?: readonly ReadAs[];
  /** What trying the request showed to go out: what its title has of that, and what stands below it. */
  leaves?: { title: string | null; rest: string | null };
};

/**
 * What the request sheet found of a site's request that its data does not tell, handed over with the swipe for whether Face
 * ID or the PIN is asked for (audit L8). `told`: it could say what is asked, every amount in it by a token that it read
 * (RequestSheet.tsx, canTell); without that the content counts as not known. `alike`: somebody who gets something only
 * looks like an address the owner knows (recipientRisk). Either is always confirmed. `red`: the sheet was red, which asks
 * nothing by itself (D27 of 2026-12-25), but where Face ID or the PIN is asked all the same it is one of those that the PIN
 * is kept from while an app that the app does not know can read the screen (`high` of authorizeContext.ts, D94).
 */
export type SheetSaw = { told: boolean; alike: boolean; red?: boolean };

type Confirmed = {
  /** What is really being approved (an allowance as the owner may have lowered it in the sheet). */
  decoded: Decoded | undefined;
  isTransaction: boolean;
  networkId: NetworkId;
  /** The prompt when nothing more specific applies. */
  plain: string;
  /** The account that signs a site's request: not counted among those who receive (audit A4-C280). An extension's step names none. */
  self?: Address;
  /** The addresses that the owner knows, with the account that signs (knownAddresses): one that looks like any of them is named whole, and one that is none of them first. */
  known?: readonly KnownAddress[];
  /** What the sheet has said: for the words of the prompt alone. */
  said?: SheetSaid;
};

/**
 * Whether Face ID or the PIN is asked for after the swipe, by the level the
 * owner chose in Settings (サイトの承認), and what the prompt says. A request
 * that lets somebody take without a limit, or that the app or its sheet (`saw`) could
 * not read (alwaysAsked), or that is for somebody who only looks like an address the owner knows, is always
 * confirmed. An extension's step has the colour of its own sheet in place of that (`step`): a red one is always confirmed.
 */
export function confirmation(p: Confirmed & { saw?: SheetSaw; step?: Risk }): { ask: boolean; question: string } {
  const { decoded: d, networkId } = p;
  // 送金認証の設定: is it more than goes with the swipe alone, and is its token one the wallet knows?
  const size = d && sizeNow(d, networkId);
  const ask = needsAuth(getSiteAuthStore().get(), {
    movesMoney: p.isTransaction || !d || movesMoney(d),
    always: p.step ? p.step === 'danger' : !p.saw?.told || p.saw.alike || alwaysAsked(d) !== null,
    large: size?.large,
    unregistered: size?.unregistered,
    // An allowance unlimited or past its token's amount: whoever is allowed (audit M8), but not under 「たしかめない」 (D26).
    bigAllowance: !!d && allowanceExcessNow(d, networkId) !== null,
    unsureSend: !!d && sendsSomething(paying(d)) && everySendAsks(),
  });
  return { ask, question: confirmQuestion(p) };
}

/** "0xBAd0…0Bad": the ends of an address, as the prompt names a recipient. */
const ends = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
type Name = (address: string) => string;
/**
 * How the prompt names who gets something: by those ends, and whole where the address only looks like one that the owner
 * knows (alikeOf). A site can find one that begins and ends as any other does, and by its ends an allowance to it would
 * read as one to the account that signs, which the prompt names so too (signerPrompt), or to a friend. So is whoever the
 * request `d` sends something to, where the sheet warns of them, which goes by more of what is alike (unknownRecipients).
 */
function naming(known: readonly KnownAddress[], d?: Decoded): Name {
  const warnedOf = d ? unknownRecipients(paying(d), known).flatMap((x) => (x.like ? [x.address.toLowerCase()] : [])) : [];
  return (a) => (alikeOf(a as Address, known) || warnedOf.includes(a.toLowerCase()) ? a : ends(a));
}
/**
 * What the wallet calls a token, and its decimals, by the rule that the sheet goes by (atStake.ts): on the owner's list or
 * on the one the app carries, and never one that the app itself calls a possible fake. Of any other what the sheet `read`;
 * undefined where it did not, and for an extension's step. (Whether the prompt comes up at all, and what is counted, goes
 * by the owner's own list: sizeRequest, partsOf.)
 */
type What = { name: Named; unread?: undefined } | { unread: Unread; name?: undefined };
function tokensOf(networkId: NetworkId, read: readonly ReadAs[] = []): (token: Address) => What | undefined {
  const [network, names] = [findNetwork(networkId), namesOn()];
  return (token) => {
    const name = network && names(network, token);
    return name ? { name } : read.find((x) => isSame(x.address, token));
  };
}
/** What a question is put into words with: who signs, how the others are named and which of them first (strangenessOf), what is known of a token, the one that the request is spoken of in (tokenOf), and what the sheet said of a trial. */
type Asked = { networkId: NetworkId; self: string | undefined; name: Name; strange: Strange; token: (a: Address) => What | undefined; spoken: Address | null; leaves: SheetSaid['leaves'] };

const isSame = (a: string, b: string | undefined): boolean => a.toLowerCase() === b?.toLowerCase();

/**
 * How the prompt speaks of a token, in the words of the sheet: its name, or so much of it. Beside the name of one that the
 * wallet does not know, which is its contract's own say, that it is not on the owner's list. One that calls itself like a
 * token that the wallet knows has no amount (`counted`), nor has what is not read as a token: `wordFor` says what it is.
 */
const marked = (token: Named, text: string): string => (token.stranger && !token.posing ? t('{symbol}（未登録のトークン）', { symbol: text }) : text);
const nameSaid = (token: Named): string => marked(token, nameText(token));
const counted = (what: What | undefined): Named | null => (what?.name && !what.name.posing ? what.name : null);
function wordFor(what: What | undefined, { amount, unlimited }: { amount: bigint; unlimited?: boolean }, signed = false): string {
  if (!what) return unlimited ? t('未登録のトークン 全部') : t('未登録のトークン');
  if (what.name) return nameText(what.name);
  return signed ? t('読めないトークン') : unreadWhat(what.unread, amount);
}
/** So much of it, or that word. */
function muchSaid(what: What | undefined, amount: bigint, signed = false): string {
  const token = counted(what);
  return token ? marked(token, muchOf(token, amount)) : wordFor(what, { amount }, signed);
}
/** Several, by the first of them, and how many they are (`n`, where some have no address). */
const whoSaid = (all: readonly string[], q: Asked, n = all.length): string => (n > 1 ? t('{address} など {n} 人', { address: q.name(all[0]), n }) : q.name(all[0]));

/**
 * Someone who receives on another network, as the prompt names them: whole when they have no address of this one's kind.
 * A site can put the owner's own first bytes before its address (the other side takes the last twenty), and find one
 * that ends as the owner's does: the ends alone were the owner's (audit A4-J178).
 */
const receiverNamed = (a: string, name: Name) => (addressHere(a) ? name(a) : a);

/**
 * What an allowance lets the spender use, as the prompt says it (audit L5: the amount the owner may have lowered), and
 * who that is, as a Permit's says it (audit A4-I26). One of 0 takes back the one before it, of what is read as a token.
 */
function allowanceText(d: Extract<Decoded, { kind: 'approve' }>, q: Asked, spender = q.name(d.spender)): string {
  const what = q.token(d.token);
  if (takesBack(d) && what?.name) return t('{symbol} の許可を取り消します。', { symbol: nameSaid(what.name) });
  const token = counted(what);
  if (!token) return t('{what} を、{spender} が動かせる許可を出します。', { what: wordFor(what, d), spender });
  if (d.unlimited) return t('{symbol} を全部、{spender} が使える許可を出します。', { symbol: nameSaid(token), spender });
  const amount = muchSaid(what, d.amount);
  return d.increase ? t('{amount} ぶん、{spender} が使える量を増やす許可を出します。', { amount, spender }) : t('{amount} まで、{spender} が使える許可を出します。', { amount, spender });
}

/**
 * What a Permit or a Permit2 signature lets its spender take, and who that is (audit A2-M3, the owner's decision D96 of
 * 2026-12-13): 「JPYC を全部引き出す権限を、0x3C44…93BC に与える署名をします。」, the owner's words for every signature that
 * lets tokens be taken (D27 of 2026-12-25), a send by a signature alone among them. A Permit2 batch says how many tokens.
 */
function permitText(d: Extract<Decoded, { kind: 'permit' }>, q: Asked): string {
  const [to, kinds, what] = [q.name(d.spender), batchKinds(d), q.token(d.token)];
  if (d.revoke) return t('{symbol} の許可を取り消す署名をします。', { symbol: kinds > 1 ? t('{n} 種類のトークン', { n: kinds }) : what?.name ? nameSaid(what.name) : wordFor(what, d, true) });
  if (kinds > 1) return t('{n} 種類のトークンの引き出し権限を、{to} に与える署名をします。', { n: kinds, to });
  const token = counted(what);
  if (token && d.unlimited) return t('{symbol} を全部引き出す権限を、{to} に与える署名をします。', { symbol: nameSaid(token), to });
  return t(MAY_TAKE, { amount: token ? muchSaid(what, d.amount) : wordFor(what, d, true), to });
}
const MAY_TAKE = msg('{amount} の引き出し権限を、{to} に与える署名をします。');

/** The questions for a site's call to the account itself: as the address is said to be delegated, or not known to be. */
const SELF_CALL = msg('自分のアドレスへの呼び出しをします。委任したアドレスでは、お金とトークンを全部動かせます。');
const SELF_DELEGATED = msg('このアドレスは委任されています。自分のアドレスへの呼び出しで、お金とトークンを全部動かせます。');

/** Sentences one after another, with a space between them in the languages that write one (not Japanese or Chinese). */
export function sentences(...list: string[]): string {
  const said = list.map((x) => x.trim()).filter(Boolean);
  return said.join(language() === 'ja' || language().startsWith('zh') ? '' : ' ');
}

/**
 * Everyone other than `self` that a call paying someone else pays, the recipients of a multicall's sends and moves
 * among them, each once: those who receive by the call first (audit A4-C280).
 */
export function receiversOf(d: Decoded, self?: string): Address[] {
  const all = [...payoutsOf(d).map((x) => x.payee), ...recipientsOf(d)];
  return all.filter((a, i) => all.findIndex((b) => b.toLowerCase() === a.toLowerCase()) === i && a.toLowerCase() !== self?.toLowerCase());
}

/**
 * Whether `payouts` are all that anyone else than `self` gets: a send or a move among a multicall's calls is not one of
 * them, also when it goes to somebody the call pays as well (audit A4-J214). What the sheet and the question say of the
 * payouts alone is then not all there is to it.
 */
export const paysOnly = (d: Decoded, payouts: readonly Payout[], self?: string): boolean =>
  receiversOf(d, self).length === new Set(payouts.map((x) => x.payee.toLowerCase())).size && !recipientsOf(d).some((a) => a.toLowerCase() !== self?.toLowerCase());

/**
 * Whether everyone who receives is on a network that is not Ethereum's kind, where the app cannot tell whose an address
 * is (audit A4-J172, A4-J178): 'raw' when one of them is not shown as the wallets there show it.
 */
export function farAway(d: Decoded, self?: string): Payout['far'] | null {
  const all = payoutsOf(d);
  if (!all.length || all.some((x) => !x.far) || !paysOnly(d, all, self)) return null;
  return all.some((x) => x.far === 'raw') ? 'raw' : 'shown';
}

/** A share of payee.ts's FEE_ALL as 「0.25%」, rounded up to a hundredth of a percent: never said to be less than it is. */
export function shareText(share: bigint): string {
  const n = (share * 10_000n + FEE_ALL - 1n) / FEE_ALL;
  return t('{share}%', { share: `${n / 100n}${n % 100n ? `.${String(n % 100n).padStart(2, '0').replace(/0$/, '')}` : ''}` });
}

/**
 * What a fee takes of what a call moves, when the call is red for that alone (audit A4-J54; since the owner's decision D22
 * of 2026-12-25 past 1 %); null when anything else goes to others. The sheet says it in the fee's own place.
 */
export function onlyFee(d: Decoded, self?: string): string | null {
  const all = payoutsOf(d);
  const fee = all[0]?.fee;
  if (fee === undefined || all.some((x) => x.fee === undefined || x.more) || !paysOnly(d, all, self)) return null;
  return shareText(fee);
}

/**
 * Said after who receives, where the app's question whether others do too stayed open (audit A4-J226). Not why: nobody
 * answered, or they said that there is no such position yet, which the site may make before the call (audit A4-J233).
 */
export const MAYBE_MORE = msg('ほかにも受け取る人がいるかどうかは、確かめられません。');

/** A call that the app cannot read, in the words of a red sheet: one to Permit2, and a multicall whose calls cannot be told. */
const UNREADABLE = msg('中身を読み解けない操作をします。');

type Calls = Extract<Decoded, { kind: 'contract-call' | 'batch' }>;

/**
 * What the prompt says of a call, or of a multicall's calls taken together, that is red for who receives (D100, D101), or as
 * it cannot be read. It names the strangest of them (strangenessOf), the recipients of its sends among them, and else the
 * one that the call pays: a site can have it pay a friend a cent. What goes to nobody is lost, which is said before those
 * whom the owner knows, as they stand on the sheet (partiesOf of RequestSheet.tsx). Red for a fee alone it says that, as
 * the sheet does, which names nobody for it (D22); `after`: a sentence on what goes out stands before it.
 */
function payeeText(d: Calls, q: Asked, after: boolean): string | null {
  if (d.kind === 'batch' && d.redFlag === 'unreadable') return t(UNREADABLE);
  if (d.redFlag === 'router') return t('Uniswap への、読み解けない形の操作をします。');
  if (d.redFlag !== 'payee' || !d.payee) return null;
  const share = onlyFee(d, q.self);
  if (share) return after ? t('サイトの手数料が {share} かかります。', { share }) : t('サイトの手数料が {share} かかる操作をします。', { share });
  const all = receiversOf(d, q.self);
  const others = all.filter((a) => !isNobody(a)).sort((a, b) => q.strange(b) - q.strange(a));
  const lost = others.length < all.length ? t('だれのものでもないアドレスに届く操作をします。') : '';
  if (lost && !others.length) return sentences(lost, d.silent ? t(MAYBE_MORE) : '');
  const said = receiversText(d, others[0] ?? d.payee, others.length, q);
  return others.length && q.strange(others[0]) > 0 ? sentences(said, lost) : sentences(lost, said);
}

/** Of those who receive by such a call the `first`, and how many they are (`n`). */
function receiversText(d: Calls, first: Address, n: number, { self, name }: Asked): string {
  const payee = receiverNamed(first, name);
  if (farAway(d, self)) return n > 1 ? t('別のネットワークのアドレスに届く操作をします。{payee} など {n} 人が受け取ります。', { payee, n }) : t('別のネットワークのアドレスに届く操作をします。{payee} が受け取ります。', { payee });
  return sentences(
    n > 1 ? t('受け取り先があなたではない操作をします。{payee} など {n} 人が受け取ります。', { payee, n }) : t('受け取り先があなたではない操作をします。{payee} が受け取ります。', { payee }),
    d.silent ? t(MAYBE_MORE) : '',
  );
}

type Allowance = Extract<Decoded, { kind: 'approve' }> | Extract<Decoded, { kind: 'approve-all' }>;

/**
 * The allowances among some calls, the one that gives the most first: a whole collection handed over (review of b81a300),
 * then an unlimited one, then of what is not read as a token (`isRead`); of the same token and strength, the larger amount
 * (audit A4-C282). An amount of 0 takes one back and is none, for a token that is read as one: of an NFT, or of a contract
 * not read, it may be the NFT number 0, and no number there is more than another. (One that adds 0 there comes last: it
 * adds nothing, and is still told of where it is the only one.)
 */
export function allowancesOf(calls: readonly Decoded[], isRead: (token: Address) => boolean): Allowance[] {
  const all = calls.filter((x): x is Allowance => (x.kind === 'approve' ? x.amount > 0n || !isRead(x.token) : x.kind === 'approve-all' && x.approved));
  const rank = (a: Allowance) => (a.kind === 'approve-all' ? 3 : a.unlimited ? 2 : a.increase && a.amount === 0n ? -1 : isRead(a.token) ? 0 : 1);
  const more = (a: Allowance, b: Allowance) => a.kind === 'approve' && b.kind === 'approve' && a.token === b.token && isRead(a.token) && !a.unlimited && a.amount > b.amount;
  return all.sort((a, b) => rank(b) - rank(a) || (more(b, a) ? 1 : more(a, b) ? -1 : 0));
}

/** Who allowances are given to, each once: those whom the owner does not know first, then the one who gets the most, and of several who get as much the strangest (strangenessOf). */
export function spendersOf(list: readonly Allowance[], strange: Strange): Address[] {
  const who = (a: Allowance) => (a.kind === 'approve' ? a.spender : a.operator);
  const most = (a: Allowance) => (a.kind === 'approve-all' ? 2 : a.unlimited ? 1 : 0);
  const isStranger = (a: Allowance) => Number(strange(who(a)) > 0);
  return [...new Set([...list].sort((a, b) => isStranger(b) - isStranger(a) || most(b) - most(a) || strange(who(b)) - strange(who(a))).map(who))];
}

type Send = Leaves | Extract<Decoded, { kind: 'send-native' }>;
const isNft = (c: Send): boolean => c.kind === 'move' && c.shape !== 'transferFrom';
const sumOf = (list: readonly Send[]): bigint => list.reduce((all, c) => all + (c.kind === 'send-native' ? c.value : c.amount), 0n);
/**
 * What a site has the owner send, in the words of the app's own send (D8, audit A2-I7): the amount, in all of several of
 * one token, or which NFT. To whom stands on the sheet, whole, and not here: an address made to look like one that the
 * owner knows has the same ends. A move of what somebody else holds (none of `self`'s) is said to be one.
 */
function sendText(list: readonly Send[], q: Asked): string {
  const [one] = list;
  const coin = coinOf(q.networkId);
  const what: What | undefined = one.kind !== 'send-native' ? q.token(one.token) : coin ? { name: coin } : undefined;
  const token = isNft(one) ? null : counted(what);
  const word = isNft(one) ? moveWhat(one as Extract<Send, { kind: 'move' }>, String) : muchSaid(what, sumOf(list));
  if (one.kind === 'move' && !isSame(one.from, q.self)) return t('ほかのアドレスの {what} を動かします。', { what: word });
  return token ? t('{amount} {symbol} を送金します。', { amount: formatAmount(sumOf(list), token.decimals, 6), symbol: nameSaid(token) }) : t('{what} を送ります。', { what: word });
}
/** The network's own coin; null for a network that is gone meanwhile (nothing is signed for it: stillHolds of web.tsx). */
const coinOf = (networkId: NetworkId): Named | null => findNetwork(networkId)?.chain.nativeCurrency ?? null;
/** 「0.5 ETH」, of a call that the network's own coin goes with, as the sheet has it; null for one without. */
function coinSaid(value: bigint, networkId: NetworkId): string | null {
  const coin = coinOf(networkId);
  return coin && value > 0n ? muchOf(coin, value) : null;
}

/** That it goes out with a call that the prompt says something else of; nothing for one without. */
function alsoCoin(value: bigint, networkId: NetworkId): string {
  const coin = coinSaid(value, networkId);
  return coin ? t('{what} も出ていきます。', { what: coin }) : '';
}

/** A whole collection handed over, as the prompt says it: all of its NFTs, and who may move them (the owner's decision D8 of 2026-12-24). */
const collectionText = (address: string): string => t('このコレクションの NFT を全部、{address} がいつでも動かせる許可を出します。', { address });

/**
 * A red call that is no payout, no allowance and no lasting right, as the sheet's title has it (D8): a contract handed to
 * somebody, or its money from now on; what is approved by its hash, so that nobody can tell what it is; an order approved
 * by a call (D7), with what it sells where the call says it (D5); the stake of a validator (audit A4-L132); and one that
 * cannot be read. Null for any other call. `who`: those who are handed it, where a multicall has several (flaggedTold).
 */
function flaggedText(d: Decoded, q: Asked, who: readonly (Address | null)[] = d.kind === 'contract-call' && d.handedTo !== undefined ? [d.handedTo] : []): string | null {
  if (d.kind !== 'contract-call') return null;
  if (d.redFlag === 'unreadable' || d.redFlag === 'permit2') return t(UNREADABLE);
  if (d.redFlag === 'hash') return t('中身の分からない承認をします。');
  if (d.redFlag === 'order') {
    const what = soldWhat(d.sells, q);
    return what ? t('{what} を売る注文を出します。', { what }) : orderText(d.asset);
  }
  if (d.redFlag === 'stake') return t('ステークした ETH を、別のバリデーターへ移す操作をします。');
  const hands = handsOver(d);
  if (!hands) return null;
  // Given to nobody, or by a call that names no one: who gets it is not said. (Nor is the account that signs named, where
  // somebody else, or nobody, is given it too: it stands behind them on the sheet. It is one of the new admins all the same.)
  const some = who.filter((a) => a === null || !isNobody(a));
  const [first] = who.length > 1 ? some.filter((a) => a === null || !isSame(a, q.self)) : some;
  if (first === undefined) return hands === 'payout' ? t('お金の届け先を変えます。') : hands === 'admin' ? t('コントラクトの管理者を増やします。') : t('コントラクトの持ち主を変えます。');
  const one = first ? q.name(first) : t('読めない相手');
  if (hands === 'payout') return t('お金の届け先を、{address} に変えます。', { address: one });
  return hands === 'admin' ? t('コントラクトの管理者に、{address} を加えます。', { address: some.length > 1 ? t('{address} など {n} 人', { address: one, n: some.length }) : one }) : t('コントラクトの持ち主を、{address} に変えます。', { address: one });
}
const orderText = (asset: string | undefined): string => (asset === 'token' ? t('トークンの交換の注文に署名します。') : t('売り買いの注文に署名します。'));
/** What an order sells, of a token that is read as one, in the words of the sheet: 「100 USDC」. Null for any other. */
function soldWhat(sells: { token: Address; amount: bigint } | undefined, q: Asked): string | null {
  const name = sells && q.token(sells.token)?.name;
  if (!name) return null;
  return noLimit(sells.amount) && !name.posing ? t('{symbol} 全部', { symbol: nameSaid(name) }) : marked(name, tokenText(name, sells.amount));
}

/** Said of what is given to nobody for good (isLost; the owner's decision D8 of 2026-12-24). */
const LOST = msg('預けてある分を捨てます。');

/** A sentence of the question, or two that belong together, and the calls of the request that it tells of. */
type Told = { text: string; of: readonly Decoded[] };

/**
 * What `tell` says of the heaviest of some calls; and, where nobody whom the owner does not know gets anything by that
 * one, or it comes to nothing, of the heaviest of those for a stranger too: a site puts a heavier one for a friend before
 * them at will.
 */
function toldOf(calls: readonly Decoded[], q: Asked, tell: (calls: readonly Decoded[]) => Told | null): Told[] {
  const first = tell(calls);
  const toStranger = (c: Decoded) => isToStranger(c, q.strange);
  const others = first?.of.some(toStranger) ? null : tell(calls.filter(toStranger));
  return [first, others].flatMap((x) => x ?? []);
}

/**
 * What the prompt says of the lasting rights among some calls (rights.ts, the owner's decision D7 of 2026-12-24): the
 * heaviest that somebody gets, and who that is; before it, that something is thrown away. Null for none.
 */
function rightTold(calls: readonly Decoded[], lead: Decoded, q: Asked): Told | null {
  const all = calls.flatMap((c) => (c.kind === 'contract-call' && c.right ? [{ call: c, right: c.right }] : []));
  const given = all.filter(({ right }) => !isLost(right) || holdersOf(right).length > 0);
  const most = Math.max(...given.map(({ right }) => weighsRight(right)));
  const heaviest = given.filter(({ right }) => weighsRight(right) === most);
  // Two that weigh the same (to take what is deposited, and to move what was let of the wallet) are both said: a site
  // chooses which of them stands first.
  const kinds = [...new Set(heaviest.map(({ right }) => !!right.allowed))].map((allowed): Told => {
    const list = heaviest.filter(({ right }) => !!right.allowed === allowed);
    // Of several to move tokens that they name, the one that the title has.
    const one = allowed ? (list.find((x) => x.call === lead) ?? list.find((x) => isToStranger(x.call, q.strange)) ?? list[0]) : null;
    const named = one && namedText(one.right, q, holdersSaid([one.right], q));
    return named ? { text: named, of: [one.call] } : { text: givenText(list.map((x) => x.right), q), of: list.map((x) => x.call) };
  });
  const lost = all.filter(({ right }) => isLost(right));
  const told = [...(lost.length ? [{ text: t(LOST), of: lost.map((x) => x.call) }] : []), ...kinds];
  return told.length ? { text: sentences(...told.map((x) => x.text)), of: told.flatMap((x) => x.of) } : null;
}

/**
 * Who gets some rights, and how many they are: named is one whom the owner does not know, the one who may borrow the most
 * (as the title has it: leadOf), then the strangest (strangenessOf). Not counted is who gets another one by the same
 * transaction: they cannot do what is said here, and the sheet tells them apart. A key is no address, and one that cannot be
 * read names nobody, but both are somebody's.
 */
function holdersSaid(list: readonly Right[], q: Asked): string {
  // (Without a limit is the most.)
  const upTo = (a: Address): bigint =>
    list.filter((r) => holdersOf(r).includes(a)).reduce((most, r) => {
      const lent = borrowsUpTo(r) === null ? UNLIMITED_FROM : (borrowsUpTo(r) ?? 0n);
      return lent > most ? lent : most;
    }, 0n);
  const isStranger = (a: Address) => Number(q.strange(a) > 0);
  const names = [...new Set(list.flatMap(holdersOf))].sort((a, b) => isStranger(b) - isStranger(a) || Number(upTo(b) - upTo(a)) || q.strange(b) - q.strange(a));
  const none = list.filter((r) => !r.to);
  if (names.length) return whoSaid(names, q, names.length + none.length);
  // (Without an address nothing tells one from another: how many they are is not said, nor is it on the sheet.)
  return none.some((r) => r.key) ? t('鍵を持つだれか') : t('読めない相手');
}

/**
 * A right to move tokens that the call itself names, as the sheet's title has them: by the most that may be taken of each,
 * two at most and how many kinds more; how many kinds they are, where one of several has no limit, or no amount that can be
 * said; and a single one as an allowance of it is asked. Null for a right that names none.
 */
function namedText(right: Right, q: Asked, spender: string): string | null {
  const all = takesOf(right);
  if (!all.length) return null;
  const told = all.flatMap(({ token, amount }) => {
    const known = counted(q.token(token));
    return known && amount !== null ? [marked(known, tokenText(known, amount))] : [];
  });
  const [[a, b], n] = [told, told.length - 2];
  if (told.length === all.length) return t('{amount} まで、{spender} が使える許可を出します。', { amount: n > 0 ? t('{a} と {b}、ほか {n} 種類', { a, b, n }) : n < 0 ? a : t('{a} と {b}', { a, b }), spender });
  if (all.length > 1) return t('{what} を、{spender} が動かせる許可を出します。', { what: t('{n} 種類のトークン', { n: all.length }), spender });
  const [{ token, amount }] = all;
  // (One that is not read is a token all the same, that the wallet does not know: so the title has it.)
  const asTitled: Asked = { ...q, token: (a) => (q.token(a)?.name ? q.token(a) : undefined) };
  return allowanceText({ kind: 'approve', token, spender: token, amount: amount ?? UNLIMITED_FROM, unlimited: amount === null }, asTitled, spender);
}

/** One lasting right that several may get, as the prompt says it, and who gets it. */
function givenText(list: readonly Right[], q: Asked): string {
  const [right] = list;
  const address = holdersSaid(list, q);
  if (right.kind === 'borrow') return t('あなたの担保で、{address} が借りられる許可を出します。', { address });
  if (right.kind === 'rewards') return t('報酬の受け取り先を、{address} に変えます。', { address });
  if (right.allowed) return t('あなたのトークンや NFT を、{address} がいつでも動かせる許可を出します。', { address });
  // More than the deposit, where one of them reaches what the service was let move of the owner's wallet too: at Compound
  // III, and wherever the table says so (`wallet`).
  const wallet = list.some((r) => r.wallet || r.read === 'comet');
  if (right.kind === 'entrust') return wallet ? t('預けてある分などを、{address} に任せます。', { address }) : t('預けてある分を、{address} に任せます。', { address });
  if (right.over) return wallet ? t('預けてある分などを、{address} に渡します。', { address }) : t('預けてある分を、{address} に渡します。', { address });
  return wallet ? t('預けてある分などを、{address} がいつでも引き出せる許可を出します。', { address }) : t('預けてある分を、{address} がいつでも引き出せる許可を出します。', { address });
}

/**
 * How many get something by what is done on another network, and who of them is named: of those whom the owner does not
 * know, if any, the one who gets the most, by weight (weigh.ts), as a site can put somebody who is only paid the rewards,
 * or a speck of dust, in front of who may take all there is (D7). The sheet has the same one whole. `refund`: who gets back
 * what is left over of the coin, which may be all of it (payee.ts). Nobody (the zero address) is none of them, but for one
 * who is alone; nor is who takes a fee and nothing else (onlyFee).
 */
export function peopleThere(d: Decoded, strange: Strange, self?: string, refund?: Address): { first: Address | undefined; n: number } {
  const all = [
    ...(onlyFee(d, self) ? [] : payoutsOf(d)).map((x): [Address, number] => [x.payee, WEIGHT.once]),
    ...heaviestFirst(d).flatMap((c) => gettersOf(c).map((a): [Address, number] => [a, weighs(c)])),
    ...(refund ? [[refund, WEIGHT.once] satisfies [Address, number]] : []),
  ].filter(([a]) => !isSame(a, self));
  const some = all.some(([a]) => !isNobody(a)) ? all.filter(([a]) => !isNobody(a)) : all;
  some.sort(([a, x], [b, y]) => Number(strange(b) > 0) - Number(strange(a) > 0) || y - x || strange(b) - strange(a));
  // (A send names who receives also where that is the owner.)
  if (!some.length && (d.kind === 'send-native' || d.kind === 'send-token' || d.kind === 'move')) return { first: d.to, n: 1 };
  return { first: some[0]?.[0], n: new Set(some.map(([a]) => a.toLowerCase())).size + rightsOf(d).filter((r) => !r.to).length };
}

/**
 * The allowance that the prompt names of several calls' (audit A2-L19, the owner's decision D113 of 2026-12-13): the one
 * that leads the sheet, else the one that gives the most, of all of them or of those for a stranger (`among`: toldOf). Of
 * what is read as a token, with how much of it the allowances let go in all, as the sheet adds them up (D8): those besides
 * the one in the title, which has its own amount. And how many get one (audit A4-C281): of a whole collection only those
 * who get that, the others get less.
 */
function allowedTold(calls: readonly Decoded[], among: readonly Decoded[], lead: Decoded, q: Asked): Told | null {
  const isRead = (token: Address) => !!q.token(token)?.name;
  // (One that takes an allowance back, or gives nothing, is in the title too where it is the only call.)
  const main = among.includes(lead) && (lead.kind === 'approve' || (lead.kind === 'approve-all' && lead.approved)) ? lead : allowancesOf(among, isRead)[0];
  if (!main) return null;
  // (Of a contract that is not read as a token each number stands for itself: it may be an NFT's.)
  const alike = (a: Allowance) => (a.kind === 'approve-all' ? main.kind === 'approve-all' : main.kind === 'approve' && a.token === main.token && isRead(a.token) && (main.unlimited || main !== lead));
  const of = [main, ...allowancesOf(calls, isRead).filter((a) => a !== main && a !== lead && alike(a))];
  const spender = whoSaid(spendersOf(of, q.strange), q);
  if (main.kind === 'approve-all') return { text: collectionText(spender), of };
  const whole = main === lead || main.unlimited || !isRead(main.token);
  const amount = whole ? main.amount : (allowedBeside(calls, lead).find((x) => x.token === main.token)?.amount ?? main.amount);
  const { increase, ...plain } = main;
  return { text: allowanceText({ ...plain, amount, ...(increase && of.every((a) => a.kind === 'approve' && a.increase) ? { increase } : null) }, q, spender), of };
}

/**
 * What a request hands over, approves by its hash, puts up for sale, moves of a stake, or cannot be read of (flaggedText),
 * each kind once, whichever leads it. Of several who are handed the same, one whom the owner does not know, and the last of
 * these, who keeps it (heaviestFirst); of new admins, who all stay, the strangest: as the title has them (leadOf). (An order
 * that says what it sells, beside the title's call: ordersTold.)
 */
function flaggedTold(d: Calls, lead: Decoded, q: Asked): Told[] {
  const calls = heaviestFirst(d).filter((c) => flaggedText(c, q) !== null && (c === lead || c.kind !== 'contract-call' || !soldWhat(c.sells, q)));
  const kindOf = (c: Decoded) => handsOver(c) ?? flaggedText(c, q);
  return [...new Set([lead, ...calls].filter((c) => calls.includes(c)).map(kindOf))].flatMap((kind): Told[] => {
    const of = calls.filter((c) => kindOf(c) === kind);
    const all = [...new Set(of.flatMap((c) => (c.kind === 'contract-call' && c.handedTo !== undefined ? [c.handedTo] : [])))];
    const rank = (a: Address | null) => (a === null ? 1 : kind === 'admin' ? q.strange(a) : Math.min(1, q.strange(a)));
    const text = flaggedText(of[0], q, all.sort((a, b) => rank(b) - rank(a)));
    // (Of the others the sentence speaks of one, and there may be more like it.)
    return text ? [{ text, of: handsOver(of[0]) ? of : [of[0]] }] : [];
  });
}

/** What the orders of a multicall sell besides the one in its title, as the sheet says it. */
const ordersTold = (d: Decoded, lead: Decoded, q: Asked): Told[] =>
  soldBeside(d, lead).flatMap((x): Told[] => {
    const what = soldWhat(x, q);
    return what ? [{ text: t('{what} を売る注文も出します。', { what }), of: allCalls(d).filter((c) => c !== lead && c.kind === 'contract-call' && c.sells?.token === x.token) }] : [];
  });

/** What some of a multicall's sends and moves take, as the sheet says it: of a token in all, and NFTs by their number, or how many kinds. */
function takenBy(list: readonly Leaves[], q: Asked): { what: string; of: readonly Leaves[] }[] {
  // (The calls of a multicall all go to one contract.)
  const token = list.length ? q.token(list[0].token) : undefined;
  const { amounts, nfts, blind } = apart(list, token?.unread);
  const each = eachNumber(nfts);
  const some = (what: string | undefined, of: readonly Leaves[]) => (what && of.length ? [{ what, of }] : []);
  return [
    ...some(muchSaid(token, sumOf(amounts)), amounts),
    ...some(each.length > 1 ? t('NFT {n} 種類', { n: each.length }) : nftsInWords(each, 0)[0], list.filter((c) => !amounts.includes(c) && !blind.includes(c))),
    ...some(nftsInWords([], blind.length)[0], blind),
  ];
}
/** What leaves by them besides those in the title. */
const besidesTold = (rest: readonly Leaves[], q: Asked): Told[] => takenBy(rest, q).map(({ what, of }) => ({ text: t('{what} も出ていきます。', { what }), of }));
/** What they move out of what somebody else holds, which the owner was let. */
const theirsTold = (theirs: readonly Leaves[], q: Asked): Told[] =>
  theirs.length ? [{ text: t('ほかのアドレスの {what} も動かします。', { what: takenBy(theirs, q).map((x) => x.what).join(t('、')) }), of: theirs }] : [];

/**
 * What the prompt says of a call, or of a multicall, in the order that its sheet has it (the owner's decision D8 of
 * 2026-12-24): what goes out, where the title says that; who else than the owner receives (audit A4-C280); what the title
 * speaks of (lead.ts), for a site puts the calls in any order, and the harmless one may not be asked about in the place of
 * another; what else goes out, the coin with it; what it moves of somebody else's; what else is allowed, given or handed
 * over; and that there is more, where a call in it is told of by none of these. `plain` in the place of the first of them where the title's call has no words.
 */
function callText(d: Calls, plain: string, q: Asked): string {
  const ext = !q.self;
  const [calls, own] = [allCalls(d), ownTokenOf(d)];
  const isRead = (token: Address) => !!q.token(token)?.name;
  const unread = !!own && !isRead(own);
  const strange = ext ? undefined : q.strange;
  const lead = leadOf(d, unread, strange);
  const place = placeOf(d, lead, strange, unread);
  // (An extension's step is asked by the name of its recipe, and says nothing of what it sends.)
  const coin = coinSaid(d.value, q.networkId);
  const titled = coin && !ext && place === 'title' ? t('{amount} が出ていく操作をします。', { amount: coin }) : '';
  const head = q.leaves?.title ? t('{amount} が出ていく見込みの操作をします。', { amount: q.leaves.title }) : titled;
  // (Beside a red call the sheet does not say that nobody answered, nor that there is more that cannot be read.)
  const pays = d.silent && d.redFlag !== 'payee' && lead !== d ? null : payeeText(d, q, !!head);
  const letting = toOthers(calls, strange, unread);
  const given = [
    // (The title has it where it is the only call.)
    ...(lead.kind === 'approve-all' && !lead.approved ? [{ text: t('NFT のあずけを取り消します。'), of: [lead] }] : []),
    ...flaggedTold(d, lead, q),
    ...toldOf(letting, q, (among) => allowedTold(letting, among, lead, q)),
    ...toldOf(calls, q, (among) => rightTold(among, lead, q)),
  ];
  // (What the owner sends to themselves does not go out.)
  const going = ext ? [] : calls.filter((c): c is Leaves => (c.kind === 'send-token' || (c.kind === 'move' && isSame(c.from, q.self))) && !movesNothing(c, unread) && !isForOneself(c, q.strange));
  // The sends in the title: the one that leads, or all of them.
  const sends = ext ? [] : lead.kind === 'send-token' || lead.kind === 'move' ? [lead] : lead === d && place === 'own' ? realSends(d, strange, unread) : [];
  // (Without an amount it is said of all that go out of that token.)
  const ofAll = !!own && !counted(q.token(own)) && !q.token(own)?.unread && !!sends.length && !isNft(sends[0]);
  const send: Told | null = sends.length ? { text: sendText(sends, q), of: ofAll ? [...sends, ...going.filter((c) => !isNft(c))] : sends } : null;
  const theirs = ext ? [] : calls.filter((c): c is Leaves => c.kind === 'move' && c !== lead && !isSame(c.from, q.self) && !movesNothing(c, unread));
  const besides = [...besidesTold(going.filter((c) => !send?.of.includes(c)), q), ...ordersTold(d, lead, q)];
  const ofThem = theirsTold(theirs, q);
  const first = send ?? given.find((x) => x.of.includes(lead)) ?? (head || pays ? null : (given[0] ?? null));
  const others = given.filter((x) => x !== first);
  const told = [first, ...besides, ...ofThem, ...others].flatMap((x) => x?.of ?? []);
  // Told of: by one of these sentences, or, where others receive, an ordinary call that this was read of (`unread`: those that nothing was).
  const isTold = (c: Decoded) => told.includes(c) || (!!pays && !(d.kind === 'batch' && d.unread) && isUnread(c) && riskOf(c) !== 'danger');
  const isNothing = (c: Decoded) => movesNothing(c, unread) || (c.kind === 'approve' && takesBack(c) && isRead(c.token)) || (c.kind === 'approve-all' && !c.approved);
  const isMore = d.kind === 'batch' && (told.length > 0 || !!pays) && calls.some((c) => !isTold(c) && !isNothing(c));
  // (What trying it showed is said in one go where the title has the first of that.)
  const isHead = !!q.leaves?.title;
  // (Who receives comes first; that what is done cannot be read, after what the title has.)
  const two = [pays ?? '', first?.text ?? ''];
  const [before, after] = [
    [head, isHead ? restText(q) : '', ...(d.redFlag === 'payee' ? two : two.reverse())],
    [
      ...besides.map((x) => x.text),
      coin && !head && !(ext && !told.length) ? t('{what} も出ていきます。', { what: coin }) : '',
      isHead ? '' : restText(q),
      ...ofThem.map((x) => x.text),
      ...others.map((x) => x.text),
      isMore ? t('ほかの操作もいっしょに実行します。') : '',
    ],
  ];
  return sentences(...new Set([...(before.some(Boolean) ? before : [plain]), ...after]));
}
/** What trying the request showed to go out, besides what its title has: it stands in a row below that. */
const restText = ({ leaves }: Asked): string => (leaves?.rest ? t('{what} も出ていく見込みです。', { what: leaves.rest }) : '');

/** What the prompt for Face ID / the PIN says for this request (the sheet asks with it too, before a screen reader's double tap confirms the swipe). */
export function confirmQuestion({ decoded, networkId, plain, self, known: those = [], said }: Confirmed): string {
  const known = withSigner(those, self);
  const strange = strangenessOf(known, self);
  const spoken = decoded ? tokenOf(decoded, self ? strange : undefined) : null;
  const q: Asked = { networkId, self, name: naming(known, decoded), strange, token: tokensOf(networkId, said?.read), spoken, leaves: said?.leaves };
  const d = said?.asRead ?? decoded;
  switch (d?.kind) {
    // An allowance always says how much: the owner may have lowered it on the sheet (audit L5).
    case 'approve':
      return allowanceText(d, q);
    case 'approve-all':
      return d.approved ? collectionText(q.name(d.operator)) : self ? t('NFT のあずけを取り消します。') : plain;
    case 'batch':
      return callText(d, plain, q);
    case 'contract-call':
      // A site's call to the signing account itself (audit A2-M4, the owner's decision D97 of 2026-12-13).
      if (d.redFlag === 'self') return sentences(t(d.delegated ? SELF_DELEGATED : SELF_CALL), alsoCoin(d.value, networkId), restText(q));
      // What is done on another network, as the owner (audit A4-M14).
      if (d.there) return thereText(d, d.there, q);
      // A payout to someone else (D100, D101), a lasting right (D7), what else its title names (D8), and the coin with it.
      return callText(d, plain, q);
    case 'permit':
      // A Permit names how much and who (D96).
      return permitText(d, q);
    case 'signed-transfer':
      return t(MAY_TAKE, { amount: muchSaid(q.token(d.token), d.amount, true), to: q.name(d.to) });
    case 'order':
      return orderText(d.asset);
    case 'typed-data':
    case 'raw-message':
      return t('中身の分からない署名をします。');
    case 'message':
      return d.signIn && !d.signIn.matches ? t('{site} へのログインに署名します。', { site: otherSite(d.signIn) }) : plain;
    case 'meta-tx':
      return t('あなたの代わりに操作させる署名をします。');
    case 'deploy':
      return self ? sentences(t('コントラクトを作る操作をします。'), alsoCoin(d.value, networkId)) : plain;
    case 'send-native':
    case 'send-token':
    case 'move':
      if (self) return sendText([d], q);
      // (An extension's step is asked by the name of its recipe; of a token that the wallet does not know that is said all
      // the same.)
      return d.kind === 'send-token' && !q.token(d.token) ? t('{what} を送ります。', { what: wordFor(undefined, d) }) : plain;
    default:
      return plain;
  }
}

/** What is done on another network as the owner (audit A4-M14), and who gets the most there; and the coin that goes with it from here. */
function thereText(d: Extract<Decoded, { kind: 'contract-call' }>, there: NonNullable<Extract<Decoded, { kind: 'contract-call' }>['there']>, q: Asked): string {
  const { network, call, refund } = there;
  const done = call ?? d;
  const { first, n } = peopleThere(done, q.strange, q.self, refund);
  // (The zero address is named only where there is nobody else.)
  const nobody = !!first && isNobody(first) && n === 1;
  const who = first && !nobody && receiverNamed(first, q.name);
  const met = nobody ? t('相手は、だれのものでもないアドレスです。') : who ? t('相手は {address} です。', { address: n > 1 ? t('{address} など {n} 人', { address: who, n }) : who }) : '';
  // What the site takes there is said as at home, and what is sent to nobody beside them, which is lost, where a payout's
  // question has it (payeeText).
  const share = onlyFee(done, q.self);
  const lost = !nobody && !share && receiversOf(done, q.self).some(isNobody) ? t('だれのものでもないアドレスに届く操作をします。') : '';
  return sentences(
    network ? t('{network} にあるあなたのお金やトークンを動かす操作をします。', { network: NETWORKS[network].name }) : t('別のネットワークにあるあなたのお金やトークンを動かす操作をします。'),
    rightsOf(done).some(isLost) ? t(LOST) : '',
    ...(first && q.strange(first) > 0 ? [met, lost] : [lost, met]),
    share ? t('サイトの手数料が {share} かかります。', { share }) : '',
    // (Where it arrives there with more, the sheet says it as one amount.)
    addsToCoin(there) ? '' : alsoCoin(d.value, q.networkId),
    restText(q),
  );
}

/**
 * The question after the swipe, led by the account that signs (audit R2-L5): 「「貯金」（0x3C44…93BC）で、…」.
 */
export const signerPrompt = (a: { name: string; address: string }, question: string): string =>
  t('「{name}」（{address}）で、{question}', { name: a.name, address: `${a.address.slice(0, 6)}…${a.address.slice(-4)}`, question });

type Signer = { withSigningKey<T>(accountId: string, fn: (key: Hex) => Promise<T>): Promise<T> };

type Sent = { account: { id: string; address: Address }; networkId: NetworkId; decoded: Decoded | undefined };

/** One send or allowance a request makes: what is kept in the history for it. `noEnd`: an allowance without a limit, alone or with the others of its token. */
type Part = { token: Token | undefined; to: Address; amount: bigint; allowance: boolean; noEnd?: boolean };

/**
 * The sends and allowances a request makes, in order (audit H2): a send of coin or of a token, an allowance (one
 * through Permit2 included), a transferFrom out of the account's own holding, and those inside a multicall; by a signature
 * too, and those in a call that it lets someone else carry out. NFTs are
 * not counted (they have no amount to set a limit in), nor a token the wallet does not list; nor an allowance for the
 * account that signs, or for nobody, by which nobody can use anything (audit A4-J294).
 */
function partsOf(d: Decoded | undefined, self: Address, networkId: NetworkId): Part[] {
  const listed = (address: Address) => allTokens(networkId).find((x) => x.address?.toLowerCase() === address.toLowerCase());
  const forNobody = (spender: Address) => isNobody(spender) || isSame(spender, self);
  switch (d?.kind) {
    case 'send-native':
      return [{ token: nativeToken(networkId), to: d.to, amount: d.value, allowance: false }];
    case 'send-token':
    case 'signed-transfer':
      return [{ token: listed(d.token), to: d.to, amount: d.amount, allowance: false }];
    case 'approve':
      return forNobody(d.spender) ? [] : [{ token: listed(d.token), to: d.spender, amount: d.amount, allowance: true, noEnd: d.unlimited || noLimit(d.amount) }];
    case 'permit':
      return d.revoke || forNobody(d.spender) ? [] : allowedBySignature(d).map((x) => ({ token: listed(x.token), to: d.spender, amount: x.amount, allowance: true, noEnd: noLimit(x.amount) }));
    case 'meta-tx':
      return partsOf(d.inner ?? undefined, self, networkId);
    case 'move':
      return d.shape === 'transferFrom' && d.from.toLowerCase() === self.toLowerCase() ? [{ token: listed(d.token), to: d.to, amount: d.amount, allowance: false }] : [];
    case 'batch':
      // Its sends still count, whoever else it pays (audit A4-C280).
      return [...d.calls.flatMap((c) => partsOf(c, self, networkId)), ...sharesOf(d, listed(d.to))];
    case 'contract-call':
      return sharesOf(d, listed(d.to));
    default:
      return [];
  }
}

/** A vault's redeems to others: their shares, when the vault is a token the wallet lists (D101), for each who receives. */
const sharesOf = (d: Decoded, token: Part['token']): Part[] => payoutsOf(d).flatMap((x) => (x.shares === undefined ? [] : [{ token, to: x.payee, amount: x.shares, allowance: false }]));

/**
 * The history's rows for what a request sends and allows (see partsOf), one per part: what recordSent and recordSigned write
 * when it is signed, and what a site's transaction counts as from the owner's yes until then (audit M11). An
 * allowance is marked as one (it is not shown among sends); more than one in a request are numbered (`part`). `keep`:
 * which of them, where not all.
 */
export function spendRows(p: { from: Address; networkId: NetworkId; decoded: Decoded | undefined }, hash: Hex, at: { at: number; stamp?: Stamp } = sentAt(), keep: (x: Part) => boolean = () => true): SendRecord[] {
  return partsOf(p.decoded, p.from, p.networkId)
    .map((x, part) => ({ ...x, part }))
    .filter((x) => x.token && x.amount > 0n && keep(x))
    .map((x) => ({
      hash,
      network: p.networkId,
      tokenId: x.token!.id,
      from: p.from,
      to: x.to,
      amount: x.amount.toString(),
      ...at,
      status: 'pending' as const,
      ...(x.allowance ? { kind: 'allowance' as const } : null),
      ...(x.part ? { part: x.part } : null),
      ...keptName(x.token!),
    }));
}

/**
 * Keeps the sends and allowances of a transaction in the same history as sends made in the app, so they count
 * toward 送金認証の設定 (see spendRows). Written before the transaction goes (sendNow's `record`), and throws when it
 * cannot be written: then nothing may be sent, since nothing would count it (audit A4-L40). A caller whose
 * transaction is already out (extensionRun) swallows that itself. The wait for its receipt never throws.
 */
export function recordSent(p: Sent, hash: Hex): void {
  // Marked as a site's: its recipient is not counted as someone the owner sent to (audit A2-L2, D126).
  const rows = spendRows({ from: p.account.address, networkId: p.networkId, decoded: p.decoded }, hash).map((r) => ({ ...r, fromSite: true as const }));
  if (!rows.length) return;
  getHistoryStore().update((l) =>
    // (A step sent again after its first try was lost is one send, not two.)
    rows.reduceRight((list, r) => (hasRecord(list, hash, r.part ?? 0) ? list : addSend(list, r)), l),
  );
  try {
    // Its receipt is never asked of another chain in place of a network that is gone (audit A2-M6): the rows stay
    // as written.
    const network = findNetwork(p.networkId);
    if (!network) return;
    void waitAndSettle(network, hash).then(
      (o) => o !== 'pending' && getHistoryStore().update((l) => setStatus(l, hash, o)),
      () => {},
    );
  } catch {
    // Its row stays on its way: counted all the same.
  }
}

/**
 * Keeps what a signature alone sends or allows (EIP-3009, a Permit) in the same history, so it counts toward
 * 送金認証の設定 for 24 hours, used or not (audit H1): it goes with the swipe alone up to that amount, as a transaction
 * does, and many small ones must not add up unasked. `digest`: the EIP-712 hash of what was signed (each one carries its
 * own nonce). Kept as 'confirmed': it is no transaction to wait for. Only of a token the wallet lists (any other cannot be
 * sized), and no allowance without a limit, alone or with the others of its token: that one is confirmed every time. (Beside
 * one that is without a limit by itself the others count by their own numbers.) What it
 * allows of one token is one row, however many a site has made of it: only so many are kept (MAX_DAY_RECORDS), and thousands
 * from one signature would push the sends of the day out. Throws when it cannot be written: the signature is then not
 * handed out (audit A4-L40).
 */
export function recordSigned(p: Sent, digest: Hex): void {
  const d = p.decoded;
  const until = d?.kind === 'signed-transfer' ? d.validBefore : d?.kind === 'meta-tx' ? d.deadline : undefined;
  const sends: SendRecord[] = [];
  const allowed = new Map<string, SendRecord>();
  for (const r of spendRows({ from: p.account.address, networkId: p.networkId, decoded: d }, digest, sentAt(), (x) => !x.noEnd)) {
    if (r.kind !== 'allowance') sends.push({ ...r, status: 'confirmed', kind: 'signed', ...(until === undefined ? null : { until: until.toString() }) });
    else {
      const [key, amount] = [`${r.tokenId} ${r.to}`, BigInt(r.amount)];
      const before = allowed.get(key);
      allowed.set(key, before ? { ...before, amount: (BigInt(before.amount) + amount).toString() } : { ...r, status: 'confirmed' });
    }
  }
  const rows = [...sends, ...allowed.values()];
  if (rows.length) getHistoryStore().update((l) => rows.reduceRight((list, r) => (hasRecord(list, digest, r.part ?? 0) ? list : addSend(list, r)), l));
}

/**
 * Signs one transaction for a transaction number, without sending it (see `signWithNonce`). Only txActivity calls
 * it: every number comes from its allocator (nonces.ts), and every transaction is written down there before it is
 * sent (docs/security/fixes/clock-send.md §4).
 */
export async function signForNonce(wallet: Signer, p: { account: { id: string; address: Address }; networkId: NetworkId; tx: TxRequest; fee: FeeQuote; nonce: number }): Promise<{ raw: Hex; hash: Hex }> {
  // The chain it is for, before the key is asked for: a network that is gone throws here, and the client is checked
  // against it when signing, so nothing is ever signed for Ethereum in its place (audit A2-M6).
  const chainId = txNetwork(p.networkId).chain.id;
  return wallet.withSigningKey(p.account.id, (key) => signWithNonce(getClient(p.networkId), key, p.tx, p.fee, p.nonce, chainId));
}
