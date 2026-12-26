import type { Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { findNetwork, type Network } from '@/core/chain/networks';
import type { Right } from '@/core/decode/rights';
import { asCalled, askAll, COIN, had, MOST_DECIMALS, readHeld, readLent, type Ask, type Held, type Said } from '@/core/deposits';
import { cleanTokenText } from '@/core/tokens/lookalike';
import { majorTokensIfRead } from '@/core/tokens/majorList';
import { failedRead } from '@/core/tokens/readFailure';

import { opinions } from './opinions';
import { allTokens, removedTokens } from './tokenState';

/**
 * What a permission puts at stake now (the owner's decision D8 of 2026-12-24: every request sheet says the amount it
 * touches): the balance an allowance without a limit reaches, the NFTs an operator may move, and what is deposited where
 * a lasting right is given (rights.ts). What comes in later is at stake as well: the sheet says that beside it.
 *
 * Two servers are asked side by side, each by a client of its own (opinions.ts: the wallet's ordinary one goes on to the
 * next server by itself, so that one server's word would count as two), and the LARGER of two answers counts: one
 * server that says 0 must not make a sheet look harmless. A third is asked in the place of one that does not answer, and
 * where the two do not agree on what the contract is. "0" and "nothing lies there" take two servers that say so. No
 * answer, and one server's 0 alone, are "not known" (null, 'unknown'), never 0. A network the owner added has the one
 * server only, whose word is taken. Nothing here throws.
 */

/** How long the sheet waits for these before it says that the amount is not known. */
export const HOLDINGS_WAIT_MS = 3_500;

/** An amount as the sheet says it. */
export type Amount = { symbol: string; decimals: number; amount: bigint };

/** What is at stake with a right over a deposit. */
export type Deposits =
  | {
      kind: 'known';
      /** What lies in the service: every token of it above 0 (none: nothing lies there now). */
      amounts: Amount[];
      /**
       * What lies in the owner's wallet, and comes under the right all the same: the owner has allowed the service to
       * take it (once, for a deposit), and whoever holds the right can have it taken for themselves. Above 0 only, and
       * left out when there is none. Compound III's.
       */
      wallet?: Amount[];
      /**
       * The service may take more of some token than is in the wallet now, so what comes into the wallet later comes under
       * the right as well: also where nothing is there now, and `wallet` is left out.
       */
      walletLater?: true;
      /** How many tokens more, there or in the wallet, could not be named or read. */
      unnamed: number;
      /** As many servers say that the contract is no market of Compound III as say that it is one (asked with `read` 'comet'). */
      disputed?: true;
    }
  /** `market`: it did answer as a market of Compound III (asked with `read` 'comet'), and only the amounts could not be read. */
  | { kind: 'unknown'; market?: true };

/** The most balances that one request reads: an answer of 200 is some 32 kB. */
const AT_ONCE = 200;

/**
 * What the owner has of each of these ERC-20 tokens now, in its smallest units, by the token's address in small letters;
 * null for one of which it is not known. All of them in one request to each server (askAll), so only tokens that the
 * app itself brings belong together here: a hostile one could use up the gas of the whole request.
 */
export function balancesNow(network: Network, owner: Address, tokens: readonly Address[]): Promise<ReadonlyMap<string, bigint | null>> {
  const read = async (c: ChainClient): Promise<(bigint | undefined)[]> => {
    const parts = Array.from({ length: Math.ceil(tokens.length / AT_ONCE) }, (_, i) => tokens.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
    const said = await Promise.all(parts.map((part) => askAll(c, part.map((address): Ask => ({ address, functionName: 'balanceOf', args: [owner] })))));
    return said.flat().map((x) => {
      if (x.error !== undefined) return undefined;
      try {
        return had(x.value as bigint);
      } catch {
        return undefined;
      }
    });
  };
  const none = new Map(tokens.map((t) => [t.toLowerCase(), null]));
  return orElse(none, async () => {
    const clients = asked(network);
    const of = (said: readonly (bigint | undefined)[][], i: number) => said.flatMap((one) => (one[i] === undefined ? [] : [one[i]]));
    const said = await eachInTime(clients, read, (now) => tokens.every((_, i) => of(now, i).length >= 2));
    return new Map(tokens.map((t, i) => [t.toLowerCase(), largest(of(said, i), clients)]));
  });
}
/** Of one token: also of one that the wallet does not know. */
export const balanceNow = async (network: Network, owner: Address, token: Address): Promise<bigint | null> => (await balancesNow(network, owner, [token])).get(token.toLowerCase()) ?? null;

const ERC721_ID = '0x80ac58cd';
const ERC1155_ID = '0xd9b67a26';

/**
 * How many NFTs of an ERC-721 collection the owner has now; null when no server says. Only of a contract that says it is
 * one: an ERC-1155 has no such count (one that is both would count a part of what is there), and the same balanceOf of a
 * token that is both an ERC-20 and NFTs is an amount.
 */
export function nftsNow(network: Network, owner: Address, collection: Address): Promise<bigint | null> {
  /** Null: no collection whose NFTs can be counted. */
  const count = async (c: ChainClient): Promise<bigint | null> => {
    const said = await askAll(c, [
      { address: collection, functionName: 'supportsInterface', args: [ERC721_ID] },
      { address: collection, functionName: 'supportsInterface', args: [ERC1155_ID] },
      { address: collection, functionName: 'balanceOf', args: [owner] },
    ]);
    for (const x of said) if (x.error !== undefined && failedRead(x.error) === 'not reached') throw x.error;
    const [is721, is1155, held] = said;
    return is721.value === true && is1155.value !== true && held.error === undefined ? had(held.value as bigint) : null;
  };
  return orElse(null, async () => {
    const clients = asked(network);
    const said = await eachInTime(clients, count, (now) => now.length >= 2);
    return largest(said.flatMap((n) => (n === null ? [] : [n])), clients);
  });
}

/**
 * What lies in the service behind `contract` (the one that is called) and comes under `right`. For 'borrow' it is Aave's
 * debt token, and the one amount is what could still be borrowed now, whatever right.upTo says. 'unknown' at once, with
 * nothing asked, where the service's deposits cannot be read (no `read`: Morpho's markets).
 *
 * A market of Compound III is a token too, and an allowance without a limit on it gives the same right as its allow():
 * the collateral as well, which balanceNow does not count (tried on the chain, 2026-12-24). Asked here with `read`
 * 'comet', any other token is 'unknown' after one request to each server, and a market whose amounts could not be read
 * is so with `market`: there, balanceNow's number is not all that is at stake.
 */
export function depositsFor(network: Network, owner: Address, contract: Address, right: Right): Promise<Deposits> {
  const { read } = right;
  return orElse({ kind: 'unknown' }, async () => (read ? deposited(network, owner, contract, read) : { kind: 'unknown' }));
}

async function deposited(network: Network, owner: Address, contract: Address, read: NonNullable<Right['read']>): Promise<Deposits> {
  const clients = asked(network);
  const names = tokenNames(network);
  /** The servers for which the contract is a market of Compound III, as soon as it has answered as one; and all the tokens that any of them found. */
  const markets = new Set<ChainClient>();
  const found = new Set<Address>();
  const said = await eachInTime(
    clients,
    async (c): Promise<Held | 'market' | 'other'> => {
      try {
        return await readHeld(c, read, contract, owner, () => markets.add(c));
      } catch (e) {
        if (markets.has(c)) return 'market';
        if (failedRead(e) === 'not reached') throw e;
        // It has answered, and not as that service does.
        return 'other';
      }
    },
    (now) => [now.filter(isHeld), now.filter((x) => x === 'other')].some((same) => same.length >= 2),
    async (one, answering) => {
      if (isHeld(one)) for (const [token, amount] of [...one.amounts, ...(one.wallet ?? [])]) if (token !== COIN && amount) found.add(token);
      await names.ask([...found], answering);
    },
  );
  const held = said.filter(isHeld);
  // One server that lies can say that any token is such a market, with nothing in it, or that a real one is none.
  const isMarket = markets.size > said.filter((x) => x === 'other').length;
  const unknown: Deposits = { kind: 'unknown', ...(isMarket ? { market: true } : null) };
  if (!held.length) return unknown;

  const there = mostOf(held.map((one) => one.amounts));
  // A debt token lends one token. Two servers that name two of them cannot both be right, and nothing says which is.
  if (read === 'aave-debt' && there.size > 1) return { kind: 'unknown' };

  const nameless = new Set<Address | typeof COIN>();
  const named = (most: ReturnType<typeof mostOf>): Amount[] =>
    [...most].flatMap(([token, amount]) => {
      if (amount === 0n) return [];
      const name = token === COIN ? coinOf(network) : names.of(token);
      if (name && amount !== null) return [{ ...name, amount }];
      nameless.add(token);
      return [];
    });
  const amounts = named(there);
  const wallet = named(mostOf(held.map((one) => one.wallet ?? new Map())));
  const unnamed = Math.max(...held.map((one) => one.unread)) + nameless.size;
  if (!amounts.length && !wallet.length && !unnamed && held.length < least(clients)) return unknown;
  return {
    kind: 'known',
    amounts,
    ...(wallet.length ? { wallet } : null),
    ...(held.some((one) => one.walletLater) ? { walletLater: true } : null),
    unnamed,
    ...(read === 'comet' && !isMarket ? { disputed: true } : null),
  };
}
const isHeld = (x: Held | 'market' | 'other'): x is Held => typeof x === 'object';

/** Token by token, the larger of what the servers say; null where none of them could read it. */
function mostOf(said: readonly ReadonlyMap<Address | typeof COIN, bigint | null>[]): Map<Address | typeof COIN, bigint | null> {
  const most = new Map<Address | typeof COIN, bigint | null>();
  for (const one of said) {
    for (const [token, amount] of one) {
      const before = most.get(token) ?? null;
      most.set(token, before === null || amount === null ? (before ?? amount) : larger(before, amount));
    }
  }
  return most;
}

/**
 * The token an Aave debt token (`contract`) lends, so that a limit (right.upTo) can be said in its units; null when it
 * cannot be read, when one server alone says so, or when two name two tokens or its units differently (a wrong 18
 * decimals would make a limit of 5,000 USDC look like dust).
 */
export function tokenLent(network: Network, contract: Address): Promise<{ symbol: string; decimals: number } | null> {
  return orElse(null, async () => {
    const clients = asked(network);
    const names = tokenNames(network);
    const said = await eachInTime(clients, (c) => readLent(c, contract), (now) => now.length >= 2, (token, answering) => names.ask([token], answering));
    const [lent, ...others] = said;
    return said.length >= least(clients) && others.every((o) => o === lent) ? names.of(lent) : null;
  });
}

/** Whatever goes wrong, a request still gets its sheet: what could not be read is not known. */
async function orElse<T>(none: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch {
    return none;
  }
}

const larger = (a: bigint, b: bigint) => (a > b ? a : b);
/** The largest of what the servers say; a 0 that fewer than two of them say is not known. */
const largest = (said: readonly bigint[], clients: readonly ChainClient[]): bigint | null => {
  const most = said.reduce(larger, 0n);
  return most > 0n || said.length >= least(clients) ? most : null;
};
/** How many servers it takes to say that nothing is there: two, or the only one a network has. */
const least = (clients: readonly ChainClient[]): number => Math.max(1, Math.min(2, clients.length));

/** The servers of a network, each by a client that is held to it: none on a network taken off meanwhile (audit A2-M6). */
function asked(network: Network): ChainClient[] {
  const found = findNetwork(network.id);
  return found ? opinions(found) : [];
}

/**
 * What the servers say within HOLDINGS_WAIT_MS, in the order of `clients`: two of them side by side, and the next one too
 * while `enough` is not true of what was said. One that fails is left out, and one that is too late as well; after half
 * of the time the next one is asked in its place. `then` goes on from what one said (its tokens' names) under the same
 * limit, with the servers that have answered by then: what it has not found in time counts as not found.
 */
async function eachInTime<T>(clients: readonly ChainClient[], read: (c: ChainClient) => Promise<T>, enough: (said: readonly T[]) => boolean, then?: (said: T, answering: readonly ChainClient[]) => Promise<void>): Promise<T[]> {
  const said = new Map<ChainClient, T>();
  const jobs = new Map<ChainClient, Promise<void>>();
  const start = (c: ChainClient): Promise<void> => {
    const job = (async () => {
      const answer = await read(c);
      said.set(c, answer);
      await then?.(answer, [...said.keys()]);
    })().catch(() => {});
    jobs.set(c, job);
    return job;
  };
  const clocks: ReturnType<typeof setTimeout>[] = [];
  const wait = (ms: number) => new Promise<void>((resolve) => void clocks.push(setTimeout(resolve, ms)));
  const missing = () => !enough([...said.values()]);
  let over = false;
  const all = async () => {
    const two = Promise.all(clients.slice(0, 2).map(start));
    await Promise.race([two, wait(HOLDINGS_WAIT_MS / 2)]);
    for (const c of clients.slice(2)) if (missing() && !over) await start(c);
    // One that hangs is waited for only while something is missing.
    await (missing() ? two : Promise.all([...said.keys()].map((c) => jobs.get(c))));
  };
  await Promise.race([all(), wait(HOLDINGS_WAIT_MS)]);
  over = true;
  clocks.forEach(clearTimeout);
  return clients.flatMap((c) => (said.has(c) ? [said.get(c) as T] : []));
}

type Named = Omit<Amount, 'amount'>;
/** The contract did answer, and not as a token does (as in tokenInfoCheck.ts, audit A4-L69). */
const UNREADABLE = 'unreadable';
type NameSaid = Named | typeof UNREADABLE | null;

const coinOf = ({ chain: { nativeCurrency } }: Network): Named => ({ symbol: nativeCurrency.symbol, decimals: nativeCurrency.decimals });

/** A token the wallet knows by its address: on the owner's list, or taken off it, or on the one the app carries (once that is read). */
function listed(network: Network, address: Address): Named | null {
  const at = address.toLowerCase();
  const is = (t: { address: Address | null }) => t.address?.toLowerCase() === at;
  const token = allTokens(network.id).find(is) ?? removedTokens(network.id).find(is) ?? majorTokensIfRead(network.id)?.find(is);
  return token ? { symbol: token.symbol, decimals: token.decimals } : null;
}

/** What one server read of a token: null when it has no word on it (not reached, or an empty answer). */
function nameFrom(symbol: Said, decimals: Said): NameSaid {
  const failed = [symbol, decimals].filter((s) => s.error !== undefined).map((s) => failedRead(s.error));
  if (failed.length) return failed.includes('answered') ? UNREADABLE : null;
  // As the app keeps a symbol from a contract everywhere (readTokenInfo): nothing hidden, 12 characters at most.
  const text = cleanTokenText(String(symbol.value), 12);
  const d = Number(decimals.value);
  return text && Number.isInteger(d) && d >= 0 && d <= MOST_DECIMALS ? { symbol: asCalled(text), decimals: d } : UNREADABLE;
}

/** The rule of tokenInfoCheck.ts (audits A2-L33 and A4-L69): all servers that have a word say the same symbol and decimals. */
function agreed(said: readonly NameSaid[]): Named | null {
  const [first, ...others] = said.filter((s) => s !== null);
  if (!first || first === UNREADABLE) return null;
  return others.every((o) => o !== UNREADABLE && o.symbol === first.symbol && o.decimals === first.decimals) ? first : null;
}

/**
 * Symbols and decimals of the tokens found: from the wallet's lists by their address, else from the token's contract,
 * read by every server that is asked and held to agreed(). (readTokenInfoChecked has the same rule, but asks token by
 * token and waits longer than the sheet does.)
 */
function tokenNames(network: Network) {
  /** What each server says of each token: null while it has no word on it, or has not answered yet. */
  const said = new Map<Address, Map<ChainClient, NameSaid>>();
  const of = (t: Address) => said.get(t) ?? new Map<ChainClient, NameSaid>();
  return {
    /** Asks each server for those not on a list that it was not asked for yet. Done when every one has answered or failed; never fails. */
    async ask(tokens: readonly Address[], clients: readonly ChainClient[]): Promise<void> {
      await Promise.all(
        clients.map(async (c) => {
          const fresh = tokens.filter((t) => !of(t).has(c) && !listed(network, t));
          for (const t of fresh) said.set(t, of(t).set(c, null));
          const read = await askAll(c, fresh.flatMap((address): Ask[] => [{ address, functionName: 'symbol' }, { address, functionName: 'decimals' }])).catch(() => null);
          if (read) fresh.forEach((t, i) => of(t).set(c, nameFrom(read[2 * i], read[2 * i + 1])));
        }),
      );
    },
    /** Its name by what has been said until now, or null. */
    of: (token: Address): Named | null => listed(network, token) ?? agreed([...of(token).values()]),
  };
}
