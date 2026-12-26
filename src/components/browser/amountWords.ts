import type { ReactNode } from 'react';
import type { Address } from 'viem';

import type { Flow, NftFlow, Trial } from '@/core/chain/trial';
import type { SiteFee } from '@/core/decode/decode';
import type { Place } from '@/core/decode/lead';
import { FEE_SHARE_MAX } from '@/core/decode/payee';
import type { Right } from '@/core/decode/rights';
import { isLost } from '@/core/decode/weigh';
import { asCalled } from '@/core/deposits';
import { formatAmount, groupThousands } from '@/core/tokens/amount';
import { t as tl, tr } from '@/i18n';
import type { Named } from '@/wallet/atStake';
import type { Deposits } from '@/wallet/holdings';
import { shareText } from '@/wallet/requestFlow';
import { amountText, called, HUGE, isHuge, nameText, numberText, poserText, tokenText, type Amount } from '@/wallet/requestWords';

/**
 * The words that say how much a request puts at stake, for RequestSheet.tsx (the owner's decision D8 of 2026-12-24:
 * every request sheet says the amount it touches, or that it is not known). Made of what was read (wallet/holdings.ts),
 * and of what trying the request showed (chain/trial.ts). Nothing is read here, and nothing is drawn.
 *
 * What holds of all of them: 0 is said together with what comes in later, which is at stake as well; what is not known
 * never looks like 0; and what the sheet says already, in its title or its box, is not said again.
 *
 * Several sentences are given one by one: the sheet joins them as the language does (requestFlow's `sentences`).
 */

/** An amount that was asked for: undefined while it is being read, null when nobody said. */
export type Held = bigint | null | undefined;
/** A title in pieces, one of them drawn strong by `b`. */
export type Title = ReactNode[];
type Strong = (text: string) => ReactNode;
/** A line of its own on the sheet, below the addresses. */
export type Row = { label: string; value: string };
/** So little that it reads 「< 0.000001」: a site, or a server that lies, can put as many of these as it likes before what matters. */
const isSpeck = (a: Pick<Amount, 'amount' | 'decimals'>): boolean => a.decimals > 6 && a.amount < 10n ** BigInt(a.decimals - 6);
const specksLast = <T extends { amount: bigint; decimals: number | null }>(list: readonly T[]): T[] => {
  const speck = ({ amount, decimals }: T) => Number(decimals !== null && isSpeck({ amount, decimals }));
  return [...list].sort((a, b) => speck(a) - speck(b));
};
/** 「NFT 3 個」; `n` null while they are being counted. */
export const nftText = (n: bigint | null): string =>
  n !== null && n >= HUGE ? tl('とても大きな数の NFT') : tl('NFT {n} 個', { n: n === null ? '…' : n < 1000n ? n : groupThousands(n.toString()) });

const joined = (list: readonly string[]): string => list.join(tl('、'));
const amountsText = (list: readonly Amount[]): string => joined(list.map(amountText));

/** What くわしく見る adds where the sheet says 「とても大きな数」: every digit. */
export const exactLines = (list: readonly Amount[]): [string, string][] =>
  list.filter(isHuge).map((a) => [tl('正確な量（{symbol}）', { symbol: nameText(a) }), formatAmount(a.amount, a.decimals, a.decimals)]);

/** Something in words, and how many kinds of token they stand for. */
type Item = { text: string; kinds: number };
const each = (list: readonly string[]): Item[] => list.map((text) => ({ text, kinds: 1 }));

/** What a title holds of a list: two at most, and how many kinds more; those are in a row of their own (`rest`). */
function headOf(list: readonly Item[], more: readonly Item[] = []): { text: string; rest: string | null } {
  const [a, b] = list.map((x) => x.text);
  const rest = [...list.slice(2), ...more];
  const n = rest.reduce((all, x) => all + x.kinds, 0);
  const two = b === undefined ? a : n ? tl('{a} と {b}、ほか {n} 種類', { a, b, n }) : tl('{a} と {b}', { a, b });
  return { text: b === undefined && n ? tl('{a}、ほか {n} 種類', { a, n }) : two, rest: n ? joined(rest.map((x) => x.text)) : null };
}

/** The tokens the wallet knows first, then those by their own word, then those without a name: a site chooses the order they come in. */
const rankOf = ({ token }: { token: Named | null }): number => (!token ? 2 : token.stranger ? 1 : 0);
export const knownFirst = <T extends { token: Named | null }>(list: readonly T[]): T[] => [...list].sort((a, b) => rankOf(a) - rankOf(b));

/* ---- Allowances without a limit, and whole collections (D2, D3 of the decision's plan) ---- */

/** What an allowance without a limit reaches now: 「1,250 USDC」; 「USDC 全部」 where that is 0 or not known. 'nameless': of a token that nobody can name. */
function reached(token: Named | 'nameless' | null, held: Held): string {
  if (!token) return '…';
  if (token === 'nameless') return tl('未登録のトークン 全部');
  if (token.posing) return nameText(token);
  if (held === undefined) return `… ${nameText(token)}`;
  return held ? tokenText(token, held) : tl('{symbol} 全部', { symbol: nameText(token) });
}

/** The title of one; `token` null while its name is being read. */
export const allowanceTitle = (token: Named | 'nameless' | null, held: Held, signed: boolean, b: Strong): Title =>
  signed ? tr('あなたの\n{strong}\nの引き出し権限を与える\n署名をしますか？', { strong: b(reached(token, held)) }) : tr('あなたの\n{strong}\nの送金許可を相手に与えますか？', { strong: b(reached(token, held)) });

export type Grant = {
  /** What its token is called; null while that is being read. */
  token: Named | null;
  held: Held;
  /** By a transaction to the token itself; through Permit2; by a signature, and one that can be used a single time. */
  by?: 'permit2' | 'signature' | 'once';
  /** It ends on a day within a year (Permit2's do). */
  ends?: boolean;
};

/** The box of one: that all of it can be taken, whenever, and what comes in later too. By a signature: in the words that the owner has for every signature that lets tokens be taken (D27 of 2026-12-25). */
export function allowanceBox({ token, held: read, by, ends }: Grant): string[] {
  const [symbol, held] = token?.posing ? [null, null] : [token && nameText(token), read];
  const once = by === 'once';
  const signed = once || by === 'signature';
  const may = once
    ? tl('相手は、この署名を使って 1 回だけ、全部を引き出すことができるようになります。')
    : signed
      ? ends
        ? tl('相手は、この署名を使って、許可が終わる日まで全部を引き出すことができるようになります。')
        : tl('相手は、この署名を使って、いつでも全部を引き出すことができるようになります。')
      : by === 'permit2'
        ? ends
          ? tl('Permit2 に前に出した許可を使って、この相手が、許可が終わる日まで全部を動かせるようになります。')
          : tl('Permit2 に前に出した許可を使って、この相手が、いつでも全部を動かせるようになります。')
        : tl('この相手が、いつでも全部を動かせるようになります。');
  const later = once
    ? symbol
      ? tl('その時までに入る {symbol} も同じです。', { symbol })
      : tl('その時までに入る分も同じです。')
    : symbol
      ? tl('これから入る {symbol} も同じです。', { symbol })
      : tl('これから入る分も同じです。');
  const doubt = signed ? [tl('よく知らないサイトなら、ことわってください。')] : [];
  const unknown = tl('今の残高は分かりません。');
  if (held === null) return by === 'permit2' ? [may, later, unknown] : [unknown, may, later, ...doubt];
  if (held === 0n && symbol) {
    if (!by) return [tl('今の残高は 0 {symbol} ですが、これから入る {symbol} は、この相手がいつでも全部動かせるようになります。', { symbol })];
    return [may, once ? tl('今の残高は 0 {symbol} ですが、その時までに入る {symbol} も同じです。', { symbol }) : tl('今の残高は 0 {symbol} ですが、これから入る {symbol} も同じです。', { symbol }), ...doubt];
  }
  return [may, later, ...doubt];
}

/** One that stands beside something else, in a list or a sentence: 「USDC を全部（今は 1,250）」. */
export function allInList(token: Named, held: Held): string {
  const symbol = nameText(token);
  if (held === null || token.posing) return tl('{symbol} を全部（今の残高は分かりません）', { symbol });
  if (held === 0n) return tl('{symbol} を全部（今は 0、これから入る分も）', { symbol });
  return tl('{symbol} を全部（今は {amount}）', { symbol, amount: held === undefined ? '…' : numberText({ ...token, amount: held }) });
}

/** A token that is let go, by its name where the sheet can tell it; `unread`: its contract was asked, and did not say. */
export type Let = { token: Named | null; unread?: boolean; held: Held };

/**
 * The line on several tokens that are let go without a limit, by one signature or one call: each with what the owner has of
 * it now. Of those the wallet knows, and then of the others, first the ones the owner has, and last those they have none of:
 * a site chooses their order, and can put any number of these before the one that matters. `signed`: by a signature, 'once'
 * one that can be used a single time.
 */
export function allOfThese(list: readonly Let[], signed?: true | 'once'): string {
  // Those without a name are counted: the same words over and over tell nothing.
  const groups = new Map<string, Let[]>();
  const state = (held: Held) => (held === 0n ? '0' : held === undefined ? '…' : '?');
  const none = ({ held }: Let) => (held === 0n ? 2 : held ? 0 : 1);
  for (const [i, x] of [...list].sort((a, b) => rankOf(a) - rankOf(b) || none(a) - none(b)).entries()) {
    const key = x.token ? `${i}` : `${!!x.unread} ${state(x.held)}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  const words = [...groups.values()].map((same) => {
    const [{ token, unread, held: read }] = same;
    const [n, held] = [same.length, token?.posing ? null : read];
    if (token && held !== null && held !== 0n) return reached(token, held);
    const name = token ? nameText(token) : unread ? (n > 1 ? tl('読めないトークン {n} 種類', { n }) : tl('読めないトークン')) : n > 1 ? tl('未登録のトークン {n} 種類', { n }) : tl('未登録のトークン');
    return held === 0n ? tl('{token}（今は 0）', { token: name }) : held === undefined ? `${name} …` : tl('{token}（残高は分かりません）', { token: name });
  });
  const all = { list: joined(words) };
  if (!signed) return tl('全部を動かせるようになる：{list}。これから入る分も同じです。', all);
  return signed === 'once' ? tl('全部を引き出せるようになる：{list}。その時までに入る分も同じです。', all) : tl('全部を引き出せるようになる：{list}。これから入る分も同じです。', all);
}

/** One whose amount the sheet cannot tell, in a list. */
const notTold = (name: string): string => tl('{token}（いくらかは分かりません）', { token: name });
/** Allowances with a limit in a list: 「100 USDC」, and one without beside them. Of one that poses as another the sheet tells no amount, and says so. */
export const letText = (token: Named, amount: bigint | null, held: Held): string =>
  amount === null ? allInList(token, held) : token.posing ? notTold(nameText(token)) : `${formatAmount(amount, token.decimals, 6)} ${nameText(token)}`;

/** The title of a whole collection that is handed over. */
export const collectionTitle = (count: Held, b: Strong): Title =>
  tr('あなたの\n{strong}\nを動かす許可を相手に与えますか？', { strong: b(count === undefined ? nftText(null) : count ? nftText(count) : tl('NFT 全部')) });

/** The box of one. */
export function collectionBox(count: Held): string[] {
  if (count === null) return [tl('今いくつ持っているかは分かりません。'), tl('この相手が、このコレクションの NFT を、いつでも全部動かせるようになります。これから入る分も同じです。')];
  if (count === 0n) return [tl('このコレクションの NFT は今は持っていませんが、これから入る分は、この相手がいつでも全部動かせるようになります。')];
  return [tl('この相手が、いつでも全部を動かせるようになります。'), tl('これから入る、このコレクションの NFT も同じです。')];
}

/** One in a sentence: 「今は 3 個」. */
export const countText = (count: Held): string =>
  count === null
    ? tl('今いくつかは分かりません')
    : count === 0n
      ? tl('今は 0 個、これから入る分も')
      : count === undefined
        ? tl('今は {n} 個', { n: '…' })
        : count >= HUGE
          ? tl('とても大きな数')
          : tl('今は {n} 個', { n: count < 1000n ? count : groupThousands(count.toString()) });

/* ---- Lasting rights (the owner's decision D7 of 2026-12-24; D4 of the plan) ---- */

/** What was read of what a right puts at stake. */
export type RightRead = {
  deposits: Deposits | undefined;
  /** The token that a debt token lends, in whose units its limit is. */
  lent: Named | null | undefined;
  /** The tokens the call itself names, with the most that may be taken of each (null: no limit). */
  takes: readonly (Let & { upTo: bigint | null })[];
};

/** Who gets the right, as the block with their address is headed. */
export const partyLabel = (r: Right): string => (r.kind === 'rewards' ? tl('新しい受け取り先') : r.kind === 'entrust' ? tl('任せる相手') : r.over ? tl('渡す相手') : tl('使えるようになる相手'));

/** What is there now, as far as it is to be told: a limit in units the app does not know leaves nothing to say of it. */
type There = { amounts: readonly Amount[]; wallet: readonly Amount[]; walletLater: boolean; unnamed: number };
const NONE: There = { amounts: [], wallet: [], walletLater: false, unnamed: 0 };
/** undefined while it is read, null when it is not known. */
function thereNow(r: Right, { deposits }: RightRead): There | null | undefined {
  if (r.kind !== 'borrow' && typeof r.upTo === 'bigint') return null;
  if (deposits === undefined) return undefined;
  return deposits.kind === 'known' ? { ...NONE, ...deposits, wallet: deposits.wallet ?? [], walletLater: !!deposits.walletLater } : null;
}

/** The most that may be borrowed: an amount, 'some' where its units are not known, null without a limit; undefined while its token is read. */
function limitOf(r: Right, { lent }: RightRead): Amount | 'some' | null | undefined {
  if (typeof r.upTo !== 'bigint') return null;
  if (r.read !== 'aave-debt') return 'some';
  return lent === undefined ? undefined : lent ? { ...lent, amount: r.upTo } : 'some';
}
/** Whether the limit of a right can be told: not where the units are not known, or a token has no name of its own. One without a limit has none to tell. */
export const canTellLimit = (r: Right, read: RightRead): boolean => limitOf(r, read) !== 'some' && read.takes.every((x) => x.upTo === null || isTold(x));
const upToText = (a: Amount): string => tl('{amount} {symbol} まで', { amount: numberText(a), symbol: nameText(a) });
const mayBorrow = (a: Amount): string => tl('借りられるのは {amount} {symbol} までです。', { amount: numberText(a), symbol: nameText(a) });

/** A single token let go without a limit, by a call that names it: an allowance like any other. */
const oneWithoutLimit = (r: RightRead) => (r.takes.length === 1 && r.takes[0].upTo === null ? r.takes[0] : null);
/** A token that the call names, with the most that may be taken of it: by a name the sheet has read, or that how much is not known. */
type Take = RightRead['takes'][number];
const isTold = (x: Take): boolean => !!x.token && !x.token.posing;
const takeText = (x: Take): string => {
  if (x.upTo === null) return x.token ? allInList(x.token, x.held) : allInList({ symbol: tl('未登録のトークン'), decimals: 0 }, x.held ? null : x.held);
  return x.token && !x.token.posing ? amountText({ ...x.token, amount: x.upTo }) : notTold(x.token ? nameText(x.token) : tl('未登録のトークン'));
};

/** Whether the title holds all the tokens that a call names, each with its limit: two at most, or a single one by its name alone. */
const allLimited = ({ takes }: RightRead): boolean => takes.every((x) => x.upTo !== null) && (takes.length === 1 || (takes.length === 2 && takes.every(isTold)));

export function rightTitle(r: Right, read: RightRead, b: Strong): Title {
  if (r.kind === 'rewards') return tr('{strong}\nを変えますか？', { strong: b(tl('報酬の受け取り先')) });
  if (r.allowed) {
    const one = oneWithoutLimit(read);
    if (one) return allowanceTitle(one.token ?? 'nameless', one.held, false, b);
    if (read.takes.length) {
      const [first] = read.takes;
      const strong = !allLimited(read) ? tl('{n} 種類のトークン', { n: read.takes.length }) : isTold(first) ? headOf(each(read.takes.map(takeText))).text : first.token ? nameText(first.token) : tl('未登録のトークン');
      return tr('あなたの\n{strong}\nの送金許可を相手に与えますか？', { strong: b(strong) });
    }
    return tr('前に許可を出した\n{strong}\nを動かす許可を相手に与えますか？', { strong: b(tl('トークンや NFT')) });
  }
  const now = thereNow(r, read);
  const held = now === undefined ? '…' : now?.amounts.length ? headOf(each(now.amounts.map(amountText))).text : null;
  if (r.kind === 'entrust') return held ? tr('預けてある\n{strong}\nを相手に任せますか？', { strong: b(held) }) : tr('{strong}\nを相手に任せますか？', { strong: b(tl('預けてある分')) });
  if (r.kind === 'borrow') {
    const limit = limitOf(r, read);
    if (limit && limit !== 'some') return tr('あなたの担保で\n{strong}\n借りる許可を相手に与えますか？', { strong: b(upToText(limit)) });
    const most = limit === undefined ? '…' : limit === 'some' ? null : held;
    return tr('あなたの担保で\n{strong}\nを借りる許可を相手に与えますか？', { strong: b(most ?? tl('お金やトークン')) });
  }
  const strong = b(held ?? tl('お金やトークン'));
  if (isLost(r)) return tr('預けてある\n{strong}\nを捨てますか？', { strong });
  return r.over ? tr('預けてある\n{strong}\nを相手に渡しますか？', { strong }) : tr('預けてある\n{strong}\nの引き出し許可を相手に与えますか？', { strong });
}

/** What lies there beyond the two amounts that the title holds. */
export function rightRows(r: Right, read: RightRead): Row[] {
  const now = r.allowed || r.kind === 'rewards' || (r.kind === 'borrow' && limitOf(r, read) !== null) ? null : thereNow(r, read);
  const rest = now ? headOf(each(now.amounts.map(amountText))).rest : null;
  return rest ? [{ label: r.kind === 'borrow' ? tl('ほかに借りられる額') : tl('ほかに預けてある額'), value: rest }] : [];
}

/** What of the owner's own wallet comes under the right: Compound III's reaches what the market may take from there. */
function walletToo(now: There): string[] {
  const later = now.walletLater ? [tl('これから入る分も同じです。')] : [];
  if (now.wallet.length) return [tl('ウォレットにある {amounts} も、この相手が動かせるようになります。', { amounts: amountsText(now.wallet) }), ...later];
  return now.walletLater ? [tl('これからウォレットに入るトークンも、この相手が動かせることがあります。')] : [];
}
/** Said where the wallet was not read, of a service that reaches it: by the flag of its right, or as a market of Compound III. */
const walletUnread = (r: Right, now: There | null | undefined): string[] =>
  r.wallet || (now === null && r.read === 'comet') ? [tl('このサービスに送金を許可してあるトークンは、ウォレットの中の分も、この相手が動かせるようになります。')] : [];

const deposited = (now: There): string => tl('預けてあるのは {amounts} です。', { amounts: amountsText(now.amounts) });
const NOTHING_THERE = () => tl('今は、そこに何も預けていません。');
const HOW_MUCH_THERE = () => tl('いくら預けてあるかは分かりません。');
const LATER_THERE = () => tl('これから預ける分も同じです。');
/** It was read, and there is nothing: what cannot be named is something. */
const isEmpty = (now: There | null | undefined): boolean => !!now && !now.amounts.length && !now.unnamed;

/**
 * What the box says of a right: its sentences, and lines of their own after them. `titled`: the title says how much
 * (rightTitle); else the sentences do, as of a right that is given on another network.
 */
export function rightWords(r: Right, read: RightRead, titled = true): { box: string[]; lines: string[] } {
  const now = thereNow(r, read);
  const unnamed = !r.allowed && r.kind !== 'rewards' && now?.unnamed ? [now.amounts.length || now.wallet.length ? tl('名前を読めないものも {n} 種類あります。', { n: now.unnamed }) : tl('名前を読めないものが {n} 種類あります。', { n: now.unnamed })] : [];
  const { box, lines = [] } = kindWords(r, read, now, titled);
  return { box: [...box, ...walletUnread(r, now), ...(r.key ? [tl('相手は鍵で指定されていて、だれなのかは分かりません。')] : [])], lines: [...lines, ...unnamed] };
}

function kindWords(r: Right, read: RightRead, now: There | null | undefined, titled: boolean): { box: string[]; lines?: string[] } {
  if (r.kind === 'rewards') return { box: [tl('これからの報酬が、この相手に届くようになります。もうたまっている分も届くことがあります。報酬の額は分かりません。')] };
  if (r.allowed) return allowedWords(read, titled);
  if (r.kind === 'borrow') return { box: borrowWords(limitOf(r, read), now, titled) };
  const amounts = now?.amounts.length && !titled ? [deposited(now)] : [];
  if (r.kind === 'entrust') {
    const acts = [tl('この相手が、あなたの代わりに動かせるようになります。'), tl('相手のしたことで、預けた分が減ったり、なくなったりすることがあります。')];
    return { box: [...amounts, ...acts, ...(now === null ? [HOW_MUCH_THERE()] : isEmpty(now) ? [LATER_THERE(), NOTHING_THERE()] : [])] };
  }
  if (r.over) {
    const gone = isLost(r) ? tl('だれのものでもなくなり、もうだれも引き出せません。') : tl('この相手が全部を引き出せるようになり、あなたは引き出せなくなります。');
    return { box: [...(now === null ? [HOW_MUCH_THERE()] : isEmpty(now) ? [NOTHING_THERE()] : amounts), gone, ...(isEmpty(now) ? [LATER_THERE()] : [])] };
  }
  if (typeof r.upTo === 'bigint') return { box: [tl('この相手が、決められた量まで、いつでも引き出せるようになります。その量と、いくら預けてあるかは、このアプリでは読めません。')] };
  if (now && isEmpty(now)) {
    if (!now.wallet.length) return { box: [NOTHING_THERE(), tl('これから預ける分は、この相手がいつでも全部引き出せるようになります。'), ...walletToo(now)] };
    const wallet = tl('今は、そこに何も預けていませんが、ウォレットにある {amounts} を、この相手がいつでも動かせるようになります。', { amounts: amountsText(now.wallet) });
    return { box: [wallet, ...(now.walletLater ? [tl('これから入る分も同じです。')] : []), LATER_THERE()] };
  }
  return { box: [...(now === null ? [HOW_MUCH_THERE()] : amounts), tl('この相手が、いつでも全部を引き出せるようになります。'), LATER_THERE(), ...(now ? walletToo(now) : [])] };
}

/** Of what the owner has let a contract move: everything it may, or the tokens that the call names. */
function allowedWords(read: RightRead, titled: boolean): { box: string[]; lines?: string[] } {
  const { takes } = read;
  if (!takes.length) return { box: [tl('このコントラクトが動かせるあなたのトークンや NFT を、この相手も、いつでも動かせるようになります。いくらになるかは分かりません。')] };
  const one = oneWithoutLimit(read);
  if (one && titled) return { box: allowanceBox({ token: one.token, held: one.token ? one.held : null }) };
  const open = takes.filter((x) => x.upTo === null);
  const limited = takes.filter((x) => x.upTo !== null);
  // (Of a single one, that the sheet cannot tell how much.)
  if (titled && allLimited(read) && !isTold(takes[0])) return { box: [tl('いくらかは分かりません。'), tl('この相手が、いつでも動かせるようになります。')] };
  const upTo = limited.length && !(titled && allLimited(read)) ? [tl('使えるようになる量：{amounts}', { amounts: joined(limited.map(takeText)) })] : [];
  return { box: [open.length ? tl('この相手が、いつでも動かせるようになります。') : tl('この相手が、その量まで、いつでも動かせるようになります。')], lines: [...(open.length ? [allOfThese(open)] : []), ...upTo] };
}

function borrowWords(limit: ReturnType<typeof limitOf>, now: There | null | undefined, titled: boolean): string[] {
  const owed = tl('借りたお金は相手に渡り、返すのはあなたです。');
  if (limit === 'some') return [tl('この相手が、決められた量まで、いつでも借りられるようになります。その量は、このアプリでは読めません。'), owed];
  if (limit) return [...(titled ? [] : [mayBorrow(limit)]), tl('この相手が、いつでも借りられるようになります。'), owed];
  if (limit === null && isEmpty(now)) return [tl('今は、あなたの担保で借りられる額はありませんが、担保を預けると、この相手がいつでも限度いっぱいまで借りられるようになります。'), owed];
  return [
    ...(limit === null && now === null ? [HOW_MUCH_LENT()] : now?.amounts.length && !titled ? [tl('今借りられるのは {amounts} です。', { amounts: amountsText(now.amounts) })] : []),
    tl('この相手が、いつでも限度いっぱいまで借りられるようになります。'),
    owed,
    tl('担保が増えると、借りられる額も増えます。'),
  ];
}

/** Said of a loan where neither its limit nor what may be borrowed now is known. */
export const HOW_MUCH_LENT = () => tl('いくら借りられるかは分かりません。');

/** What a right says of how much, for a line of its own or a sentence that holds it. */
function howMuch(r: Right, read: RightRead): { now: There | null | undefined; limit: ReturnType<typeof limitOf> } {
  return { now: thereNow(r, read), limit: r.kind === 'borrow' ? limitOf(r, read) : null };
}

/** A right in a multicall that another call of it leads: that it is given too, and what lies there. Whom it goes to is whole on the sheet. */
export function rightBeside(r: Right, read: RightRead): string[] {
  const { now, limit } = howMuch(r, read);
  if (r.kind === 'rewards') return [tl('報酬の受け取り先も変わります。'), tl('報酬の額は分かりません。')];
  if (r.allowed) {
    if (!read.takes.length) return [tl('前に許可を出したトークンや NFT を動かせる許可も出ます。'), tl('いくらになるかは分かりません。')];
    return [tl('使えるようになる量：{amounts}', { amounts: joined(read.takes.map(takeText)) })];
  }
  if (r.kind === 'borrow') {
    const most =
      limit === undefined
        ? ''
        : limit && limit !== 'some'
          ? mayBorrow(limit)
          : limit || now === null
            ? HOW_MUCH_LENT()
            : isEmpty(now)
              ? tl('今は、借りられる額はありません。')
              : now?.amounts.length
                ? tl('今借りられるのは {amounts} です。', { amounts: amountsText(now.amounts) })
                : '';
    return [tl('あなたの担保で借りる許可も出ます。'), most, ...(limit === null ? [tl('担保が増えると、借りられる額も増えます。')] : [])];
  }
  const what =
    r.kind === 'entrust'
      ? tl('預けてある分を相手に任せる許可も出ます。')
      : isLost(r)
        ? tl('預けてある分を捨てる操作も入っています。だれのものでもなくなり、もうだれも引き出せません。')
        : r.over
          ? tl('預けてある分は相手に渡り、あなたは引き出せなくなります。')
          : tl('預けてある分を動かせる許可も出ます。');
  return [what, ...(isEmpty(now) ? [LATER_THERE(), NOTHING_THERE()] : [now === null ? HOW_MUCH_THERE() : now?.amounts.length ? deposited(now) : '']), ...(now ? walletToo(now) : []), ...walletUnread(r, now)];
}

/** A right in one line, `who` gets it by their ends: of a call that someone else carries out. 「など」: what lies in the wallet is within reach as well. */
export function rightInLine(r: Right, read: RightRead, who: string): string {
  const { now, limit } = howMuch(r, read);
  if (r.kind === 'rewards') return tl('報酬の受け取り先を、{who} に変える（報酬の額は分かりません）', { who });
  if (r.allowed) {
    const upTo = (x: Take) => (x.token && !x.token.posing && x.upTo !== null ? upToText({ ...x.token, amount: x.upTo }) : takeText(x));
    return read.takes.length ? tl('{what}、{spender} が使えるようにする', { what: joined(read.takes.map(upTo)), spender: who }) : tl('前に許可を出したトークンや NFT（いくらかは分かりません）を、{who} がいつでも動かせるようにする', { who });
  }
  const some = now?.amounts.length ? amountsText(now.amounts) : null;
  if (r.kind === 'borrow') {
    const most = limit === undefined ? '…' : limit && limit !== 'some' ? upToText(limit) : limit || now === null ? tl('いくらかは分かりません') : isEmpty(now) ? tl('今は 0、担保を預けると増えます') : some ? tl('今は {amount}', { amount: some }) : '…';
    return tl('あなたの担保で、{who} がいつでも借りられるようにする（{amount}）', { who, amount: most });
  }
  const wallet = now?.wallet.length ? tl('ウォレットにある {amounts}', { amounts: amountsText(now.wallet) }) : null;
  const there = some ?? (isEmpty(now) ? (wallet ? null : tl('今は 0、これから預ける分も')) : now === undefined ? '…' : tl('いくらかは分かりません'));
  const amount = joined([there, wallet].filter((x) => x !== null));
  if (isLost(r)) return tl('預けてある分（{amount}）を捨てる（もうだれも引き出せなくなる）', { amount });
  if (r.wallet || r.read === 'comet') {
    if (r.kind === 'entrust') return tl('預けてある分など（{amount}）を、{who} に任せる', { amount, who });
    return r.over ? tl('預けてある分など（{amount}）を、{who} に渡す', { amount, who }) : tl('預けてある分など（{amount}）を、{who} がいつでも引き出せるようにする', { amount, who });
  }
  if (r.kind === 'entrust') return tl('預けてある分（{amount}）を、{who} に任せる', { amount, who });
  return r.over ? tl('預けてある分（{amount}）を、{who} に渡す', { amount, who }) : tl('預けてある分（{amount}）を、{who} がいつでも引き出せるようにする', { amount, who });
}

/** The amounts of what was read of a right: くわしく見る has the digits of those the sheet calls very large. */
export const rightAmounts = (r: Right, read: RightRead): Amount[] => {
  const { now, limit } = howMuch(r, read);
  if (r.allowed) return read.takes.flatMap((x) => (x.token && !x.token.posing && x.upTo !== null ? [{ ...x.token, amount: x.upTo }] : []));
  return limit && limit !== 'some' ? [limit] : r.kind === 'rewards' ? [] : [...(now?.amounts ?? []), ...(now?.wallet ?? [])];
};

/* ---- What trying it showed (D1 of the plan) ---- */

type Seen = Extract<Trial, { kind: 'seen' }>;

/** What the sheet says of what a request takes, from the request's own data: what was tried stands beside it, and does not say it again. */
export type Says = {
  /** The coin sent along. */
  coin: bigint;
  /** How much of which tokens, each token once. Not "all of it": how much that is, only the trial can say. */
  tokens: readonly { token: Address; amount: bigint }[];
  /** How many NFTs of which collections, each collection once. */
  nfts: readonly NftFlow[];
  /** What comes back for them. */
  back: readonly { token: Address; amount: bigint }[];
  /** Of `tokens`, what is taken out of a deposit for somebody else, in the units of `decimals`: the receipt for it goes too, as much of it. */
  deposit: readonly { token: Address; amount: bigint; decimals: number }[];
  /** Nothing is left out: all that goes is named, with its amount, by a call to a contract that the app knows by its address. */
  all: boolean;
};

const same = (a: Address | null, b: Address | null): boolean => a?.toLowerCase() === b?.toLowerCase();
const count = (list: readonly { count: bigint }[]): bigint => list.reduce((all, x) => all + x.count, 0n);
/**
 * From here up a collection's count is no number of pieces: an ERC-1155's can be an amount with decimals that nothing
 * tells (the shares of a bet at Polymarket move by the million: core/chain/trial.ts). Said as a token that is not read.
 */
const NO_PIECES = 10_000n;
const isAmount = (x: NftFlow): boolean => x.count >= NO_PIECES;
const pieces = (list: readonly NftFlow[]): bigint => count(list.filter((x) => !isAmount(x)));
/** The others of a trial's collections, as tokens without a name or decimals. */
const unreadOf = (list: readonly NftFlow[]): Flow[] => list.filter(isAmount).map((x) => ({ token: x.token, symbol: null, decimals: null, amount: x.count, listed: false }));
/** What a token calls itself and its amount in those units; null when the one or the other was not read. */
const amountOf = (f: Flow): Amount | null => (f.symbol !== null && f.decimals !== null ? { symbol: f.symbol, decimals: f.decimals, amount: f.amount, ...(f.listed ? null : { stranger: true }) } : null);
/** As much of the same, but for a few of its smallest units: some tokens count in shares of their own, and lose one on the way. */
const isAsMuch = (a: bigint, b: bigint): boolean => a - b <= 10n && b - a <= 10n;
const namesAny = (says: Says): boolean => says.coin > 0n || says.tokens.length > 0 || says.nfts.length > 0;
const leavesAny = (t: Seen): boolean => t.out.length + t.nftsOut.length > 0;
const comesAny = (t: Seen): boolean => t.in.length + t.nftsIn.length > 0;
const owesMore = (t: Seen): boolean => !!t.owed?.length;
/**
 * Whether something only comes in, and nothing goes for it but a speck: that is what a loan in the owner's name looks like
 * at a service that keeps no token of its debts (Compound III, Morpho: core/chain/trial.ts).
 */
const onlyComes = (t: Seen): boolean => t.in.length > 0 && !t.nftsOut.length && t.out.every((f) => f.decimals !== null && isSpeck({ amount: f.amount, decimals: f.decimals }));
/** The title says what was tried: not where the box names amounts, which would be there twice. */
const isTitled = (place: Place, says: Says): boolean => place === 'title' && !says.tokens.length && !says.nfts.length;

/**
 * Tokens that the wallet does not know. What one is called is its own say: one with the name of a token the wallet knows
 * is said to be another, and has no amount. `named`: with what they say of themselves, for what leaves; what comes in is
 * no gain to be shown. The same words stand once, with how many they are.
 */
function strangers(flows: readonly Flow[], named: boolean): Item[] {
  const saysSo = specksLast(flows.filter((f) => named && !f.posing && amountOf(f)));
  const words = (f: Flow, n: number): string => {
    if (f.posing && f.symbol !== null) return n > 1 ? tl('「{symbol}」と名乗る別のトークン {n} 種類', { symbol: f.symbol.replace(/[「」]/g, ''), n }) : poserText(f.symbol);
    if (named) return n > 1 ? tl('読めないトークン {n} 種類', { n }) : tl('読めないトークン');
    return n > 1 ? tl('未登録のトークン {n} 種類', { n }) : tl('未登録のトークン');
  };
  const groups = new Map<string, Flow[]>();
  for (const f of flows.filter((x) => !saysSo.includes(x))) groups.set(words(f, 1), [...(groups.get(words(f, 1)) ?? []), f]);
  return [...each(saysSo.map((f) => amountText(amountOf(f)!))), ...[...groups.values()].map((g) => ({ text: words(g[0], g.length), kinds: g.length }))];
}

/**
 * A token the wallet does not know that says nothing new: the receipt for a deposit of which the sheet names already what
 * is taken out is the same money in other words, as much of it (Aave's). Any other can be taken beside it, by any
 * contract; and where the token that is named leaves the wallet itself, it comes out of no deposit.
 */
const isReceipt = (f: Flow, seen: Seen, says: Says): boolean =>
  !f.listed && !f.posing && says.deposit.some((x) => x.decimals === f.decimals && isAsMuch(x.amount, f.amount) && !seen.out.some((y) => same(y.token, x.token)));

/**
 * What leaves, by the trial, and the sheet does not say: the coin and the tokens the wallet knows, NFTs, specks of the
 * former, and then the others. In a title the whole of it; below one only what is more than the sheet says already, so that
 * the two together are the truth. (The trial's coin is rounded to a gwei: what makes no difference to the words is none.)
 */
function leaving(seen: Seen, says: Says, coin: Named, titled: boolean): { known: Item[]; others: Item[] } {
  const told = (token: Address | null): bigint => (titled ? 0n : token === null ? says.coin : (says.tokens.find((x) => same(x.token, token))?.amount ?? 0n));
  // (The coin sent along is in a trial's answer whatever comes back of it. A title that lost it would be untrue.)
  const sent: Flow[] = titled && says.coin > 0n && !seen.out.some((f) => f.token === null) ? [{ ...coin, token: null, amount: says.coin, listed: true }] : [];
  const flows = [...sent, ...seen.out].flatMap((f): Flow[] => {
    const [before, all] = [told(f.token), amountOf(f)];
    if (f.amount <= before || isReceipt(f, seen, says)) return [];
    return before > 0n && all && amountText(all) === amountText({ ...all, amount: before }) ? [] : [{ ...f, amount: f.amount - before }];
  });
  const gone = seen.nftsOut.flatMap((x): NftFlow[] => {
    const more = x.count - (titled ? 0n : count(says.nfts.filter((y) => same(y.token, x.token))));
    return more > 0n ? [{ ...x, count: more }] : [];
  });
  const nfts = pieces(gone);
  const listed = flows.filter((f) => f.listed).map((f) => amountOf(f));
  const words = (specks: boolean) => listed.filter((a) => (a !== null && isSpeck(a)) === specks).map((a) => (a ? amountText(a) : tl('読めないトークン')));
  return { known: each([...words(false), ...(nfts > 0n ? [nftText(nfts)] : []), ...words(true)]), others: strangers([...flows.filter((f) => !f.listed), ...unreadOf(gone)], true) };
}

/**
 * What is borrowed in the owner's name: what of it comes in (`into`), as one amount with the debt it makes; and the rest,
 * which goes to somebody else, or nobody knows how much it is.
 */
function borrowed(seen: Seen): { into: Flow[]; rest: Flow[] } {
  const into: Flow[] = [];
  const rest = (seen.owed ?? []).filter((f) => {
    const here = f.listed ? seen.in.find((x) => !into.includes(x) && same(x.token, f.token) && isAsMuch(x.amount, f.amount)) : undefined;
    if (here) into.push(here);
    return !here;
  });
  return { into, rest };
}

/** What comes in, but for what is `lent`: by name and amount only of tokens the wallet knows. What the sheet says already that it brings is not said again, unless it brought less. */
function coming(seen: Seen, says: Says, lent: readonly Flow[]): Item[] {
  const flows = seen.in.filter((f) => !lent.includes(f));
  const listed = flows.filter((f) => f.listed && !says.back.some((x) => same(x.token, f.token) && f.amount >= x.amount));
  const nfts = pieces(seen.nftsIn);
  return [...each([...listed.flatMap((f) => amountOf(f) ?? []).map(amountText), ...(nfts > 0n ? [nftText(nfts)] : [])]), ...strangers([...flows.filter((f) => !f.listed), ...unreadOf(seen.nftsIn)], false)];
}

/** The title's strong part where the trial says it, null where the title stays as it is; the rows below the addresses; and what goes out by them besides what the title has (`rest`). */
export function trialWords(trial: Trial | null | undefined, says: Says, coin: Named, place: Place): { title: string | null; rows: Row[]; rest: string | null } {
  const titled = isTitled(place, says);
  const beside = titled ? false : place === 'own' || namesAny(says);
  const outLabel = beside ? tl('ほかに出ていく見込み') : tl('出ていく見込み');
  if (trial === null) return { title: null, rows: place === 'own' ? [] : [{ label: outLabel, value: tl('調べています…') }], rest: null };
  if (trial?.kind !== 'seen') return { title: null, rows: [], rest: null };
  const { known, others } = leaving(trial, says, coin, titled);
  const rows: Row[] = [];
  let title: string | null = null;
  let rest: string | null = null;
  if (titled) {
    const head = known.length ? headOf(known, others) : others.length ? headOf(others) : null;
    // Only the coin that is sent along: the title says that without a trial.
    if (head && (head.rest || head.text !== amountText({ ...coin, amount: says.coin }))) title = head.text;
    rest = head?.rest ?? null;
  } else if (known.length + others.length) rest = joined([...known, ...others].map((x) => x.text));
  if (rest) rows.push({ label: titled ? tl('ほかに出ていく見込み') : outLabel, value: rest });
  const { into, rest: owed } = borrowed(trial);
  const loan = (flows: readonly Flow[]) => joined([...new Set(flows.map((f) => (f.listed ? amountText(amountOf(f)!) : notTold(tl('未登録のトークン')))))]);
  if (into.length) rows.push({ label: tl('借りて入ってくる見込み'), value: loan(into) });
  if (owed.length) rows.push({ label: tl('借りる見込み'), value: loan(owed) });
  const comes = coming(trial, says, into);
  if (comes.length) rows.push({ label: tl('入ってくる見込み'), value: joined(comes.map((x) => x.text)) });
  else if (place !== 'own' && leavesAny(trial) && !comesAny(trial) && !trial.more) rows.push({ label: tl('入ってくる見込み'), value: tl('なし') });
  return { title, rows, rest };
}

/**
 * What the box says of the trial: `instead`, in place of 「中身をすべては読み解けない操作です。…」 on a sheet that is
 * blue; and lines of their own. It never makes a sheet less red: a contract can do one thing when it is tried and another
 * when it is sent, and nothing moving now may be a right to move it later. `mayBe`: a line says that it may be one of a
 * deposit, or a right, so that the box does not say it again of a multicall's calls that are not read (D3).
 */
export function trialBox(o: {
  trial: Trial | null | undefined;
  says: Says;
  place: Place;
  /** The sheet has the sentence for a call that is not read, to be replaced. */
  blue: boolean;
  /** The fee's row says that it would fail. */
  refused: boolean;
  /** A line of the sheet says already that how much cannot be read. */
  told: boolean;
  /** With a title of its own: a call in it besides the one the title speaks of is not read. */
  unread: boolean;
  /** It is a call to an exchange that the app reads: what comes in there is no loan. */
  exchange: boolean;
  /** The trial has a row on the sheet (trialWords). */
  rows: boolean;
}): { instead: string[] | null; lines: string[][]; mayBe?: true } {
  const { trial, says, place } = o;
  const named = namesAny(says);
  const TRIED = () => tl('送る前に試した結果です。よく知っているサイトのときだけ実行してください。');
  if (trial === null) return { instead: null, lines: [] };
  if (trial?.kind === 'seen') {
    const moved = leavesAny(trial) || comesAny(trial) || owesMore(trial);
    const others = () => tl('ほかのアドレスのあいだで、トークンが動きます。あなたが預けてある分のこともあります。');
    const lines: string[][] = trial.more ? [[named || moved || place === 'own' ? tl('ほかにも、額の分からないトークンが動きます。') : tl('額の分からないトークンが動きます。')]] : [];
    if (owesMore(trial)) lines.push([tl('あなたの名前でお金を借ります。返すのはあなたです。')]);
    else if (onlyComes(trial) && !o.exchange) lines.push([tl('入ってくる分は、あなたの名前での借り入れのこともあります。')]);
    if (place === 'own' || moved || trial.more) {
      if (trial.others) lines.push([others()]);
      // (Under a title that says what the data says, there is nothing of the trial to speak of unless a row or a line has it.)
      return { instead: o.blue && (place !== 'own' || o.rows || lines.length > 0) ? [TRIED()] : null, lines };
    }
    // Said of the wallet's balance alone: a trial does not see what lies at a service in the owner's name (a deposit or a
    // loan paid out to a stranger showed as nothing), so these words never say that nothing happens.
    if (o.blue) {
      return {
        instead: [
          trial.others
            ? tl('送る前に試したところ、あなたのウォレットの残高は動きませんでしたが、ほかのアドレスのあいだでトークンが動きました。あなたが預けてある分や、あなたの名前での借り入れのこともあります。よく知っているサイトのときだけ実行してください。')
            : tl('送る前に試したところ、あなたのウォレットの残高は動きませんでした。預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。よく知っているサイトのときだけ実行してください。'),
        ],
        lines,
      };
    }
    // (Beside a sentence that says what is paid to whom it would only take that back. That more moves than that is said.)
    if (named) {
      if (trial.others) lines.push([others()]);
      return { instead: null, lines };
    }
    lines.push([
      trial.others
        ? tl('送る前に試したところ、今は、あなたのウォレットの残高は動きませんでしたが、ほかのアドレスのあいだでトークンが動きました。あなたが預けてある分や、あなたの名前での借り入れのこともあります。')
        : tl('送る前に試したところ、今は、あなたのウォレットの残高は動きませんでした。預けてある分を動かす操作や、あとから動かせる許可を出す操作のこともあります。'),
    ]);
    return { instead: null, lines, mayBe: true };
  }
  const unknown = named || place === 'own' ? tl('ほかに何がいくら出ていくかは分かりません。') : tl('いくら出ていくかは分かりません。');
  if (place === 'own') return { instead: null, lines: o.unread && !o.told ? [[unknown]] : [] };
  const told = o.told || says.all;
  if (trial?.kind === 'fails' && !o.refused) {
    const fails = [tl('送る前に試したところ、失敗しました。送っても、手数料だけがかかることがあります。'), told ? '' : named ? tl('うまくいった時に、ほかに何がいくら出ていくかは分かりません。') : tl('うまくいった時に、いくら出ていくかは分かりません。')];
    return o.blue ? { instead: fails, lines: [] } : { instead: null, lines: [fails] };
  }
  return { instead: null, lines: told ? [] : [[unknown]] };
}

/**
 * What a site takes as its fee, as the row for it has it (the owner's decision D22 of 2026-12-25: it stands on every sheet of a
 * site's transaction): the share, with how much that is where trying the request showed it; that it takes none; or that the
 * app cannot tell (`fee` null). `over`: past 1 %, which is red. `asking`: the chain is still asked about the request, after
 * which the app may not be able to tell: "none" is not said before.
 */
export function siteFeeWords(fee: SiteFee | null, trial: Trial | null | undefined, asking = false): { text: string; over: boolean } {
  if (!fee) return { text: tl('分かりません'), over: false };
  if (!fee.share) return { text: asking ? tl('見積もっています') : tl('なし'), over: false };
  const share = shareText(fee.share);
  const much = trial?.kind === 'seen' ? (trial.fee ?? []).flatMap((f) => amountOf(f) ?? []) : [];
  return { text: much.length ? tl('約 {amounts}（{share}）', { amounts: amountsText(much), share }) : share, over: fee.share > FEE_SHARE_MAX };
}

/** What くわしく見る calls a token the wallet does not know, so that it is told which one on the sheet it is: by the name it has there, where that has one; else by which way it goes. */
function strangerLabels(seen: Seen): [Flow, string][] {
  const label = (flows: readonly Flow[], one: string, of: (index: number) => string): [Flow, string][] => {
    const unnamed = flows.filter((f) => !(seen.out.includes(f) && f.symbol !== null && (f.posing || f.decimals !== null)));
    return flows.map((f) => [f, !unnamed.includes(f) ? (f.posing ? poserText(f.symbol!) : tl('{symbol}（未登録のトークン）', { symbol: called({ symbol: f.symbol!, decimals: 0, stranger: true }) })) : unnamed.length > 1 ? of(unnamed.indexOf(f) + 1) : one]);
  };
  const [out, into, owed] = [seen.out, seen.in, seen.owed ?? []].map((flows) => flows.filter((f) => !f.listed));
  return [
    ...label(out, tl('出ていく未登録のトークン'), (index) => tl('出ていく未登録のトークン {index}', { index })),
    ...label(into, tl('入ってくる未登録のトークン'), (index) => tl('入ってくる未登録のトークン {index}', { index })),
    ...label(owed, tl('借りる未登録のトークン'), (index) => tl('借りる未登録のトークン {index}', { index })),
  ];
}

/**
 * What くわしく見る adds of a trial: every token the wallet does not know and every collection by its whole address,
 * with what the contract says of itself where the sheet does not; and all the digits of what the sheet calls very large.
 * `calls`: the contract that is called, whose address is in the details already. `collections`: those that are, too.
 */
export function trialLines(seen: Seen, says: Says, calls: Address, collections: readonly Address[]): [string, string][] {
  const digits = (f: Flow): string => (f.decimals === null || f.symbol === null ? f.amount.toString() : `${formatAmount(f.amount, f.decimals, f.decimals)}${f.posing ? '' : ` ${asCalled(f.symbol)}`}`);
  const others = strangerLabels(seen);
  const addressOf = (a: Address): string => (same(a, calls) ? tl('この操作で呼ぶコントラクト') : a);
  const all = [...seen.nftsOut, ...seen.nftsIn];
  return [
    ...others.map(([f, label]): [string, string] => {
      const amount = amountOf(f);
      // On the sheet already: what leaves, by name and amount, by the trial or by the request's own data. (Of two with one name, which is which only the amount tells.)
      const told = seen.out.includes(f) && amount !== null && !f.posing && !isHuge(amount) && (!isReceipt(f, seen, says) || says.tokens.some((x) => same(x.token, f.token) && x.amount === f.amount)) && others.filter(([, l]) => l === label).length === 1;
      const token = addressOf(f.token!);
      return [label, told ? token : tl('{token}\n量：{amount}', { token, amount: digits(f) })];
    }),
    ...[...new Set(all.map((x) => x.token))]
      .map((a): [string, string, string[]] => [a, addressOf(a), all.filter((x) => x.token === a && isAmount(x)).map((x) => x.count.toString())])
      // (One whose number is as it stands is told here alone, wherever its address is.)
      .filter(([a, , numbers]) => numbers.length > 0 || !collections.some((b) => same(a as Address, b)))
      .map(([, token, numbers]): [string, string] => [tl('コレクション'), numbers.length ? tl('{token}\n量：{amount}', { token, amount: numbers.join(tl('、')) }) : token]),
    ...exactLines([...seen.out, ...seen.in, ...borrowed(seen).rest].filter((f) => f.listed).flatMap((f) => amountOf(f) ?? [])),
  ];
}
