import { useEffect, useMemo, useState } from 'react';
import type { Address } from 'viem';

import { NETWORKS, type Network } from '@/core/chain/networks';
import { allowedBySignature, noLimit, UNLIMITED_FROM, type Decoded } from '@/core/decode/decode';
import type { Right } from '@/core/decode/rights';

import { balanceNow, balancesNow, depositsFor, nftsNow, tokenLent, type Amount, type Deposits } from './holdings';
import { allTokens } from './tokenState';
import { appTokens, knownTokens, posingCheck } from './trial';

/**
 * Whether a site's transaction is tried before its sheet says what it takes (the owner's decision D8 of 2026-12-24:
 * every request sheet says the amount it touches). One with a call in it whose amounts are not all in its data: any the
 * app does not read as a send, a move or an allowance. The others say their own amounts, and nothing is asked for them.
 */
export const isTried = (d: Decoded): boolean => d.kind === 'contract-call' || (d.kind === 'batch' && d.calls.some(isTried));

/**
 * What a token is called, and its decimals. `stranger`: by the word of its own contract, as the wallet does not know it;
 * `posing`: it then calls itself like one the wallet does know, a "USDC" from another contract.
 */
export type Named = Omit<Amount, 'amount'> & { stranger?: true; posing?: true };

/**
 * The wallet's own words for the tokens it knows by their addresses, by the rule that a trial goes by (trial.ts): one
 * sheet must not call the same token known here and a stranger there. (The owner's list first: most are on it, and the
 * others are hundreds to go through, once for each `knownOn`.)
 */
function knownOn(network: Network): (address: Address) => Named | null {
  let others: ReturnType<typeof knownTokens> | null = null;
  return (address) => {
    const at = address.toLowerCase();
    const token = allTokens(network.id).find((t) => t.address?.toLowerCase() === at && !t.imitates) ?? (others ??= knownTokens(network))(at);
    return token ? { symbol: token.symbol, decimals: token.decimals } : null;
  };
}
export const knownToken = (network: Network, address: Address): Named | null => knownOn(network)(address);
/** The same for several networks, for as long as one sheet is drawn once. */
export function namesOn(): (network: Network, address: Address) => Named | null {
  const lists = new Map<Network['id'], ReturnType<typeof knownOn>>();
  return (network, address) => {
    const list = lists.get(network.id) ?? knownOn(network);
    lists.set(network.id, list);
    return list(address);
  };
}

/** What the sheet read of a token that is not among those, from its contract; held to the rule that a trial goes by, too. */
export const asItSays = (network: Network, address: Address, { symbol, decimals }: Named): Named => ({ symbol, decimals, stranger: true, ...(posingCheck(network)(address, symbol) ? { posing: true } : null) });

/**
 * An allowance of everything by the plain approve(address,uint256): the one call that a market of Compound III takes for
 * its allow(), by the number in it (`unlimited` may be only with the others of its multicall). Not through Permit2: it is
 * Permit2 then that the market has let act for the owner, and all it does there is move the token itself.
 */
export const mayBeAllow = (d: Decoded): d is Extract<Decoded, { kind: 'approve' }> => d.kind === 'approve' && noLimit(d.amount) && !d.via && !d.form && !d.increase;

/** What is read for a request's sheet (holdings.ts), and under which name the answer is kept. */
type Answer = bigint | Deposits | Named | null;
export type Ask = { key: string; read: (owner: Address) => Promise<Answer> };

type What = 'balance' | 'nfts' | 'lent' | NonNullable<Right['read']>;
const keyOf = (what: What, network: Network['id'], contract: Address) => `${what} ${network} ${contract.toLowerCase()}`;

/**
 * The most contracts one request has read one by one: a signature can name hundreds of tokens, and two servers are asked
 * of each. What is past it is "not known" on the sheet. The balances of tokens that the app itself brings do not count:
 * all of them are read in one request (balancesNow), or a site could name as many in front of the one that the owner has.
 */
export const MOST_READ = 8;

/** The balances of several tokens of one network, which one request to each server reads. */
function together(on: Network, tokens: readonly Address[]): Ask[] {
  let all: ReturnType<typeof balancesNow> | null = null;
  const read = (owner: Address) => (all ??= balancesNow(on, owner, tokens).finally(() => (all = null)));
  return tokens.map((token) => ({ key: keyOf('balance', on.id, token), read: async (owner) => (await read(owner)).get(token.toLowerCase()) ?? null }));
}

/**
 * What has to be read, once, so that the sheet can say how much a request puts at stake (the owner's decision D8 of
 * 2026-12-24): the balance an allowance without a limit reaches, and beside it whether the token is a market of
 * Compound III, where the same call gives the right of its allow(); the NFTs of a collection that is handed over; what
 * lies where a lasting right is given (D7), or the token its limit is in. Alone, in a multicall, in a call that someone
 * else carries out, and on another network of the app's.
 */
export function asksOf(d: Decoded, network: Network): Ask[] {
  const found = new Map<string, { asks: Map<string, Ask>; known: boolean }>();
  /** The tokens that the app itself brings, network by network, and those of them of which the balance is read. */
  const brought = new Map<Network['id'], ReturnType<typeof appTokens>>();
  const balances = new Map<Network['id'], { on: Network; tokens: Map<string, Address> }>();
  const ofTheApp = (on: Network, token: Address): boolean => {
    const is = brought.get(on.id) ?? appTokens(on);
    brought.set(on.id, is);
    return is(token.toLowerCase());
  };
  const names = namesOn();
  const add = (what: What, on: Network, contract: Address, read: Ask['read']) => {
    const at = `${on.id} ${contract.toLowerCase()}`;
    const one = found.get(at) ?? { asks: new Map<string, Ask>(), known: names(on, contract) !== null };
    found.set(at, one);
    const key = keyOf(what, on.id, contract);
    if (!one.asks.has(key)) one.asks.set(key, { key, read });
  };
  const balance = (on: Network, token: Address) => {
    if (!ofTheApp(on, token)) return add('balance', on, token, (owner) => balanceNow(on, owner, token));
    const here = balances.get(on.id) ?? { on, tokens: new Map<string, Address>() };
    balances.set(on.id, here);
    here.tokens.set(token.toLowerCase(), token);
  };
  const deposits = (on: Network, contract: Address, right: Right) => right.read && add(right.read, on, contract, (owner) => depositsFor(on, owner, contract, right));
  const walk = (x: Decoded, on: Network): void => {
    if (x.kind === 'batch') return x.calls.forEach((c) => walk(c, on));
    if (x.kind === 'meta-tx') return x.inner ? walk(x.inner, on) : undefined;
    if (x.kind === 'approve' && x.unlimited) balance(on, x.token);
    // None that the app itself brings is a market of Compound III: what a server would say of that is not even asked.
    if (mayBeAllow(x) && !ofTheApp(on, x.token)) deposits(on, x.token, { kind: 'take', to: x.spender, read: 'comet' });
    // (Several rows of one token may be all of it together, whatever each of them says.)
    if (x.kind === 'permit' && !x.revoke) for (const e of allowedBySignature(x)) if (noLimit(e.amount)) balance(on, e.token);
    if (x.kind === 'approve-all' && x.approved) add('nfts', on, x.collection, (owner) => nftsNow(on, owner, x.collection));
    if (x.kind !== 'contract-call') return;
    if (x.there?.network && x.there.call) walk(x.there.call, NETWORKS[x.there.network]);
    if (!x.right) return;
    // A limit is said in units of the token that is lent: what could be borrowed without one is no matter then.
    if (x.right.read === 'aave-debt' && typeof x.right.upTo === 'bigint') add('lent', on, x.to, () => tokenLent(on, x.to));
    else deposits(on, x.to, x.right);
    for (const { token, amount } of x.right.takes ?? []) if (amount === null) balance(on, token);
  };
  walk(d, network);
  // Of the others, those the wallet knows first: the site chooses the order.
  const others = [...found.values()].sort((a, b) => Number(b.known) - Number(a.known)).slice(0, MOST_READ);
  return [...[...balances.values()].flatMap(({ on, tokens }) => together(on, [...tokens.values()])), ...others.flatMap((one) => [...one.asks.values()])];
}

/** What lies at a market of Compound III, or that it is one and no more could be read. */
export type Market = Extract<Deposits, { kind: 'known' }> | (Extract<Deposits, { kind: 'unknown' }> & { market: true });

/**
 * What was read of what a request puts at stake: undefined while it is being read, null (or 'unknown') where nobody
 * said. A number that no one can have, from 2^128 up, says nothing either.
 */
export type AtStake = {
  /** Something is still being read: the swipe waits for it. */
  reading: boolean;
  /** What the owner has of a token now. */
  balance: (network: Network['id'], token: Address) => bigint | null | undefined;
  /** How many NFTs of a collection the owner has now. */
  nfts: (network: Network['id'], collection: Address) => bigint | null | undefined;
  /** What lies in the service behind `contract` under a right; 'unknown' at once where nothing can be read of it. */
  deposits: (network: Network['id'], contract: Address, right: Right) => Deposits | undefined;
  /** What lies at a token that is a market of Compound III; null for any other token, and for one of which the servers do not agree that it is. */
  market: (network: Network['id'], token: Address) => Market | null | undefined;
  /** The token that a debt token lends, in whose units a limit is. */
  lent: (network: Network['id'], contract: Address) => Named | null | undefined;
};

const UNKNOWN: Deposits = { kind: 'unknown' };
const real = (n: Answer | undefined): bigint | null | undefined => (n === undefined || (typeof n === 'bigint' && n < UNLIMITED_FROM) ? n : null);

/** The answers as the sheet asks for them. `asked`: what is being read now, for which there is no answer yet. */
export function stakeFrom(answers: ReadonlyMap<string, Answer>, asked: ReadonlySet<string> = new Set()): AtStake {
  const said = (what: What, network: Network['id'], contract: Address): Answer | undefined => {
    const key = keyOf(what, network, contract);
    return answers.has(key) ? answers.get(key) : asked.has(key) ? undefined : null;
  };
  const deposits: AtStake['deposits'] = (network, contract, right) => {
    const answer = right.read ? said(right.read, network, contract) : null;
    return answer === undefined ? undefined : answer !== null && typeof answer === 'object' && 'kind' in answer ? answer : UNKNOWN;
  };
  return {
    reading: asked.size > 0,
    balance: (network, token) => real(said('balance', network, token)),
    nfts: (network, collection) => real(said('nfts', network, collection)),
    deposits,
    market: (network, token) => {
      const there = deposits(network, token, { kind: 'take', to: null, read: 'comet' });
      if (there?.kind === 'known') return there.disputed ? null : there;
      return there === undefined ? there : there.market ? { ...there, market: true } : null;
    },
    lent: (network, contract) => {
      const answer = said('lent', network, contract);
      return answer === undefined ? undefined : answer !== null && typeof answer === 'object' && 'symbol' in answer ? answer : null;
    },
  };
}

/** Nothing is read for the request: what it would need is not known. */
export const NOTHING_READ: AtStake = stakeFrom(new Map());

/** The first four bytes of approve(address,uint256). */
const APPROVE = '0x095ea7b3';

/**
 * A request with each allowance of everything on a market of Compound III read as what it is there: the right of the
 * market's allow(), to take out all that the owner has in it (the owner's decision D7 of 2026-12-24). For the words
 * alone, of the sheet and of the question after the swipe: the colour, whether the question comes and what is signed go
 * by the request as it was decoded.
 * The same object where there is none.
 */
export function withMarkets(d: Decoded, network: Network['id'], stake: AtStake): Decoded {
  if (mayBeAllow(d)) return stake.market(network, d.token) ? { kind: 'contract-call', to: d.token, value: 0n, selector: APPROVE, redFlag: 'right', right: { kind: 'take', to: d.spender, read: 'comet' } } : d;
  if (d.kind === 'batch') {
    const calls = d.calls.map((c) => withMarkets(c, network, stake));
    return calls.every((c, i) => c === d.calls[i]) ? d : { ...d, calls };
  }
  if (d.kind === 'meta-tx' && d.inner) {
    const inner = withMarkets(d.inner, network, stake);
    return inner === d.inner ? d : { ...d, inner };
  }
  if (d.kind === 'contract-call' && d.there?.network && d.there.call) {
    const call = withMarkets(d.there.call, d.there.network, stake);
    return call === d.there.call ? d : { ...d, there: { ...d.there, call } };
  }
  return d;
}

/**
 * Reads what `d` puts at stake, once for each request (`request`: the app's number for it) and account. The request
 * comes as a new object with each fee, reading and trial, and is taken off the screen and put back (D119): none of that
 * asks again. An answer that comes after another request has taken its place is dropped. `d` null: nothing to read.
 */
export function useAtStake(request: number | undefined, d: Decoded | null, network: Network, owner: Address | undefined): AtStake {
  const asks = useMemo(() => (d && owner ? asksOf(d, network) : []), [d, network, owner]);
  const key = asks.length ? [request ?? '', owner, ...asks.map((a) => a.key)].join('|') : '';
  const [now, setNow] = useState({ key, asks, owner });
  if (now.key !== key) setNow({ key, asks, owner });
  const [said, setSaid] = useState<{ key: string; answers: ReadonlyMap<string, Answer> } | null>(null);
  useEffect(() => {
    if (!now.key || !now.owner) return;
    let live = true;
    const { owner: of } = now;
    // All of them together: the sheet's words then change once, and are said aloud once. Each has its own end (HOLDINGS_WAIT_MS).
    void Promise.all(now.asks.map(async (a): Promise<[string, Answer]> => [a.key, await a.read(of).catch(() => null)])).then((all) => {
      if (live) setSaid({ key: now.key, answers: new Map(all) });
    });
    return () => {
      live = false;
    };
  }, [now]);
  return useMemo(() => {
    if (!key) return NOTHING_READ;
    return said?.key === key ? stakeFrom(said.answers) : stakeFrom(new Map(), new Set(asks.map((a) => a.key)));
  }, [asks, key, said]);
}
