import { bytesToHex, getAddress, hexToString, numberToHex, zeroAddress, type Address, type Hex } from 'viem';

import { randomBytes } from '@/core/crypto/random';
import { cleanTokenText } from '@/core/tokens/lookalike';

import type { ChainClient } from './client';
import type { TxRequest } from './fees';

/**
 * What trying a transaction on a node, before it is signed, showed of the owner's own holdings (eth_simulateV1; the
 * owner's decision D8 of 2026-12-24: every request sheet says the amount it touches). Only what is likely: a contract
 * can do one thing when it is tried and another when it is sent, and the chain moves on in between. It adds amounts to a
 * sheet; it never makes one less red.
 */

/** What moves of one token; `token` null for the network's own coin. */
export type Flow = {
  token: Address | null;
  /** In the token's smallest units, above 0. */
  amount: bigint;
  /** What it is called, and its decimals; null when it could not be read. The coin's: its symbol and 18. */
  symbol: string | null;
  decimals: number | null;
  /** The wallet knows the token by its address (its own list or the one it carries): the name is not the contract's own say. */
  listed: boolean;
  /** Not known, and calls itself what a token the wallet knows is called. */
  posing?: true;
};

/**
 * What moves of one collection: how many NFTs. With ERC-1155 that can be an amount of something with decimals of its own,
 * which nothing tells: the shares of a bet on Polygon move by the million (543 of 567 transfers in five blocks, 2026-12-24).
 */
export type NftFlow = { token: Address; count: bigint };

export type Trial =
  /**
   * The coin first, then the tokens the wallet knows (of what leaves, those before of which more of what the owner has
   * goes), then the others. `more`: the transaction logs that it moves further tokens of the owner's, of which it is not
   * known how much (past MAX_TOKENS or MAX_COLLECTIONS, no time was left, or the token does not tell).
   *
   * Four empty lists say that no balance of the owner's wallet was seen to move, not that nothing happens: what lies in
   * their name at a service, or is lent to them there, can go to someone else (Compound III's withdrawTo, a loan at
   * Euler: tried on Ethereum from real positions, 2026-12-24). `others`: tokens move between others, which may be that.
   * Where something leaves the owner beside it, only what that and what comes to them do not explain (unexplained). It is
   * not always there: a service can pay in the coin, or only write in its own books.
   *
   * `owed`: what the owner owes more of afterwards, a loan in their name, where a debt token shows it (Aave's, Euler's):
   * by the token that was lent if that can be told (lentAs), else with no name and no decimals. Compound III and Morpho
   * keep no such token: a loan there looks like money that comes in.
   *
   * `fee`: what those have more of afterwards who take a fee by the call's own words (TrialOptions.fees), when all of it is
   * of tokens the wallet knows, or the coin.
   */
  | { kind: 'seen'; out: Flow[]; in: Flow[]; nftsOut: NftFlow[]; nftsIn: NftFlow[]; more?: true; others?: true; owed?: Flow[]; fee?: Flow[] }
  /** Tried, and it would fail. */
  | { kind: 'fails' }
  /** No node could try it, or none answered in time. */
  | { kind: 'unknown' };

type Seen = Extract<Trial, { kind: 'seen' }>;
const NOTHING: Seen = { kind: 'seen', out: [], in: [], nftsOut: [], nftsIn: [] };
const FAILS: Trial = { kind: 'fails' };
const UNKNOWN: Trial = { kind: 'unknown' };

/** What the wallet itself calls a token it knows, or the network's coin. */
export type Known = { symbol: string; decimals: number };

export type TrialOptions = {
  /** The network's own coin. */
  coin: Known;
  /** A token the wallet knows by its address (given in small letters); undefined for any other. */
  knows: (token: string) => Known | undefined;
  /** Whether a token (given in small letters) is the coin's wrapped form: wrapping and unwrapping log no transfer. */
  wraps?: (token: string) => boolean;
  /** The app reads the whole call itself, an exchange at a contract it knows, and who is paid by it: what moves between others is on its way through that then. */
  exchange?: boolean;
  /** How much of which token (by its address in small letters) the call's own data says that it pays to someone else. The sheet says that already: as much of what moves between others is that. */
  paid?: ReadonlyMap<string, bigint>;
  /** Who takes a fee by the call's own words, of which tokens (the zero address: the coin), and which part of the trade that is in all, of 10^18. */
  fees?: { share: bigint; to: readonly Address[]; of: readonly Address[] };
  /** The gas the transaction is tried with; as much as the node gives it when this is left out. */
  gas?: bigint;
  /** Settles when the time is up: what is known by then is the answer, and nothing more is asked. */
  late?: Promise<unknown>;
};

/** The most tokens one trial looks at. A transaction can name thousands, all made up. */
export const MAX_TOKENS = 16;
/**
 * The most collections of NFTs told each way. Each one's address is hashed to be written as the app writes them: a third
 * of a millisecond each with the code interpreted on a Mac, so seconds on a phone for the thousands a call can name.
 */
export const MAX_COLLECTIONS = 100;

/**
 * The gas that reading one balance may use, and one of a token's own words: hostile tokens must not use up what a node
 * allows for the whole request (40 million on Base, its block's). The costliest balance of an honest one that was found
 * took 234,426: Superfluid's USDCx on Polygon (read on the chain, 2026-12-24).
 */
const BALANCE_GAS = 400_000n;
const WORD_GAS = 100_000n;

/**
 * The gas price and base fee the transaction is tried with, in wei. A node would try it with none, and a contract that
 * finds 0 there knows it is only being tried: it can then show money coming in that never will. Those are the plainest
 * signs (with block.prevrandao, given below), not the only ones: nothing here can tell that a contract would do
 * otherwise once the transaction is sent. The fee this makes, a third of a gwei at the most, is gone in toGwei.
 */
const PRICE = 7n;

/**
 * A few lines of code that read for the trial, put by a state override at an address made up for each request. They ask
 * by STATICCALL, so that a token can change nothing when it is asked, nor leave a mark for the transaction after it.
 * Given an address (32 bytes), they answer with the coin it holds. Given an address and a call's data behind it, they
 * make that call and answer with how many bytes came back and the first 160 of them; they fail when the call fails.
 */
const READER: Hex = `0x${[
  '36602010601357', // more than 32 bytes given: go on at 0x13
  '6000353160005260206000f3', // the coin the address holds
  '5b60203603806020602037', // 0x13: the call's data, from behind the address
  '602060a09160206000355afa', // the call, with all the gas there is
  '60325760006000fd', // it failed
  '5b3d60005260c06000f3', // 0x32: how much came back, and the start of it
].join('')}`;

/** Transfer(address,address,uint256): an ERC-20's, or an ERC-721's when its third part is indexed too. */
const TRANSFER = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** ERC-1155's TransferSingle(address,address,address,uint256,uint256) and TransferBatch(address,address,address,uint256[],uint256[]). */
const TRANSFER_SINGLE = 'c3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
const TRANSFER_BATCH = '4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
/** ERC-6909's Transfer(address,address,address,uint256,uint256): the caller, from, to, which of its tokens, and how much. */
const TRANSFER_NUMBERED = '1b3d7edb2e9c0b0e7c525b20aaaef0f5940d2ed71663c7d39266ecafac728859';
const TRANSFERS: ReadonlySet<string> = new Set([TRANSFER, TRANSFER_SINGLE, TRANSFER_BATCH, TRANSFER_NUMBERED]);
/** What a wrapped coin logs in place of a transfer: Deposit(address,uint256) when some is wrapped, Withdrawal(address,uint256) when it is unwrapped. */
const WRAPPED = 'e1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c';
const UNWRAPPED = '7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';
/** The zero address, as a log has it: what comes from it is made, and what goes to it is gone. */
const NOBODY = '0'.repeat(64);
/** Approval(address,address,uint256): moves nothing, and many contracts log it beside each transfer. */
const APPROVAL = '8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';

/**
 * Where a network's coin logs its own moves as a token does. They are left out: the coin is told by its balance. On
 * Polygon it is a contract, which logs in every transaction. On Ethereum it is an address without code, wherever some
 * of the coin moves, from Glamsterdam on, the next upgrade (EIP-7708; seen on Sepolia, where that is on already).
 */
const COIN_LOGS: ReadonlySet<string> = new Set(['0x0000000000000000000000000000000000001010', '0xfffffffffffffffffffffffffffffffffffffffe']);

/** balanceOf(address) */
const BALANCE_OF = '70a08231';
/**
 * What a token the wallet does not know is asked: symbol(), decimals(), and what marks one as a debt. That is
 * DEBT_TOKEN_REVISION() at Aave and those made after it, and eVault() at Euler (read on the chain, 2026-12-24). It is not
 * borrowAllowance(address,address), which Aave's have as well: a lender's share at Impermax has it too, and is an asset.
 */
const WORDS = ['95d89b41', '313ce567', 'b9a7b622', '985426ec'];

/** An address as 32 bytes, in small letters and without 0x: as it stands in a call's data and in a log. */
const word = (address: string) => address.slice(2).toLowerCase().padStart(64, '0');
const toBig = (hex: string) => BigInt(`0x${hex}`);
const isSelf = (tx: TxRequest) => tx.to.toLowerCase() === tx.from.toLowerCase();

/**
 * Has a node try `tx` as its sender, on top of the latest block, and reads what of the sender's moved: the coin and the
 * tokens from the balances just before it and just after it, the NFTs from what their contracts log. The answer is that
 * one node's. Never fails, and is there when `late` settles at the latest.
 *
 * Not with viem's simulateCalls (as src/core/extensions/simulate.ts does it): that asks once more for each token the
 * transaction logs a transfer of, however many a hostile contract makes up, and it takes the balances before and after
 * from two blocks, so that a deposit's interest of 12 seconds looks like money that moved. Here it is one request, and
 * a second one only when the first shows tokens that were not read in it.
 */
export async function readTrial(client: ChainClient, tx: TxRequest, o: TrialOptions): Promise<Trial> {
  const inTime = <T,>(p: Promise<T>): Promise<T | null> => (o.late ? Promise.race([p, o.late.then(() => null)]) : p);
  try {
    const first = await inTime(attempt(client, tx, o, isSelf(tx) ? [] : [tx.to.toLowerCase()]));
    if (!first) return UNKNOWN;
    if (first === 'failed') return FAILS;
    const tokens = tokensToRead(first, o);
    if (!tokens) return seen(first, tx, o);
    const second = await inTime(attempt(client, tx, o, tokens)).catch(() => null);
    // The first alone still tells the coin, the NFTs, and of the tokens the wallet knows what they log.
    if (!second || second === 'failed') return seen(first, tx, o);
    const told = seen(second, tx, o);
    // The second has read more, so it counts. But together with the first where the transaction did something else then,
    // by the coin and by what is logged, and worse for the owner: what a contract has done once it can do again.
    const [was, is] = [first, second].map((a) => seen({ ...a, read: new Map() }, tx, o));
    return worseThan(is, was) ? worstOf(seen(first, tx, o), told) : told;
  } catch (e) {
    return cannotPay(e) ? FAILS : UNKNOWN;
  }
}

type Balance = { before: bigint; after: bigint };
type Read = {
  /** Null when the contract does not tell. */
  balance: Balance | null;
  /** What it says of itself: asked only of one the wallet does not know. */
  symbol: string | null;
  decimals: number | null;
  /** Not something the owner has, but owes: a debt token has a balance too. */
  debt: boolean;
};
/** What one request showed. Tokens are by their addresses in small letters. */
type Attempt = {
  coin: Balance;
  read: Map<string, Read>;
  logged: Logged;
  /** The coin that each of those has who take a fee of it; null when that was not said. */
  takers: (Balance | null)[];
};

/** One request: the balances, the transaction, the balances again, and what the tokens the wallet does not know call themselves. */
async function attempt(client: ChainClient, tx: TxRequest, o: TrialOptions, tokens: readonly string[]): Promise<Attempt | 'failed'> {
  const reader = bytesToHex(randomBytes(20));
  const me = word(tx.from);
  const ask = (address: string, data: string, gas: bigint) => ({ to: reader, data: `0x${word(address)}${data}` as Hex, gas: numberToHex(gas) });
  const takers = o.fees?.of.includes(zeroAddress) ? o.fees.to : [];
  const balances = [ask(tx.from, '', WORD_GAS), ...tokens.map((t) => ask(t, BALANCE_OF + me, BALANCE_GAS)), ...takers.map((a) => ask(a, '', WORD_GAS))];
  const strangers = tokens.filter((t) => !o.knows(t));
  const words = strangers.flatMap((t) => WORDS.map((data) => ask(t, data, WORD_GAS)));
  const tried = {
    from: tx.from,
    to: tx.to,
    value: numberToHex(tx.value),
    data: tx.data ?? '0x',
    gasPrice: numberToHex(PRICE),
    ...(o.gas ? { gas: numberToHex(o.gas) } : null),
  };
  const calls = [...balances, tried, ...balances, ...words];
  const [block] = await client.request({
    method: 'eth_simulateV1',
    params: [
      {
        blockStateCalls: [
          {
            blockOverrides: { baseFeePerGas: numberToHex(PRICE), prevRandao: bytesToHex(randomBytes(32)) },
            stateOverrides: { [reader]: { code: READER } },
            calls,
          },
        ],
      },
      'latest',
    ],
  });

  // Whatever is not as it should be throws from here on: this node has then not tried it.
  const said = block.calls;
  if (said.length !== calls.length) throw new Error('Not an answer for each call.');
  const n = balances.length;
  if (said[n].status === '0x0') return 'failed';
  if (said[n].status !== '0x1') throw new Error('Not said whether it went through.');

  const read = new Map<string, Read>();
  tokens.forEach((token, i) => {
    const [before, after] = [said[1 + i], said[n + 2 + i]].map(number);
    const stranger = strangers.indexOf(token);
    const at = 2 * n + 1 + WORDS.length * stranger;
    const [symbol, decimals, ...debt] = stranger < 0 ? [] : said.slice(at, at + WORDS.length);
    read.set(token, {
      balance: before === null || after === null ? null : { before, after },
      symbol: symbol ? text(symbol) : null,
      decimals: decimals ? smallNumber(decimals) : null,
      debt: debt.some((a) => number(a) !== null),
    });
  });
  const coin = coinIn(said[0], said[n + 1]);
  if (!coin) throw new Error('Not a balance.');
  const at = 1 + tokens.length;
  return { coin, read, logged: loggedOf(said[n].logs ?? [], me), takers: takers.map((_, i) => coinIn(said[at + i], said[n + 1 + at + i])) };
}
/** The coin that an address has before and after; null when that is not said. (An amount of millions of digits, which a server could give here, would keep a phone busy for minutes to write it.) */
function coinIn(...asked: [Answer, Answer]): Balance | null {
  const [before, after] = asked.map((a) => (a.returnData.length === 66 ? toBig(a.returnData.slice(2)) : null));
  return before === null || after === null ? null : { before, after };
}

/** What a node says of one call. */
type Answer = { status: Hex; returnData: Hex };

/** What a contract answered the reader, as hex without 0x: 160 bytes of it at the most. Null when it failed. */
function answered(a: Answer): string | null {
  if (a.status !== '0x1') return null;
  const size = toBig(a.returnData.slice(2, 66));
  // Behind a short answer stands what the reader had there itself.
  return a.returnData.slice(66, 66 + 2 * Number(size < 160n ? size : 160n));
}

/** The 32 bytes from `byte` on, as hex; null when there are not as many. */
function wordAt(data: string, byte: number): string | null {
  const found = data.slice(2 * byte, 2 * byte + 64);
  return found.length === 64 ? found : null;
}

function number(a: Answer): bigint | null {
  const found = wordAt(answered(a) ?? '', 0);
  return found === null ? null : toBig(found);
}

/** A number of decimals: 0 to 36, as the app takes them everywhere (readTokenInfo). */
function smallNumber(a: Answer): number | null {
  const n = number(a);
  return n !== null && n <= 36n ? Number(n) : null;
}

/** A token's symbol, as the app keeps one from a contract (nothing hidden, 12 characters at most). Some old tokens answer with 32 bytes of text (MKR). */
function text(a: Answer): string | null {
  let found = answered(a) ?? '';
  if (found.length > 64) {
    const at = toBig(found.slice(0, 64));
    const length = at < 160n ? wordAt(found, Number(at)) : null;
    if (length === null) return null;
    const from = 2 * Number(at) + 64;
    found = found.slice(from, from + 2 * Number(smaller(toBig(length), 160n)));
  }
  return cleanTokenText(hexToString(`0x${found}`), 12) || null;
}

/** What the transaction's logs say of the owner. */
type Logged = {
  /**
   * Every contract that logged something with the owner in it, NFTs' transfers and approvals aside. `net`: what its
   * ERC-20 transfers come to for them (above 0: arrives); `transfers`: whether it logged one at all, or only names them,
   * as WETH's Deposit does.
   */
  tokens: Map<string, { net: bigint; transfers: boolean }>;
  /** What came and went of each NFT (of each number, with ERC-1155). */
  nfts: { token: string; net: bigint }[];
  /** Tokens of theirs move that have a number and an amount as well (ERC-6909): nothing here tells how much that is. */
  uncounted: boolean;
  /** The contracts that log a move between others too, the coin's among them where it logs its moves as a token does. */
  others: Set<string>;
  /** What each address has more or less of afterwards: of each token, or of each number of one that has numbers. */
  moves: Map<string, Moves>;
  /** The amounts that each ERC-20 token moves in, transfer by transfer. */
  amounts: Map<string, bigint[]>;
};
/** `wrapped` and `unwrapped`: how much of a wrapped coin was made for coin, and given back for it. */
type Moves = { token: string; id: string | null; net: Map<string, bigint>; wrapped: bigint; unwrapped: bigint };
type Move = { id: string | null; from: string; to: string; amount: bigint };

/** What one log says that moves, and from whom to whom: `id` for a token that has numbers. Nothing where it logs no transfer. */
function movesOf(signature: string, topics: readonly string[], data: string): Move[] {
  if (signature === TRANSFER && topics.length !== 3) {
    // Some old tokens index nothing: all three parts are in the data then.
    const [from, to, amount] = topics.length === 2 ? [...topics, wordAt(data, 0)] : [wordAt(data, 0), wordAt(data, 32), wordAt(data, 64)];
    return from && to && amount ? [{ id: null, from, to, amount: toBig(amount) }] : [];
  }
  if (topics.length !== 3 || !TRANSFERS.has(signature)) return [];
  if (signature === TRANSFER) return [{ from: topics[0], to: topics[1], id: topics[2], amount: 1n }];
  if (signature === TRANSFER_NUMBERED) return [{ from: topics[0], to: topics[1], id: topics[2], amount: toBig(wordAt(data, 32) ?? '0') }];
  // ERC-1155's say first who moved it.
  const items = signature === TRANSFER_BATCH ? pairs(data) : [[wordAt(data, 0), wordAt(data, 32)]];
  return items.map(([id, count]) => ({ from: topics[1], to: topics[2], id, amount: toBig(count ?? '0') }));
}

function loggedOf(logs: readonly { address: Hex; topics: readonly Hex[]; data: Hex }[], me: string): Logged {
  const tokens: Logged['tokens'] = new Map();
  const nfts = new Map<string, Logged['nfts'][number]>();
  const moves: Logged['moves'] = new Map();
  const amounts: Logged['amounts'] = new Map();
  const others: Logged['others'] = new Set();
  let uncounted = false;
  const move = (token: string, { id, from, to, amount }: Move): Moves => {
    const key = `${token}:${id ?? ''}`;
    const all = moves.get(key) ?? { token, id, net: new Map<string, bigint>(), wrapped: 0n, unwrapped: 0n };
    moves.set(key, all);
    all.net.set(from, (all.net.get(from) ?? 0n) - amount);
    all.net.set(to, (all.net.get(to) ?? 0n) + amount);
    return all;
  };
  for (const log of logs) {
    const token = log.address.toLowerCase();
    const [signature, ...topics] = log.topics.map((t) => t.slice(2).toLowerCase());
    const data = log.data.slice(2).toLowerCase();
    const theirs = topics.includes(me) || data.includes(me);
    const moved = movesOf(signature, topics, data);
    for (const one of moved) {
      move(token, one);
      if (one.id !== null) continue;
      const list = amounts.get(token);
      if (list) list.push(one.amount);
      else amounts.set(token, [one.amount]);
    }
    if ((signature === WRAPPED || signature === UNWRAPPED) && topics.length === 1) {
      const amount = toBig(wordAt(data, 0) ?? '0');
      if (signature === WRAPPED) move(token, { id: null, from: NOBODY, to: topics[0], amount }).wrapped += amount;
      else move(token, { id: null, from: topics[0], to: NOBODY, amount }).unwrapped += amount;
    }
    if (TRANSFERS.has(signature)) {
      // ERC-1155 and ERC-6909 say as well who moved it, which can be the owner without its being theirs. Of the plain
      // ones, an amount of 0 moves nothing.
      const [from, to] = signature === TRANSFER_SINGLE || signature === TRANSFER_BATCH ? topics.slice(1) : topics;
      if (topics.length === 3 ? from !== me && to !== me : !theirs && /[^0]/.test(data)) others.add(token);
    }
    if (COIN_LOGS.has(token) || signature === APPROVAL || !theirs) continue;

    if (signature === TRANSFER_NUMBERED) {
      uncounted ||= topics[0] === me || topics[1] === me;
      continue;
    }
    if (topics.length === 3 && TRANSFERS.has(signature)) {
      for (const { id, from, to, amount } of moved) {
        const net = (nfts.get(`${token}:${id}`)?.net ?? 0n) + (to === me ? amount : 0n) - (from === me ? amount : 0n);
        nfts.set(`${token}:${id}`, { token, net });
      }
      continue;
    }

    const named = tokens.get(token) ?? { net: 0n, transfers: false };
    tokens.set(token, named);
    for (const { from, to, amount } of moved) {
      named.transfers = true;
      if (to === me) named.net += amount;
      if (from === me) named.net -= amount;
    }
  }
  return { tokens, nfts: [...nfts.values()], uncounted, others, moves, amounts };
}

/** A TransferBatch's numbers with their amounts: two lists of one length. None when they are not that. */
function pairs(data: string): (string | null)[][] {
  const [ids, counts] = [0, 32].map((at) => {
    // Where the list stands, and how long it is: a hostile contract can say anything there.
    const start = wordAt(data, at);
    const from = start !== null && toBig(start) < BigInt(data.length) ? Number(toBig(start)) : data.length;
    const length = toBig(wordAt(data, from) ?? '0');
    return length * 64n < BigInt(data.length) ? Array.from({ length: Number(length) }, (_, i) => wordAt(data, from + 32 + 32 * i)) : [];
  });
  return ids.length === counts.length ? ids.map((id, i) => [id, counts[i]]) : [];
}

/** What the second request reads, or null when nothing is missing: tokens the wallet knows before those anyone can make up, and what leaves first. */
function tokensToRead({ read, logged }: Attempt, o: TrialOptions): string[] | null {
  const missing = [...logged.tokens].filter(([t]) => !read.has(t)).map(([token, { net }]) => ({ token, rank: (o.knows(token) ? 0 : 3) + (net < 0n ? 0 : net > 0n ? 1 : 2) }));
  if (!missing.length) return null;
  return [...read.keys(), ...missing.sort((a, b) => a.rank - b.rank).map((m) => m.token)].slice(0, MAX_TOKENS);
}

const GWEI = 1_000_000_000n;
/** To the nearest gwei: that takes out the trial's own fee (PRICE), which some nodes take from the balance and others do not. */
const toGwei = (x: bigint): bigint => (x < 0n ? -toGwei(-x) : ((x + GWEI / 2n) / GWEI) * GWEI);

/** What rounding makes of an amount on its way through several contracts, at the most: some tokens count in shares of their own (stETH: a unit or two each time). */
const ROUNDED = 10n;

/**
 * Whether more of something moves between others than what leaves the owner and what comes to them explains, which can be
 * what they have deposited, or a loan in their name, that goes to someone else. In an exchange nothing does: what they
 * give stays at one end, and what they get comes from the other. What it passes through on its way does, however, a third
 * token or a fee: no log tells who is paid for what, and a payout to a thief can be made to look like such a stop.
 * `given`: how much coin the owner has less afterwards (below 0: more). The coin itself is logged on few networks, so that
 * of a wrapped one only what they did not give, or get, comes from others or goes to them.
 */
function unexplained(moves: Logged['moves'], me: string, given: bigint, o: TrialOptions): boolean {
  return [...moves.values()].some(({ token, id, net, wrapped, unwrapped }) => {
    let [lost, gained] = [0n, 0n];
    for (const [who, more] of net) {
      if (who === me || who === NOBODY) continue;
      if (more < 0n) lost -= more;
      else gained += more;
    }
    const wraps = !!o.wraps?.(token);
    if (wraps) {
      lost += larger(wrapped - larger(given, 0n), 0n);
      gained += larger(unwrapped - larger(-given, 0n), 0n);
    }
    const own = net.get(me) ?? 0n;
    const paid = id === null ? (o.paid?.get(token) ?? 0n) : 0n;
    // (The coin's own amounts are told to the gwei here: toGwei.)
    return smaller(lost - larger(own, 0n), gained - larger(-own, 0n)) - paid > (wraps ? GWEI : id === null ? ROUNDED : 0n);
  });
}

/**
 * What the owner owes more of, by the balance of a debt token (`token`): as much of what it lends. Which token that is, it
 * was not asked. But who lends it pays it out: it is the one token the wallet knows, with the same decimals, of which the
 * transaction moves as much. Where that is none, or two, the debt has no name and no decimals here.
 */
function lentAs(token: string, amount: bigint, decimals: number | null, { amounts }: Logged, o: TrialOptions): Flow {
  const lent = [...amounts].flatMap(([address, moved]) => {
    const known = o.knows(address);
    const same = known?.decimals === decimals && moved.some((x) => x - amount <= ROUNDED && amount - x <= ROUNDED);
    return known && same ? [{ token: getAddress(address), amount, symbol: known.symbol, decimals: known.decimals, listed: true }] : [];
  });
  return lent.length === 1 ? lent[0] : { token: getAddress(token), amount, symbol: null, decimals: null, listed: false };
}

/** All of something, of which a share is taken (as payee.ts's FEE_ALL). */
const WHOLE = 10n ** 18n;

/**
 * What the call's fees come to (TrialOptions.fees): what those who take have more of afterwards. Said only where that is
 * their share of all there was: of what the owner gives (`out`), or of what comes to them with what was taken of it
 * (`into`). Where it is less, one of them passes it on at once, and the rest would look like all of it; where it is more,
 * they are paid something besides, or only a part of it all is seen (a token on its way through the trade). The share says
 * it then, alone; so too where one fee is of a token the wallet does not know, where they are of two kinds of money, and
 * where another kind goes, or comes, beside that of the fee: a site can have just so much of a token on its way come back
 * to the owner that the little its taker keeps of it looks like the share of it all.
 */
function feesIn({ logged, takers }: Attempt, { fees, coin, knows, wraps }: TrialOptions, out: readonly Flow[], into: readonly Flow[]): Flow[] {
  if (!fees?.share) return [];
  const flows = fees.of.flatMap((token): Flow[] => {
    const known = token === zeroAddress ? coin : knows(token.toLowerCase());
    const net = logged.moves.get(`${token.toLowerCase()}:`)?.net;
    const more = (a: Address, i: number) => (token === zeroAddress ? (takers[i] ? takers[i].after - takers[i].before : 0n) : (net?.get(word(a)) ?? 0n));
    const amount = fees.to.reduce((sum, a, i) => sum + larger(more(a, i), 0n), 0n);
    return known ? [{ token: token === zeroAddress ? null : token, amount, symbol: known.symbol, decimals: known.decimals, listed: true }] : [];
  });
  if (flows.length < fees.of.length) return [];
  /** The coin and its wrapped form are the same money. */
  const moneyOf = (f: Flow) => (f.token === null || wraps?.(f.token.toLowerCase()) ? '' : f.token.toLowerCase());
  const sum = (list: readonly Flow[], money: string) => list.reduce((all, f) => (moneyOf(f) === money ? all + f.amount : all), 0n);
  const [money, second] = new Set(flows.map(moneyOf));
  const taken = sum(flows, money);
  const [given, come] = [sum(out, money), sum(into, money) + taken];
  const all = larger(given, come);
  if (second !== undefined || all === 0n) return [];
  // (What comes back of a money that goes, as of coin sent along, is no other that comes.)
  const [side, across] = given > come ? [out, into] : [into, out];
  if (side.map(moneyOf).some((x) => x !== money && sum(side, x) > sum(across, x))) return [];
  const part = (taken * WHOLE) / all;
  const rounded = 1n + ((money ? ROUNDED : GWEI) * WHOLE) / all;
  // A little less than the share is let through as well, for a token that takes a trace of each transfer itself. (No more
  // than of 5 %, past which nobody's honest fee is told to the unit.)
  const some = smaller(fees.share, WHOLE / 20n);
  const trace = (some * some) / (2n * WHOLE);
  return part + trace + rounded >= fees.share && part <= fees.share + rounded ? ordered(flows.filter((f) => f.amount > 0n)) : [];
}

/** What a request showed, as what leaves the owner and what comes. */
function seen(tried: Attempt, tx: TxRequest, o: TrialOptions): Seen {
  const { coin, read, logged } = tried;
  const out: Flow[] = [];
  const into: Flow[] = [];
  const owed: Flow[] = [];
  /** What the owner had of each that leaves, where that was read. */
  const had = new Map<Flow, bigint>();
  // The coin sent along leaves whatever happens, and what comes back of it (a refund) comes in. Sent to oneself, it does not leave.
  const sent = isSelf(tx) ? 0n : tx.value;
  const beyond = toGwei(coin.before - coin.after - sent);
  const itself = { token: null, symbol: o.coin.symbol, decimals: o.coin.decimals, listed: true };
  if (sent > 0n || beyond > 0n) out.push({ ...itself, amount: sent + larger(beyond, 0n) });
  if (beyond < 0n) into.push({ ...itself, amount: -beyond });

  let more = logged.uncounted;
  for (const token of new Set([...read.keys(), ...logged.tokens.keys()])) {
    const known = o.knows(token);
    const { net, transfers } = logged.tokens.get(token) ?? { net: 0n, transfers: false };
    const said = read.get(token);
    const balance = said?.balance;
    if (!known) {
      if (!balance && net !== 0n) more = true;
      // The coin itself under a token's address (Polygon's, and the like on added networks): told above.
      if (balance?.before === coin.before && balance.after === coin.after) continue;
      if (said?.debt) {
        if (balance && balance.after > balance.before) owed.push(lentAs(token, balance.after - balance.before, said.decimals, logged, o));
        continue;
      }
      // With no decimals and no such transfer logged it is no token, but a collection of NFTs, or a service's own count of what lies in it.
      if (!transfers && !said?.decimals) continue;
    }
    // What a token logs is its own say: taken only from one the wallet knows, where its balance could not be read.
    const change = balance ? balance.after - balance.before : known ? net : 0n;
    if (change === 0n) continue;
    const words = known ?? { symbol: said?.symbol ?? null, decimals: said?.decimals ?? null };
    const flow = { token: getAddress(token), amount: change < 0n ? -change : change, symbol: words.symbol, decimals: words.decimals, listed: !!known };
    (change < 0n ? out : into).push(flow);
    if (balance) had.set(flow, balance.before);
  }
  // A site, or a node that lies, can have specks of other tokens leave beside the one that matters: that is the one of
  // which more of what the owner has goes. (One whose balance was not read counts as all of it.)
  const allOf = (f: Flow) => had.get(f) ?? f.amount;
  const byPart = (a: Flow, b: Flow) => {
    const more = b.amount * allOf(a) - a.amount * allOf(b);
    return more > 0n ? 1 : more < 0n ? -1 : 0;
  };
  // How many NFTs of each collection leave, and how many come: one that comes and goes again is neither.
  const [nftsOut, nftsIn] = [-1n, 1n].map((sign): NftFlow[] => {
    const counts = new Map<string, bigint>();
    for (const { token, net } of logged.nfts) if (net * sign > 0n) counts.set(token, (counts.get(token) ?? 0n) + net * sign);
    if (counts.size > MAX_COLLECTIONS) more = true;
    return [...counts].slice(0, MAX_COLLECTIONS).map(([token, count]) => ({ token: getAddress(token), count }));
  });
  // Where nothing leaves the owner, any move between others may be it, but for what the call says that it pays.
  const elsewhere = !out.length && !nftsOut.length && [...logged.others].some((token) => !o.paid?.has(token));
  const others = elsewhere || (!o.exchange && unexplained(logged.moves, word(tx.from), sent + beyond, o));
  // (Nor is there an amount to say beside the share where something goes or comes that is not told in these: an NFT, say, may
  // be what the trade was for.)
  const fee = nftsOut.length || nftsIn.length || more || owed.length ? [] : feesIn(tried, o, out, into);
  return { kind: 'seen', out: ordered(out.sort(byPart)), in: ordered(into), nftsOut, nftsIn, ...(more ? { more } : null), ...(others ? { others } : null), ...(owed.length ? { owed } : null), ...(fee.length ? { fee } : null) };
}

const ordered = (flows: Flow[]): Flow[] => [...flows.filter((f) => f.token === null), ...flows.filter((f) => f.token && f.listed), ...flows.filter((f) => !f.listed)];

/** Whether the node did not even try, as the sender has too little coin: by the code the standard gives it, or its words. (Base's nodes try it, and the call itself fails.) */
function cannotPay(e: unknown): boolean {
  // viem wraps what the node said (`details`) in errors of its own, each the cause of the one around it: a few at the most.
  let error = e as { code?: unknown; details?: unknown; cause?: unknown } | null | undefined;
  for (let i = 0; i < 9 && error; i++, error = error.cause as typeof error) {
    if (error.code === -38014 || (typeof error.details === 'string' && /insufficient funds/i.test(error.details))) return true;
  }
  return false;
}

const larger = (a: bigint, b: bigint) => (a > b ? a : b);
const smaller = (a: bigint, b: bigint) => (a < b ? a : b);
const keyOf = (f: { token: Address | null }) => f.token?.toLowerCase() ?? '';

const CERTAINTY = { unknown: 0, fails: 1, seen: 2 };

/**
 * What two nodes say that the fee comes to: the larger where they say as good as the same, a hundredth apart at the most
 * (one can be a block behind). Nothing where not, or where only one says it, which could put any amount there: the share
 * stands in the call, and says it alone then.
 */
function sameFee(a: readonly Flow[] = [], b: readonly Flow[] = []): Flow[] {
  const both = a.flatMap((x) => {
    const y = b.find((f) => keyOf(f) === keyOf(x));
    if (!y) return [];
    const [more, less] = [larger(x.amount, y.amount), smaller(x.amount, y.amount)];
    return (more - less) * 100n <= more ? [{ ...sameWords(x, y), amount: more }] : [];
  });
  return both.length === a.length && a.length === b.length ? both : [];
}

/**
 * Two nodes' answers as one, the worse of what they say: all that either saw leave or be borrowed, by the larger amount,
 * and only what both saw come, by the smaller. One that saw it go through goes before one that says it fails, and that
 * one before one that could not try it.
 */
export function worstOf(a: Trial, b: Trial): Trial {
  if (a.kind !== 'seen' || b.kind !== 'seen') return CERTAINTY[b.kind] > CERTAINTY[a.kind] ? b : a;
  const most = (x: Flow, y: Flow): Flow => ({ ...sameWords(x, y), amount: larger(x.amount, y.amount) });
  const least = (x: Flow, y: Flow): Flow => ({ ...sameWords(x, y), amount: smaller(x.amount, y.amount) });
  const out = ordered(either(a.out, b.out, most));
  const nftsOut = either(a.nftsOut, b.nftsOut, (x, y) => ({ ...x, count: larger(x.count, y.count) }));
  const owed = either(a.owed ?? [], b.owed ?? [], most);
  const fee = sameFee(a.fee, b.fee);
  return {
    kind: 'seen',
    out,
    in: ordered(both(a.in, b.in, least)),
    nftsOut,
    nftsIn: both(a.nftsIn, b.nftsIn, (x, y) => ({ ...x, count: smaller(x.count, y.count) })),
    ...(a.more || b.more ? { more: true } : null),
    ...(a.others || b.others ? { others: true } : null),
    ...(owed.length ? { owed } : null),
    ...(fee.length ? { fee } : null),
  };
}

/** What is in both lists, each token once. */
function both<T extends { token: Address | null }>(a: T[], b: T[], one: (x: T, y: T) => T): T[] {
  const others = new Map(b.map((f) => [keyOf(f), f]));
  return a.flatMap((f) => {
    const other = others.get(keyOf(f));
    return other ? [one(f, other)] : [];
  });
}

/** What is in either list, each token once, by the better of its two places: what one node puts first is not to stand behind all that the other makes up. */
function either<T extends { token: Address | null }>(a: T[], b: T[], one: (x: T, y: T) => T): T[] {
  const found = new Map<string, { f: T; place: number }>();
  for (const list of [a, b]) {
    list.forEach((f, i) => {
      const was = found.get(keyOf(f));
      found.set(keyOf(f), was ? { f: one(was.f, f), place: Math.min(was.place, i) } : { f, place: i });
    });
  }
  return [...found.values()].sort((x, y) => x.place - y.place).map(({ f }) => f);
}

/**
 * A token as two nodes describe it. What one the wallet does not know calls itself, and its decimals, stand only where
 * both say the same: 6 decimals in place of 18 make a fortune of dust, and the other way round dust of a fortune.
 */
function sameWords(a: Flow, b: Flow): Flow {
  if (a.listed || b.listed) return a.listed ? a : b;
  return { ...a, symbol: a.symbol === b.symbol ? a.symbol : null, decimals: a.decimals === b.decimals ? a.decimals : null, ...(a.posing || b.posing ? { posing: true } : null) };
}

/**
 * Whether a second look, taken when the owner has swiped, is worse than what the sheet had said: more leaves or is
 * borrowed (something that was not shown, or over a hundredth more), tokens move between others only now, it would fail
 * now, or nothing can be read any more. Also when what was to come in is gone, or less by over a tenth: a contract that
 * pays only until the owner has looked is a known trick. (Not what the site's fee comes to: its share stands in the call.)
 */
export function worseThan(shown: Trial, now: Trial): boolean {
  if (now.kind !== 'seen') return now.kind !== shown.kind;
  const was = shown.kind === 'seen' ? shown : NOTHING;
  if ((now.more && !was.more) || (now.others && !was.others)) return true;
  const [before, after] = [was, now].map((t) => ({ out: amounts(t.out), in: amounts(t.in), nftsOut: amounts(t.nftsOut), nftsIn: amounts(t.nftsIn), owed: amounts(t.owed ?? []) }));
  const of = (list: ReadonlyMap<string, bigint>, key: string) => list.get(key) ?? 0n;
  const moreLeaves = (['out', 'owed'] as const).some((way) => [...after[way]].some(([key, amount]) => amount * 100n > of(before[way], key) * 101n));
  const lessComes = [...before.in].some(([key, amount]) => {
    // Less what leaves of the same (the coin sent along, with a refund): below 0 it leaves, all told.
    const [came, comes] = [amount - of(before.out, key), of(after.in, key) - of(after.out, key)];
    return comes < came - (came < 0n ? -came / 100n : came / 10n);
  });
  return moreLeaves || lessComes || [...after.nftsOut].some(([key, count]) => count > of(before.nftsOut, key)) || [...before.nftsIn].some(([key, count]) => count > of(after.nftsIn, key));
}

const amounts = (list: readonly (Flow | NftFlow)[]): ReadonlyMap<string, bigint> => new Map(list.map((f) => [keyOf(f), 'count' in f ? f.count : f.amount]));
