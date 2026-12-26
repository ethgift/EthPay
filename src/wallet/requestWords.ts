import type { Decoded } from '@/core/decode/decode';
import { signInSite } from '@/core/decode/siteWords';
import { asCalled } from '@/core/deposits';
import { formatAmount } from '@/core/tokens/amount';
import { t as tl } from '@/i18n';

import type { Named } from './atStake';

/**
 * Words that the request sheet (components/browser/amountWords.ts, RequestSheet.tsx) and the question after its swipe
 * (requestFlow.ts) share: how much of a token, and which NFTs. The question must not have another word for what the sheet
 * has just said (the owner's decision D8 of 2026-12-24).
 */

/** How much of a token, with what is known of its name. */
export type Amount = Named & { amount: bigint };

/**
 * From here up (whole ones of a token) no digits: the balance of a token that anyone can make may have 78 of them, and a
 * title with those is not read by anybody. Never a smaller number in their place; くわしく見る has them all.
 */
export const HUGE = 10n ** 15n;
export const isHuge = (a: Amount): boolean => a.amount / 10n ** BigInt(a.decimals) >= HUGE;

/** A token's name as it stands in a sentence: one that the wallet does not know has chosen it itself. */
export const called = (token: Named): string => (token.stranger ? asCalled(token.symbol) : token.symbol);
/**
 * What stands for a token in a sentence: what it is called, and of one that calls itself like one the wallet knows that it
 * is another. No amount then: that is what its contract makes up, and beside that name it would be read as the real one's.
 */
export const nameText = (token: Named): string => (token.posing ? poserText(token.symbol) : called(token));
export const poserText = (symbol: string): string => tl('「{symbol}」と名乗る別のトークン', { symbol: symbol.replace(/[「」]/g, '') });

export const numberText = (a: Amount): string => (isHuge(a) ? tl('とても大きな数') : formatAmount(a.amount, a.decimals, 6));
/** 「1,250 USDC」. */
export const amountText = (a: Amount): string => (a.posing ? nameText(a) : isHuge(a) ? tl('とても大きな数の {symbol}', { symbol: called(a) }) : `${numberText(a)} ${called(a)}`);
/** A token's name with how much of it; of one that poses as another its name alone (nameText). */
export const tokenText = (token: Named, amount: bigint): string => amountText({ ...token, amount });
/** The same with every digit, however many: what is sent or allowed is what the request says, and not what a contract says that somebody has. */
export const muchOf = (token: Named, amount: bigint): string => (token.posing ? nameText(token) : `${formatAmount(amount, token.decimals, 6)} ${nameText(token)}`);

/** What a contract is where it is not read as a token: an NFT collection by its own word, or nothing that the app could read. */
export type Unread = 'nft' | 'unknown';
/** What a send or an allowance is of at such a contract: the NFT by its number, or that nothing is read. */
export const unreadWhat = (unread: Unread | null | undefined, amount: bigint): string => (unread === 'nft' ? tl('NFT（{id} 番）', { id: amount }) : tl('読めないトークンか NFT'));

/** The site that a sign-in goes to which is not the one that asks (audit A4-I22): never a sentence of the site's (A4-I25). */
export function otherSite(signIn: { domain: string; uri?: string }): string {
  const domain = signInSite(signIn);
  return domain ? tl('別のサイト（{domain}）', { domain }) : tl('別のサイト（読めない名前）');
}

/** An NFT by its number, of a collection where the calls are of several. `amount` null: the only one of its number (ERC-721's). */
export type Numbered = { token?: string; id: bigint; amount: bigint | null };

/** Each number of a collection once, with how many of it in all (audit A4-J241), without those of which nothing is taken, unless that is all of them. */
export function eachNumber<T extends Numbered>(list: readonly T[]): T[] {
  const all = new Map<string, T>();
  for (const x of list) {
    const key = `${x.token ?? ''} ${x.id} ${x.amount === null}`;
    all.set(key, { ...x, amount: x.amount === null ? null : (all.get(key)?.amount ?? 0n) + x.amount });
  }
  const some = [...all.values()].filter((x) => x.amount !== 0n);
  return some.length ? some : [...all.values()];
}

/** The most that are told one by one: who gets an allowance, and NFTs by their numbers; of more it is said how many. */
export const MOST_TOLD = 4;

/**
 * NFTs in words: each by its number, or of more than four how many kinds; and how many calls or items nothing is read of
 * (`blind`), which would be the same words again (audit A4-J237, A4-J242).
 */
export function nftsInWords(list: readonly Numbered[], blind: number): string[] {
  const each = eachNumber(list);
  return [
    ...(each.length > MOST_TOLD ? [tl('NFT {n} 種類', { n: each.length })] : each.map((x) => (x.amount === null ? tl('NFT（{id} 番）', { id: x.id }) : tl('NFT（{id} 番を {amount} 個）', { id: x.id, amount: x.amount })))),
    ...(blind > 1 ? [tl('NFT か読めないトークン {n} 件', { n: blind })] : blind ? [tl('読めないトークンか NFT')] : []),
  ];
}

/** A call that sends tokens or an NFT, or moves them out of what somebody holds. */
export type Leaves = Extract<Decoded, { kind: 'send-token' | 'move' }>;
/**
 * Such calls to one contract, by what can be told of them: those of an amount, where it is read as a token; the NFTs, by
 * their numbers, for an NFT's own call names it whatever its contract says of itself (audit A4-J237), and a plain send or
 * transferFrom is of one where the contract says that it has them; and those (`blind`) that nothing is read of.
 */
export function apart(list: readonly Leaves[], unread: Unread | null | undefined): { amounts: Leaves[]; nfts: Numbered[]; blind: Leaves[] } {
  const plain = list.filter((c) => c.kind === 'send-token' || c.shape === 'transferFrom');
  const nfts = list.flatMap((c): Numbered[] => {
    if (c.kind === 'send-token' || c.shape === 'transferFrom') return unread === 'nft' ? [{ id: c.amount, amount: null }] : [];
    return c.shape === 'nft' ? [{ id: c.items[0].id, amount: null }] : c.items;
  });
  return { amounts: unread ? [] : plain, nfts, blind: unread === 'unknown' ? plain : [] };
}

type Move = Extract<Decoded, { kind: 'move' }>;
/** What a move takes: the token's amount when it was read as one (`much`), else the NFT's number (audit H2). */
export function moveWhat(d: Move, much: (v: bigint) => string, unread?: Unread | null): string {
  if (d.shape === 'multi') {
    const each = eachNumber(d.items);
    return each.length === 1 ? nftsInWords(each, 0)[0] : tl('NFT {n} 種類', { n: each.length });
  }
  if (d.shape === 'nft') return unreadWhat('nft', d.items[0].id);
  return unread ? unreadWhat(unread, d.amount) : much(d.amount);
}
