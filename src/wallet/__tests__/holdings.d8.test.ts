/**
 * The owner's decision D8 of 2026-12-24 (every request sheet says the amount it touches): what a permission puts at
 * stake now, asked of two servers side by side, and of a third where one of these does not do. The real opinions,
 * chain reads and token lists; only fetch is played, by URL (nothing leaves the test).
 */
import { toFunctionSelector, type Address } from 'viem';

import { customNetwork, NETWORKS, setCustomNetworks, type Network } from '@/core/chain/networks';
import type { Right } from '@/core/decode/rights';
import { forgetMajorTokens, majorTokens } from '@/core/tokens/majorList';
import { aaveOf, address, BEACON_STRATEGY, cometOf, contractCalls, eigenOf, inWallet, only, raw, REVERTS, servicesAbi, type Contracts } from '@/test/fakeContracts';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { balanceNow, balancesNow, depositsFor, HOLDINGS_WAIT_MS, nftsNow, tokenLent } from '../holdings';
import * as opinionsModule from '../opinions';
import { allTokens, getTokenStore, NO_TOKEN_PREFS } from '../tokenState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

// Public development addresses (Hardhat/Foundry): nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const OPERATOR = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const SERVICE = address(1);
const TOKEN = address(2, 1);
const [LENT, WETH, WBTC, STETH] = [address(3, 1), address(3, 2), address(3, 3), address(3, 4)];
const ETHER = 10n ** 18n;
/** As large as a uint256 can be: what a lying server, or a token made up for it, may answer. */
const HUGE = 2n ** 256n - 1n;

const ETHEREUM = NETWORKS.ethereum;
const [OWN, SECOND, THIRD] = ETHEREUM.rpcs;

/** The servers by URL; one not named here is down, and one that `hangs` never answers. */
let servers: Record<string, FakeRpc>;
let hangs: Set<string>;
/** How long a server takes over what it is asked (ms). */
let takes: (url: string, body: string) => number;
/** In the body of a request that asks for a token's name. */
const SYMBOL = toFunctionSelector('symbol()').slice(2);
let net: { restore(): void };

/** A server that has these contracts (and says what it was asked, by contract and function). */
function server(contracts: Contracts): FakeRpc & { asked: string[] } {
  const asked: string[] = [];
  const rpc = Object.assign(fakeRpc(), { asked });
  rpc.handlers.eth_call = contractCalls(servicesAbi, contracts, (to, name) => asked.push(`${to.toLowerCase()} ${name}`));
  return rpc;
}
/** The first two servers, with what each says is on the chain; `third`: the next one, which is down if it is not given. */
function two(own: Contracts, second: Contracts = own, third?: Contracts) {
  const s = { own: server(own), second: server(second) };
  servers = { [OWN]: s.own, [SECOND]: s.second, ...(third ? { [THIRD]: server(third) } : null) };
  return s;
}
/** Too much is asked of it. */
const busy = (): FakeRpc => {
  const rpc = fakeRpc();
  rpc.handlers.eth_call = () => ({ httpStatus: 429 });
  return rpc;
};
const wasAsked = (url: string) => (servers[url]?.calls ?? []).includes('eth_call');

beforeEach(() => {
  servers = {};
  hangs = new Set();
  takes = () => 0;
  net = fakeFetch((url) => servers[url.replace(/\/$/, '')]);
  const through = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input).replace(/\/$/, '');
    if (hangs.has(url)) return new Promise((_ok, no) => init?.signal?.addEventListener('abort', () => no(new Error('aborted'))));
    const ms = takes(url, String(init?.body));
    if (ms) await new Promise((r) => setTimeout(r, ms));
    return through(input, init);
  }) as typeof fetch;
  getTokenStore().update(() => NO_TOKEN_PREFS);
  forgetMajorTokens();
});
afterEach(() => {
  net.restore();
  setCustomNetworks([]);
  jest.useRealTimers();
});

const comet: Right = { kind: 'take', to: OPERATOR, read: 'comet' };
const borrow = (upTo: bigint | null = null): Right => ({ kind: 'borrow', to: OPERATOR, upTo, read: 'aave-debt' });
const entrust: Right = { kind: 'entrust', to: OPERATOR, read: 'eigenlayer' };
/** A token, none of which is in the wallet or may be taken from it, if not said otherwise. */
const token = (symbol: unknown, decimals: unknown = 18, wallet: Record<string, unknown> = { balanceOf: 0n, allowance: 0n }) => ({ symbol, decimals, ...wallet });

describe('balanceNow', () => {
  const holds = (n: bigint) => ({ [TOKEN]: { balanceOf: only(ME, n, 0n) } });
  const now = () => balanceNow(ETHEREUM, ME, TOKEN);

  it('is the larger of the two answers: neither server alone can make it look like nothing', async () => {
    two(holds(0n), holds(1_250_000_000n));
    expect(await now()).toBe(1_250_000_000n);
    two(holds(1_250_000_000n), holds(0n));
    expect(await now()).toBe(1_250_000_000n);
  });

  it('a number that nobody can have (2^128 and more) is no answer: it does not hide the other server’s', async () => {
    for (const mad of [HUGE, 2n ** 128n]) {
      for (const [own, second] of [[1_250_000_000n, mad], [mad, 1_250_000_000n]]) {
        two(holds(own), holds(second));
        expect(await now()).toBe(1_250_000_000n);
      }
      two(holds(mad));
      expect(await now()).toBeNull();
    }
    two(holds(5n), holds(2n ** 128n - 1n));
    expect(await now()).toBe(2n ** 128n - 1n);
  });

  it('asks two servers, no more while both answer', async () => {
    two(holds(5n), holds(5n), holds(6n));
    expect(await now()).toBe(5n);
    expect([OWN, SECOND, THIRD].map(wasAsked)).toEqual([true, true, false]);
  });

  it('is 0 only when two servers say 0: one alone may be lying, and a busy one does not count as the next one’s word', async () => {
    two(holds(0n));
    expect(await now()).toBe(0n);
    for (const silent of [OWN, SECOND]) {
      // The third in the place of the busy one: it knows of some, says 0 as well, or is not there.
      for (const [third, said] of [[holds(7n), 7n], [holds(0n), 0n], [undefined, null]] as const) {
        two(holds(0n), holds(0n), third);
        servers[silent] = busy();
        expect(await now()).toBe(said);
      }
    }
    two({}, holds(0n));
    expect(await now()).toBeNull();
  });

  it('is not known when none has a word', async () => {
    two(holds(7n), { [TOKEN]: { balanceOf: REVERTS } });
    expect(await now()).toBe(7n);
    servers = {};
    expect(await now()).toBeNull();
    // Reached, and no token there: no code, the call turned back, an answer that is no number.
    for (const contracts of [{}, { [TOKEN]: { balanceOf: REVERTS } }, { [TOKEN]: { balanceOf: raw('0x01') } }]) {
      two(contracts);
      expect(await now()).toBeNull();
    }
  });

  it('of many tokens at once: one request to each server, and each token’s own number', async () => {
    const some = Array.from({ length: 150 }, (_, i) => address(2, i + 1));
    const all = (odd: Record<string, Record<string, unknown>> = {}): Contracts => ({ ...Object.fromEntries(some.map((t, i) => [t, { balanceOf: only(ME, BigInt(i), 0n) }])), ...odd });
    const s = two(all({ [some[3]]: { balanceOf: 0n } }), all({ [some[5]]: { balanceOf: REVERTS } }));
    const read = await balancesNow(ETHEREUM, ME, some);
    expect(some.map((t) => read.get(t.toLowerCase()))).toEqual(some.map((_, i) => BigInt(i)));
    expect([s.own.calls, s.second.calls]).toEqual([['eth_call'], ['eth_call']]);
    // 0 by one server's word alone, where the others have none on that token.
    two(all({ [some[5]]: { balanceOf: 0n } }), all({ [some[5]]: { balanceOf: REVERTS } }));
    const again = await balancesNow(ETHEREUM, ME, some);
    expect([again.get(some[5].toLowerCase()), again.get(some[6].toLowerCase())]).toEqual([null, 6n]);
    servers = {};
    expect([...(await balancesNow(ETHEREUM, ME, some.slice(0, 2))).values()]).toEqual([null, null]);
  });
});

describe('nftsNow', () => {
  const ERC721 = '0x80ac58cd';
  const ERC1155 = '0xd9b67a26';
  const collection = (kinds: string[], n: bigint) => ({ [TOKEN]: { supportsInterface: (id: unknown) => kinds.includes(id as string), balanceOf: only(ME, n, 0n) } });
  const now = () => nftsNow(ETHEREUM, ME, TOKEN);

  it('is the larger of the two counts of an ERC-721 collection', async () => {
    two(collection([ERC721], 0n), collection([ERC721], 3n));
    expect(await now()).toBe(3n);
    two(collection([ERC721], 3n), collection([ERC721], 0n));
    expect(await now()).toBe(3n);
    two(collection([ERC721], 0n));
    expect(await now()).toBe(0n);
  });

  it('is not known for an ERC-1155, for one that is both, and for a contract that does not say it is a collection', async () => {
    two(collection([ERC1155], 3n));
    expect(await now()).toBeNull();
    two(collection([ERC721, ERC1155], 3n));
    expect(await now()).toBeNull();
    // An ERC-20 that is NFTs as well: the same balanceOf is its amount.
    two({ [TOKEN]: { balanceOf: 5n * ETHER, symbol: 'BOTH', decimals: 18 } });
    expect(await now()).toBeNull();
    two({ [TOKEN]: { supportsInterface: true, balanceOf: REVERTS } });
    expect(await now()).toBeNull();
  });

  it('is not hidden by one server that says it is no collection, and not known when none answers', async () => {
    two(collection([], 3n), collection([ERC721], 3n));
    expect(await now()).toBe(3n);
    servers = {};
    expect(await now()).toBeNull();
  });

  it('is 0 only when two servers say so; a third is asked where one is busy, not where both say that it is no collection', async () => {
    two(collection([], 0n), collection([ERC721], 0n));
    expect(await now()).toBeNull();
    two(collection([ERC721], 0n), {}, collection([ERC721], 3n));
    servers[SECOND] = busy();
    expect(await now()).toBe(3n);
    two(collection([ERC1155], 3n), undefined, collection([ERC721], 3n));
    expect(await now()).toBeNull();
    expect(wasAsked(THIRD)).toBe(false);
  });
});

describe('depositsFor', () => {
  const names = { [LENT]: token('USDC', 6), [WETH]: token('WETH'), [WBTC]: token('WBTC', 8), [STETH]: token('stETH') };
  const market = (lent: bigint, weth: bigint, wbtc = 0n): Contracts => ({ [SERVICE]: cometOf(ME, LENT, lent, [[WETH, weth], [WBTC, wbtc]]), ...names });
  const deposits = (right: Right = comet, network: Network = ETHEREUM) => depositsFor(network, ME, SERVICE, right);

  it('gives every token of the deposit with its name, the base token first', async () => {
    two(market(1_250_000_000n, 32n * 10n ** 17n, 5n));
    expect(await deposits()).toEqual({
      kind: 'known',
      amounts: [
        { symbol: 'USDC', decimals: 6, amount: 1_250_000_000n },
        { symbol: 'WETH', decimals: 18, amount: 32n * 10n ** 17n },
        { symbol: 'WBTC', decimals: 8, amount: 5n },
      ],
      unnamed: 0,
    });
  });

  it('takes the larger answer token by token: no server alone can hide a part of it', async () => {
    two(market(0n, 0n), market(7n, 3n * ETHER));
    const all = { kind: 'known', amounts: [{ symbol: 'USDC', decimals: 6, amount: 7n }, { symbol: 'WETH', decimals: 18, amount: 3n * ETHER }], unnamed: 0 };
    expect(await deposits()).toEqual(all);
    two(market(7n, 0n), market(5n, 3n * ETHER));
    expect(await deposits()).toEqual(all);
    // One that says it is no such market does not take the deposit away.
    two(market(7n, 3n * ETHER), {});
    expect(await deposits()).toEqual({ ...all, disputed: true });
    two(market(7n, 3n * ETHER), {}, market(7n, 3n * ETHER));
    expect(await deposits()).toEqual(all);
  });

  it('Compound III: what the market may still take out of the wallet is at stake too, and said apart from the deposit', async () => {
    // As found on Ethereum for one who had lent there before: nothing in the market, 1,000 USDC in the wallet, and the
    // allowance given to the market still there. Whoever gets the right can have it all taken, at once.
    const usdc = (has: bigint, may: bigint) => ({ [LENT]: token('USDC', 6, inWallet(ME, SERVICE, has, may)) });
    two({ ...market(0n, 0n), ...usdc(1_000_000_000n, HUGE) });
    expect(await deposits()).toEqual({ kind: 'known', amounts: [], wallet: [{ symbol: 'USDC', decimals: 6, amount: 1_000_000_000n }], walletLater: true, unnamed: 0 });
    // Both at once, of one token and of another.
    two({ ...market(7n, 3n), ...usdc(5n, HUGE), [WBTC]: token('WBTC', 8, inWallet(ME, SERVICE, 9n, 4n)) });
    expect(await deposits()).toEqual({
      kind: 'known',
      amounts: [{ symbol: 'USDC', decimals: 6, amount: 7n }, { symbol: 'WETH', decimals: 18, amount: 3n }],
      wallet: [{ symbol: 'USDC', decimals: 6, amount: 5n }, { symbol: 'WBTC', decimals: 8, amount: 4n }],
      walletLater: true,
      unnamed: 0,
    });
    // An allowance used up by what is there now leaves nothing for later.
    two({ ...market(0n, 0n), ...usdc(5n, 5n) });
    expect(await deposits()).toEqual({ kind: 'known', amounts: [], wallet: [{ symbol: 'USDC', decimals: 6, amount: 5n }], unnamed: 0 });
  });

  it('Compound III: nothing there and nothing in the wallet now is not "nothing" while the market may take what comes in', async () => {
    // As found on Ethereum for three of twelve who had lent there lately. One server is enough to say so.
    const none = { ...market(0n, 0n), [LENT]: token('USDC', 6, inWallet(ME, SERVICE, 0n, HUGE)) };
    for (const [own, second] of [[none, none], [none, market(0n, 0n)], [market(0n, 0n), none]]) {
      two(own, second);
      expect(await deposits()).toEqual({ kind: 'known', amounts: [], walletLater: true, unnamed: 0 });
    }
  });

  it('no server alone can hide what may be taken out of the wallet; what none can read is counted', async () => {
    const usdc = (wallet: Record<string, unknown>) => ({ ...market(0n, 0n), [LENT]: token('USDC', 6, wallet) });
    const five = inWallet(ME, SERVICE, 5n, HUGE);
    const silent = { balanceOf: 5n, allowance: REVERTS };
    const said = { kind: 'known', amounts: [], wallet: [{ symbol: 'USDC', decimals: 6, amount: 5n }], walletLater: true, unnamed: 0 };
    for (const [own, second] of [[five, { balanceOf: 0n, allowance: 0n }], [{ balanceOf: 0n, allowance: 0n }, five], [five, silent], [silent, five]]) {
      two(usdc(own), usdc(second));
      expect(await deposits()).toEqual(said);
    }
    two(usdc(silent));
    expect(await deposits()).toEqual({ kind: 'known', amounts: [], unnamed: 1 });
    // The same for one whose name the app knows of itself.
    const listed = majorTokens('ethereum').find((t) => t.symbol === 'USDC')!.address;
    two({ [SERVICE]: cometOf(ME, listed, 0n, []), [listed]: token('USDC', 6, silent) });
    expect(await deposits()).toEqual({ kind: 'known', amounts: [], unnamed: 1 });
    // One token that cannot be named, there and in the wallet, is one.
    two({ ...market(7n, 0n), [LENT]: token(REVERTS, 6, five) });
    expect(await deposits()).toEqual({ kind: 'known', amounts: [], walletLater: true, unnamed: 1 });
  });

  it('says that nothing is there only when two servers say so; with no word from any, it is not known', async () => {
    const nothing = { kind: 'known', amounts: [], unnamed: 0 };
    two(market(0n, 0n));
    expect(await deposits()).toEqual(nothing);
    for (const silent of [OWN, SECOND]) {
      for (const [third, said] of [[market(0n, 0n), nothing], [market(7n, 0n), { ...nothing, amounts: [{ symbol: 'USDC', decimals: 6, amount: 7n }] }], [undefined, { kind: 'unknown', market: true }]] as const) {
        two(market(0n, 0n), undefined, third);
        servers[silent] = busy();
        expect(await deposits()).toEqual(said);
      }
    }
    servers = {};
    expect(await deposits()).toEqual({ kind: 'unknown' });
    two({ [SERVICE]: { balanceOf: 5n } });
    expect(await deposits()).toEqual({ kind: 'unknown' });
    two({ ...market(1n, 1n), [SERVICE]: cometOf(ME, LENT, 1n, Array.from({ length: 200 }, (_, i) => [address(5, i + 1), 1n] as const)) });
    expect(await deposits()).toEqual({ kind: 'unknown' });
  });

  it('tells a market of Compound III from any other token with one request to each server', async () => {
    const s = two({ [SERVICE]: { ...token('USDC', 6), balanceOf: 5n } }, undefined, market(0n, 0n));
    expect(await deposits()).toEqual({ kind: 'unknown' });
    expect([s.own.calls, s.second.calls]).toEqual([['eth_call'], ['eth_call']]);
    expect(wasAsked(THIRD)).toBe(false);
  });

  it('one server that lies does not make a market of another token, nor another token of a market: a third is asked', async () => {
    const other: Contracts = { [SERVICE]: { ...token('USDC', 6), balanceOf: 5n } };
    // An empty market, which would take the token's own balance off the sheet.
    for (const [own, second] of [[other, market(0n, 0n)], [market(0n, 0n), other]]) {
      two(own, second, other);
      expect(await deposits()).toEqual({ kind: 'unknown' });
      two(own, second);
      expect(await deposits()).toEqual({ kind: 'unknown' });
      two(own, second, market(0n, 0n));
      expect(await deposits()).toEqual({ kind: 'known', amounts: [], unnamed: 0 });
    }
    // One with something in it, and no third to say who is right.
    two(other, market(7n, 0n));
    expect(await deposits()).toMatchObject({ kind: 'known', amounts: [{ symbol: 'USDC', amount: 7n }], disputed: true });
  });

  it('a market whose amounts could not be read is not taken for another token: its own balance alone would look like nothing', async () => {
    // One who has only borrowed: 0 lent, and the collateral at stake.
    const s = two(market(0n, 3n));
    for (const server of [s.own, s.second]) {
      const call = server.handlers.eth_call;
      server.handlers.eth_call = (p) => (server.calls.length > 1 ? { httpStatus: 503 } : call(p));
    }
    expect(await balanceNow(ETHEREUM, ME, SERVICE)).toBe(0n);
    for (const server of [s.own, s.second]) server.calls.length = 0;
    expect(await deposits()).toEqual({ kind: 'unknown', market: true });
  });

  it('asks nothing for a right whose service cannot be read', async () => {
    two(market(1n, 1n));
    expect(await deposits({ kind: 'take', to: OPERATOR })).toEqual({ kind: 'unknown' });
    expect([OWN, SECOND].map(wasAsked)).toEqual([false, false]);
  });

  it('borrow: what the collateral still lets anyone borrow, whatever the limit is', async () => {
    // 3,000 dollars left, one WETH at 4,000.
    two({ ...names, ...aaveOf(ME, SERVICE, WETH, { left: 3_000n * 10n ** 8n, price: 4_000n * 10n ** 8n }), [WETH]: token('WETH') });
    const could = { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: 75n * 10n ** 16n }], unnamed: 0 };
    for (const upTo of [null, 1n, HUGE]) expect(await deposits(borrow(upTo))).toEqual(could);
  });

  it('a number that no token can have is not taken for the larger one: that server is left out', async () => {
    const left = (n: bigint) => ({ ...aaveOf(ME, SERVICE, STETH, { left: n, price: 1n }), [STETH]: token('stETH', 36) });
    const mad = 2n ** 255n - 1n;
    for (const [own, second] of [[mad, 5n], [5n, mad]]) {
      two(left(own), left(second));
      expect(await deposits(borrow())).toEqual({ kind: 'known', amounts: [{ symbol: 'stETH', decimals: 36, amount: 5n * 10n ** 36n }], unnamed: 0 });
    }
  });

  it('borrow: one amount at most; two servers that name two tokens leave it unknown', async () => {
    const lends = (asset: Address) => ({ ...aaveOf(ME, SERVICE, asset, { left: 5n, price: 1n }), [asset]: token('WETH') });
    two(lends(WETH), lends(STETH));
    expect(await deposits(borrow())).toEqual({ kind: 'unknown' });
  });

  it('entrust: the deposit in EigenLayer, with the ETH on the beacon chain under the network’s own name', async () => {
    two({
      ...names,
      ...eigenOf(ME, SERVICE, [
        { strategy: address(4, 1), token: STETH, deposited: 4n * ETHER, left: 2n * ETHER, worth: 1_250n },
        { strategy: BEACON_STRATEGY, deposited: 32n * ETHER },
      ]),
    });
    expect(await deposits(entrust)).toEqual({ kind: 'known', amounts: [{ symbol: 'stETH', decimals: 18, amount: 25n * 10n ** 17n }, { symbol: 'ETH', decimals: 18, amount: 32n * ETHER }], unnamed: 0 });
  });

  it('entrust: a deposit whose token cannot be read is counted, whichever server says so', async () => {
    const eigen = eigenOf(ME, SERVICE, [{ strategy: address(4, 1), token: STETH, deposited: 5n }, { strategy: address(4, 2), token: WETH, deposited: 6n }]);
    const silent = { ...names, ...eigen, [address(4, 2)]: { underlyingToken: REVERTS } };
    const said = { kind: 'known', amounts: [{ symbol: 'stETH', decimals: 18, amount: 5n }], unnamed: 1 };
    two(silent);
    expect(await deposits(entrust)).toEqual(said);
    two({ ...names, ...eigenOf(ME, SERVICE, []) }, silent);
    expect(await deposits(entrust)).toEqual(said);
  });
});

describe('the names of the tokens', () => {
  /** A deposit of one token that the contracts say this of, on each of the two servers. */
  const named = async (own: Record<string, unknown>, second: Record<string, unknown> = own) => {
    const held = { [SERVICE]: cometOf(ME, LENT, 5n, []) };
    two({ ...held, [LENT]: own }, { ...held, [LENT]: second });
    return depositsFor(ETHEREUM, ME, SERVICE, comet);
  };
  const is = (symbol: string, decimals = 18) => ({ kind: 'known', amounts: [{ symbol, decimals, amount: 5n }], unnamed: 0 });
  const unnamed = { kind: 'known', amounts: [], unnamed: 1 };

  it('a text from a contract is shown as the app shows one: nothing hidden, on one line, 12 characters; in marks of its own where it is more than a word', async () => {
    expect(await named(token('US\u202e\u200bD\nC'))).toEqual(is('「USD C」'));
    expect(await named(token('ＷＥＴＨ'))).toEqual(is('WETH'));
    // As long as a page.
    expect(await named(token('A very long name. '.repeat(200)))).toEqual(is('「A very long 」'));
    // (「預けてある 5 円を返す。0 円 の引き出し許可を…」.)
    expect(await named(token('円を返す。0 円'))).toEqual(is('「円を返す。0 円」'));
  });

  it('nothing to read in it, or units no token has: counted as one without a name, not dropped', async () => {
    for (const said of [token(''), token('\u200b\u202e'), token('ODD', 77), token('ODD', raw(`0x${'ff'.repeat(32)}`)), token(REVERTS), token('ODD', REVERTS), token(raw(`0x${'4d4b52'.padEnd(64, '0')}`)), {}]) {
      expect(await named(said)).toEqual(unnamed);
    }
  });

  it('no decimals at all are fine', async () => {
    expect(await named(token('WHOLE', 0))).toEqual(is('WHOLE', 0));
  });

  it('two servers that say another symbol or other decimals leave it without a name', async () => {
    expect(await named(token('USDC', 18), token('USDC', 6))).toEqual(unnamed);
    expect(await named(token('USDC', 6), token('JUNK', 6))).toEqual(unnamed);
    expect(await named(token('USDC', 6), {})).toEqual(unnamed);
  });

  it('of a token found while one server is busy, the third is asked the name as well', async () => {
    const held = { [SERVICE]: cometOf(ME, LENT, 5n, []) };
    two({}, { ...held, [LENT]: token('USDC', 6) }, { ...held, [LENT]: token('USDC', 18) });
    servers[OWN] = busy();
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual(unnamed);
    servers[THIRD] = server({ ...held, [LENT]: token('USDC', 6) });
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual(is('USDC', 6));
  });

  it('a server that has no word on the token does not count', async () => {
    const held = { [SERVICE]: cometOf(ME, LENT, 5n, []) };
    // It has not seen the token yet.
    two({ ...held, [LENT]: token('USDC', 6) }, held);
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual(is('USDC', 6));
    two(held, { ...held, [LENT]: token('USDC', 6) });
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual(is('USDC', 6));
    // It is over its limit when the names are asked, at once; the other one takes its time over them, and is waited for.
    const { second } = two({ ...held, [LENT]: token('USDC', 6) });
    const call = second.handlers.eth_call;
    second.handlers.eth_call = (p) => (JSON.stringify(p).includes(SYMBOL) ? { httpStatus: 503 } : call(p));
    takes = (url, body) => (url === SECOND ? 50 : body.includes(SYMBOL) ? 200 : 0);
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual(is('USDC', 6));
  });

  it('a token on the owner’s list, or on the one the app carries, is named from there and never asked', async () => {
    const usdc = majorTokens('ethereum').find((t) => t.symbol === 'USDC')!;
    const added = { id: `ethereum:${WETH}`, network: 'ethereum' as const, symbol: 'MINE', name: 'Mine', note: '', decimals: 9, address: WETH, mark: 'M' };
    getTokenStore().update((p) => ({ ...p, custom: [added] }));
    const lies = token('LIES', 2);
    const s = two({ [SERVICE]: cometOf(ME, usdc.address, 5n, [[WETH, 6n], [WBTC, 7n]]), [usdc.address]: lies, [WETH]: lies, [WBTC]: token('WBTC', 8) });
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual({
      kind: 'known',
      amounts: [{ symbol: 'USDC', decimals: 6, amount: 5n }, { symbol: 'MINE', decimals: 9, amount: 6n }, { symbol: 'WBTC', decimals: 8, amount: 7n }],
      unnamed: 0,
    });
    for (const x of [s.own, s.second]) expect(x.asked.filter((a) => a.endsWith(' symbol'))).toEqual([`${WBTC} symbol`]);
  });

  it('a currency of the app’s own that the owner took off their list is named from there all the same', async () => {
    const jpyc = allTokens('ethereum').find((t) => t.symbol === 'JPYC')!;
    getTokenStore().update((p) => ({ ...p, removed: [jpyc.id] }));
    two({ [SERVICE]: cometOf(ME, jpyc.address!, 5n, []), [jpyc.address!]: token('LIES', 2) });
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual(is('JPYC', jpyc.decimals));
  });
});

describe('a server that never answers', () => {
  const held = { [SERVICE]: cometOf(ME, LENT, 5n, [[WETH, 6n]]), [LENT]: token('USDC', 6), [WETH]: token('WETH') };
  const both = { kind: 'known', amounts: [{ symbol: 'USDC', decimals: 6, amount: 5n }, { symbol: 'WETH', decimals: 18, amount: 6n }], unnamed: 0 };

  /** What `ask` gives, and after how long on the played clock. */
  async function timed<T>(ask: () => Promise<T>): Promise<{ said: T; after: number }> {
    jest.useFakeTimers();
    const at = Date.now();
    let done: { said: T; after: number } | null = null;
    void ask().then((said) => (done = { said, after: Date.now() - at }));
    for (let i = 0; i < 100 && !done; i++) await jest.advanceTimersByTimeAsync(100);
    return done!;
  }

  it.each([['the wallet’s own', OWN], ['the public one', SECOND]])('%s: the other’s word is taken once the wait is over', async (_which, silent) => {
    two(held);
    hangs.add(silent);
    expect(await timed(() => depositsFor(ETHEREUM, ME, SERVICE, comet))).toEqual({ said: both, after: HOLDINGS_WAIT_MS });
    two({ [TOKEN]: { balanceOf: 9n } });
    expect(await timed(() => balanceNow(ETHEREUM, ME, TOKEN))).toEqual({ said: 9n, after: HOLDINGS_WAIT_MS });
  });

  it('the third is asked in its place after half of the wait, and nobody waits any longer once it has answered', async () => {
    for (const silent of [OWN, SECOND]) {
      two(held, held, held);
      hangs = new Set([silent]);
      expect(await timed(() => depositsFor(ETHEREUM, ME, SERVICE, comet))).toEqual({ said: both, after: HOLDINGS_WAIT_MS / 2 });
      two({ [TOKEN]: { balanceOf: 0n } }, undefined, { [TOKEN]: { balanceOf: 0n } });
      expect(await timed(() => balanceNow(ETHEREUM, ME, TOKEN))).toEqual({ said: 0n, after: HOLDINGS_WAIT_MS / 2 });
      servers[THIRD] = busy();
      expect(await timed(() => balanceNow(ETHEREUM, ME, TOKEN))).toEqual({ said: null, after: HOLDINGS_WAIT_MS });
    }
  });

  it('both: not known, never 0, and no longer than the wait', async () => {
    two(held);
    hangs = new Set([OWN, SECOND]);
    expect(await timed(() => depositsFor(ETHEREUM, ME, SERVICE, comet))).toEqual({ said: { kind: 'unknown' }, after: HOLDINGS_WAIT_MS });
    expect(await timed(() => balanceNow(ETHEREUM, ME, TOKEN))).toEqual({ said: null, after: HOLDINGS_WAIT_MS });
    expect(await timed(() => nftsNow(ETHEREUM, ME, TOKEN))).toEqual({ said: null, after: HOLDINGS_WAIT_MS });
    expect(await timed(() => tokenLent(ETHEREUM, SERVICE))).toEqual({ said: null, after: HOLDINGS_WAIT_MS });
  });

  it('only for the names: the amounts are there, and what one server has not named by then the other has', async () => {
    const s = two(held);
    const call = s.second.handlers.eth_call;
    s.second.handlers.eth_call = (p) => {
      const r = call(p);
      // From its last look at the deposit on.
      if (s.second.asked.some((a) => a.endsWith(' userCollateral'))) hangs.add(SECOND);
      return r;
    };
    expect(await timed(() => depositsFor(ETHEREUM, ME, SERVICE, comet))).toEqual({ said: both, after: HOLDINGS_WAIT_MS });
  });

  it('leaves no clock running once both have answered', async () => {
    jest.useFakeTimers();
    two(held);
    const said = depositsFor(ETHEREUM, ME, SERVICE, comet);
    await jest.advanceTimersByTimeAsync(500);
    expect(await said).toEqual(both);
    expect(jest.getTimerCount()).toBe(0);
  });
});

it('never throws: when something of the app’s own fails, the amounts are not known', async () => {
  two({ [SERVICE]: cometOf(ME, LENT, 5n, []), [LENT]: token('USDC', 6), [TOKEN]: { balanceOf: 9n } });
  const broken = jest.spyOn(opinionsModule, 'opinions').mockImplementation(() => {
    throw new Error('broken');
  });
  try {
    expect(await balanceNow(ETHEREUM, ME, TOKEN)).toBeNull();
    expect(await nftsNow(ETHEREUM, ME, TOKEN)).toBeNull();
    expect(await depositsFor(ETHEREUM, ME, SERVICE, comet)).toEqual({ kind: 'unknown' });
    expect(await tokenLent(ETHEREUM, SERVICE)).toBeNull();
  } finally {
    broken.mockRestore();
  }
});

describe('a network the owner added', () => {
  const RPC = 'https://rpc.added.example';
  const ADDED = customNetwork({ chainId: 777, name: 'Added', rpc: RPC, symbol: 'ADD' });
  const held = { [SERVICE]: cometOf(ME, LENT, 5n, [[WETH, 6n]]), [LENT]: token('USDC', 6), [WETH]: token('WETH'), [TOKEN]: { balanceOf: only(ME, 9n, 0n) } };

  it('has one server, whose word is taken', async () => {
    setCustomNetworks([ADDED]);
    servers = { [RPC]: server(held) };
    expect(await balanceNow(ADDED, ME, TOKEN)).toBe(9n);
    expect(await depositsFor(ADDED, ME, SERVICE, comet)).toEqual({ kind: 'known', amounts: [{ symbol: 'USDC', decimals: 6, amount: 5n }, { symbol: 'WETH', decimals: 18, amount: 6n }], unnamed: 0 });
    servers = {};
    expect(await balanceNow(ADDED, ME, TOKEN)).toBeNull();
    expect(await depositsFor(ADDED, ME, SERVICE, comet)).toEqual({ kind: 'unknown' });
  });

  it('taken off meanwhile: Ethereum is not asked in its place', async () => {
    two(held);
    expect(await balanceNow(ADDED, ME, TOKEN)).toBeNull();
    expect(await depositsFor(ADDED, ME, SERVICE, comet)).toEqual({ kind: 'unknown' });
    expect(await tokenLent(ADDED, SERVICE)).toBeNull();
    expect([OWN, SECOND].map(wasAsked)).toEqual([false, false]);
  });
});

describe('tokenLent', () => {
  const lends = (asset: Address, as: Record<string, unknown>) => ({ [SERVICE]: { UNDERLYING_ASSET_ADDRESS: asset }, [asset]: as });
  const lent = () => tokenLent(ETHEREUM, SERVICE);

  it('is the token that is borrowed: the units of the limit', async () => {
    two(lends(LENT, token('USDC', 6)));
    expect(await lent()).toEqual({ symbol: 'USDC', decimals: 6 });
    two(lends(LENT, token('USDC', 6)), {}, lends(LENT, token('USDC', 6)));
    expect(await lent()).toEqual({ symbol: 'USDC', decimals: 6 });
  });

  it('is not known by one server’s word alone: units of another token would make a large limit look like dust', async () => {
    two(lends(LENT, token('USDC', 6)), {});
    expect(await lent()).toBeNull();
    two({}, lends(WETH, token('WETH')), lends(LENT, token('USDC', 6)));
    servers[OWN] = busy();
    expect(await lent()).toBeNull();
    delete servers[THIRD];
    expect(await lent()).toBeNull();
  });

  it('is not known when two servers name two tokens or other units, or none names one', async () => {
    two(lends(LENT, token('USDC', 6)), lends(WETH, token('USDC', 6)));
    expect(await lent()).toBeNull();
    two(lends(LENT, token('USDC', 18)), lends(LENT, token('USDC', 6)));
    expect(await lent()).toBeNull();
    two({ [SERVICE]: { balanceOf: 5n } });
    expect(await lent()).toBeNull();
    servers = {};
    expect(await lent()).toBeNull();
  });
});
