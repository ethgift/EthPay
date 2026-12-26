/**
 * The owner's decision D8 of 2026-12-24 (every request sheet says the amount it touches): a site's transaction is tried
 * on two servers side by side before it is signed. The real opinions, client, token lists and core/chain/trial.ts; only
 * fetch is played, by URL, with nodes that try transactions (core/chain/__fixtures__/fakeNode.ts). Nothing is sent.
 */
import { encodeFunctionData, getAddress, parseAbi, toHex, type Address, type Hex } from 'viem';

import { moveCoin, moveToken, Refusal, simulate, transferLog, withdrawalLog, type Chain, type Does, type Params, type Token as Contract } from '@/core/chain/__fixtures__/fakeNode';
import type { TxRequest } from '@/core/chain/fees';
import { customNetwork, NETWORKS, type Network } from '@/core/chain/networks';
import type { Flow, Trial } from '@/core/chain/trial';
import { forgetMajorTokens, majorTokens, majorTokensIfRead } from '@/core/tokens/majorList';
import { customToken, tokensFor, type Token } from '@/core/tokens/registry';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { getTokenStore, NO_TOKEN_PREFS } from '../tokenState';
import { TRIAL_WAIT_MS, tryCall } from '../trial';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

// Public development addresses (Hardhat/Foundry) and a made-up contract.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SITE = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ODD = getAddress(toHex(0xc0de0001, { size: 20 }));
/** Circle's USDC on each network, and Base's WETH. */
const USDC = { ethereum: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', polygon: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', base: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' } as const;
const BASE_WETH = '0x4200000000000000000000000000000000000006';
const ETHER = 10n ** 18n;
const low = (a: string) => a.toLowerCase();

type Server = FakeRpc & { asked: Params[] };
/** The servers by URL: one not named here is down. */
let servers: Record<string, FakeRpc>;
/** How long each takes to answer (ms), by URL; Infinity: it never does. */
let takes: Record<string, number>;
let net: { restore(): void };

/** The owner has 10 ETH and 1,000 of each token here, the site plenty; the tokens' own words are not the wallet's. */
const chain = (...tokens: [Address, Partial<Contract>?][]): Chain => ({
  coin: { [low(ME)]: 10n * ETHER, [low(SITE)]: 1_000n * ETHER },
  tokens: Object.fromEntries(tokens.map(([a, t]) => [low(a), { held: { [low(ME)]: 1_000_000000n, [low(SITE)]: 10n ** 30n }, symbol: 'SAYS', decimals: 3, ...t }])),
});
function server(on: Chain, does: Does): Server {
  const asked: Params[] = [];
  const rpc = Object.assign(fakeRpc(), { asked });
  rpc.handlers.eth_simulateV1 = (params) => {
    asked.push(params as Params);
    try {
      return { result: simulate(on, does, params as Params) };
    } catch (e) {
      if (e instanceof Refusal) return { error: { code: e.code, message: e.message } };
      throw e;
    }
  };
  return rpc;
}
const cannot: FakeRpc = fakeRpc();
/** The servers of a network, in its order. */
const serve = (network: Network, ...list: FakeRpc[]) => (servers = Object.fromEntries(list.map((s, i) => [network.rpcs[i], s])));

const call = (value = 0n, over: Partial<TxRequest> = {}): TxRequest => ({ from: ME, to: SITE, value, data: '0x12345678', ...over });
const seen = (what: Partial<Extract<Trial, { kind: 'seen' }>> = {}): Trial => ({ kind: 'seen', out: [], in: [], nftsOut: [], nftsIn: [], ...what });
const eth = (amount: bigint, symbol = 'ETH'): Flow => ({ token: null, amount, symbol, decimals: 18, listed: true });
const usdc = (amount: bigint, token: Address = USDC.ethereum): Flow => ({ token, amount, symbol: 'USDC', decimals: 6, listed: true });

/** 100 USDC for 0.03 ETH. */
const swap: Does = (now) => {
  moveCoin(now, SITE, ME, (3n * ETHER) / 100n);
  return [moveToken(now, USDC.ethereum, ME, SITE, 100_000000n)];
};
const swapped = seen({ out: [usdc(100_000000n)], in: [eth((3n * ETHER) / 100n)] });
const honest = () => server(chain([USDC.ethereum]), swap);
const fails = () => server(chain([USDC.ethereum]), () => 'reverts');

beforeAll(() => {
  for (const id of ['ethereum', 'polygon', 'base'] as const) majorTokens(id);
});
beforeEach(() => {
  servers = {};
  takes = {};
  net = fakeFetch((url) => servers[url.replace(/\/$/, '')]);
  const through = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const wait = takes[String(input).replace(/\/$/, '')] ?? 0;
    if (wait) {
      await new Promise<void>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        if (wait !== Infinity) setTimeout(resolve, wait);
      });
    }
    return through(input, init);
  }) as typeof fetch;
  getTokenStore().update(() => NO_TOKEN_PREFS);
});
afterEach(() => {
  net.restore();
  jest.useRealTimers();
});

/** What it says, and after how long on the played clock. */
async function timed(ask: () => Promise<Trial>): Promise<{ said: Trial; after: number }> {
  jest.useFakeTimers();
  const at = Date.now();
  let done: { said: Trial; after: number } | null = null;
  void ask().then((said) => (done = { said, after: Date.now() - at }));
  for (let i = 0; i < 200 && !done; i++) await jest.advanceTimersByTimeAsync(100);
  return done!;
}

const ETHEREUM = NETWORKS.ethereum;
const [FIRST, SECOND] = ETHEREUM.rpcs;

describe('two servers', () => {
  it('are given the whole transaction side by side, and no third is', async () => {
    const [a, b, c] = [honest(), honest(), honest()];
    serve(ETHEREUM, a, b, c);
    takes = { [FIRST]: 1_000, [SECOND]: 1_000 };
    // Each is asked twice, as the call names a token it is not made to.
    expect(await timed(() => tryCall(ETHEREUM, call(5n)))).toEqual({ said: seen({ out: [eth(5n), usdc(100_000000n)], in: [eth((3n * ETHER) / 100n)] }), after: 2_000 });
    expect([a, b, c].map((s) => s.asked.length)).toEqual([2, 2, 0]);
    for (const [{ blockStateCalls }] of [...a.asked, ...b.asked]) {
      expect(blockStateCalls[0].calls).toContainEqual({ from: ME, to: SITE, value: '0x5', data: '0x12345678', gas: '0x2625a00', gasPrice: '0x7' });
    }
  });

  it('one that lies cannot make it look harmless, whichever it is', async () => {
    const harmless = () => server(chain([USDC.ethereum]), (now) => [moveToken(now, USDC.ethereum, SITE, ME, 1_000_000_000000n)]);
    for (const pair of [
      [honest(), harmless()],
      [harmless(), honest()],
    ]) {
      serve(ETHEREUM, ...pair);
      expect(await tryCall(ETHEREUM, call())).toEqual(seen({ out: [usdc(100_000000n)] }));
    }
  });

  it('one that is down, cannot do it, or answers nonsense: the other’s word', async () => {
    const nonsense = fakeRpc();
    nonsense.handlers.eth_simulateV1 = () => ({ result: [{ calls: [] }] });
    const refuses = fakeRpc();
    refuses.handlers.eth_simulateV1 = () => ({ httpStatus: 429 });
    for (const other of [cannot, nonsense, refuses]) {
      serve(ETHEREUM, honest(), other);
      expect(await tryCall(ETHEREUM, call())).toEqual(swapped);
      serve(ETHEREUM, other, honest());
      expect(await tryCall(ETHEREUM, call())).toEqual(swapped);
    }
    servers = { [SECOND]: honest() };
    expect(await tryCall(ETHEREUM, call())).toEqual(swapped);
  });

  it('neither can: not known, and at once', async () => {
    serve(ETHEREUM, cannot, cannot, honest());
    expect(await timed(() => tryCall(ETHEREUM, call()))).toEqual({ said: { kind: 'unknown' }, after: 0 });
    servers = {};
    expect(await tryCall(ETHEREUM, call())).toEqual({ kind: 'unknown' });
  });

  it('it fails only if no server saw it go through', async () => {
    serve(ETHEREUM, fails(), honest());
    expect(await tryCall(ETHEREUM, call())).toEqual(swapped);
    serve(ETHEREUM, fails(), fails());
    expect(await tryCall(ETHEREUM, call())).toEqual({ kind: 'fails' });
    serve(ETHEREUM, cannot, fails());
    expect(await tryCall(ETHEREUM, call())).toEqual({ kind: 'fails' });
    // More than the owner has.
    serve(ETHEREUM, honest(), honest());
    expect(await tryCall(ETHEREUM, call(11n * ETHER))).toEqual({ kind: 'fails' });
  });

  it.each([
    ['never answers', Infinity],
    ['answers after the wait', TRIAL_WAIT_MS + 500],
  ])('one that %s: the other’s word once the wait is over; both: not known', async (_, wait) => {
    serve(ETHEREUM, honest(), honest());
    for (const url of [FIRST, SECOND]) {
      takes = { [url]: wait };
      expect(await timed(() => tryCall(ETHEREUM, call()))).toEqual({ said: swapped, after: TRIAL_WAIT_MS });
    }
    takes = { [FIRST]: wait, [SECOND]: wait };
    expect(await timed(() => tryCall(ETHEREUM, call()))).toEqual({ said: { kind: 'unknown' }, after: TRIAL_WAIT_MS });
  });

  it('are waited for no longer than they take, and no clock is left running', async () => {
    serve(ETHEREUM, honest(), honest());
    expect((await timed(() => tryCall(ETHEREUM, call()))).after).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('too slow for a second question: what the first answer says', async () => {
    serve(ETHEREUM, honest());
    takes = { [FIRST]: TRIAL_WAIT_MS - 1_000 };
    expect(await timed(() => tryCall(ETHEREUM, call()))).toEqual({ said: swapped, after: TRIAL_WAIT_MS });
  });
});

describe('what the app reads of the call itself: tokens that move between others', () => {
  /** Uniswap's V2 router on Ethereum. */
  const UNISWAP = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
  const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
  const [DAI, POOL, NEXT] = ['0x6B175474E89094C44Da98b954EedeAC495271d0F', ODD, getAddress(toHex(0xc0de0002, { size: 20 }))] as const;
  const swapTo = (to: Address) =>
    encodeFunctionData({ abi: parseAbi(['function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)']), args: [100_000000n, 1n, [USDC.ethereum, DAI, WETH], to, 9_999_999_999n] });
  /** 100 USDC for 0.03 ETH, by way of DAI: the router unwraps the last of it. */
  const hop: Does = (now) => {
    moveCoin(now, SITE, ME, (3n * ETHER) / 100n);
    return [
      moveToken(now, USDC.ethereum, ME, POOL, 100_000000n),
      transferLog(DAI, POOL, NEXT, 99n * ETHER),
      transferLog(WETH, NEXT, UNISWAP, (3n * ETHER) / 100n),
      withdrawalLog(WETH, UNISWAP, (3n * ETHER) / 100n),
    ];
  };
  const told = async (to: Address, data: Hex, does: Does = hop) => {
    serve(ETHEREUM, server(chain([USDC.ethereum]), does), server(chain([USDC.ethereum]), does));
    return tryCall(ETHEREUM, call(0n, { to, data }));
  };

  it('an exchange at Uniswap’s own router: they are on their way through it, to the owner or to the one the sheet names', async () => {
    expect(await told(UNISWAP, swapTo(ME))).toEqual(swapped);
    expect(await told(UNISWAP, swapTo(NEXT))).toEqual(swapped);
  });

  it('not read, or at a contract that only has the same function: said', async () => {
    expect(await told(UNISWAP, '0x12345678')).toEqual({ ...swapped, others: true });
    expect(await told(SITE, swapTo(ME))).toEqual({ ...swapped, others: true });
  });

  it('a payout to someone else that the call’s own data says, with its amount: the sheet says that, and what else moves is said', async () => {
    const out = (amount: bigint) => encodeFunctionData({ abi: parseAbi(['function withdraw(address asset, uint256 amount, address to)']), args: [USDC.ethereum, amount, NEXT] });
    const several = (...calls: Hex[]) => encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), args: [calls] });
    const pays = (amount: bigint, ...more: ReturnType<typeof transferLog>[]): Does => () => [transferLog(USDC.ethereum, POOL, NEXT, amount), ...more];
    expect(await told(SITE, out(5_000000n), pays(5_000000n))).toEqual(seen());
    expect(await told(SITE, several(out(5_000000n), out(2_000000n)), pays(7_000000n))).toEqual(seen());
    // One that says a little and moves a lot, and one that does something else beside it.
    expect(await told(SITE, out(10_000n), pays(5_000000n))).toEqual(seen({ others: true }));
    expect(await told(SITE, several(out(5_000000n), '0x4e71d92d'), pays(5_000000n, transferLog(DAI, POOL, NEXT, ETHER)))).toEqual(seen({ others: true }));
  });

  it('the wrapped coin, unwrapped for the owner, needs no such reading', async () => {
    const direct: Does = (now) => (hop(now) as ReturnType<typeof transferLog>[]).filter((log) => log.address !== DAI);
    expect(await told(SITE, '0x12345678', direct)).toEqual(swapped);
  });

  it('the wrapped coin, unwrapped for someone else: said, though no log tells where the coin itself goes', async () => {
    const away: Does = () => [transferLog(WETH, POOL, NEXT, 5n * ETHER), withdrawalLog(WETH, NEXT, 5n * ETHER)];
    serve(ETHEREUM, server(chain(), away), server(chain(), away));
    expect(await tryCall(ETHEREUM, call(1n))).toEqual(seen({ out: [eth(1n)], others: true }));
  });
});

describe('what is not tried, and what goes wrong', () => {
  it('a transaction with a delegation signed along: not known, and no server hears of it', async () => {
    const node = honest();
    serve(ETHEREUM, node, node);
    for (const over of [{ removeDelegation: true }, { cleanLeftovers: true }, { authorizationList: [{} as never] }] as const) {
      expect(await tryCall(ETHEREUM, call(0n, over as Partial<TxRequest>))).toEqual({ kind: 'unknown' });
    }
    expect(node.asked).toEqual([]);
  });

  it('never throws', async () => {
    expect(await tryCall({ ...ETHEREUM, chain: undefined as never }, call())).toEqual({ kind: 'unknown' });
    expect(await tryCall({ ...ETHEREUM, rpcs: undefined as never }, call())).toEqual({ kind: 'unknown' });
    serve(ETHEREUM, honest(), honest());
    expect(await tryCall(ETHEREUM, call(0n, { value: undefined as never }))).toEqual({ kind: 'unknown' });
  });
});

describe('each network', () => {
  const gasOf = (s: Server) => s.asked[0][0].blockStateCalls[0].calls.find((c) => c.from)?.gas;
  const ADDED = customNetwork({ chainId: 43114, name: 'Added', rpc: 'https://rpc.added.example', symbol: 'AVAX' });

  it.each<[string, Network, string, Hex | undefined]>([
    ['Ethereum', NETWORKS.ethereum, 'ETH', '0x2625a00'],
    ['Sepolia', NETWORKS.sepolia, 'ETH', '0x2625a00'],
    ['Base', NETWORKS.base, 'ETH', '0x1000000'],
    ['Polygon', NETWORKS.polygon, 'POL', '0x2000000'],
    ['one the owner added, with its one server', ADDED, 'AVAX', undefined],
  ])('%s: its coin by its name, and gas enough for any transaction there', async (_, network, symbol, gas) => {
    const node = server(chain(), () => []);
    serve(network, node);
    expect(await tryCall(network, call(ETHER))).toEqual(seen({ out: [eth(ETHER, symbol)] }));
    expect(gasOf(node)).toBe(gas);
  });
});

describe('what a token is called', () => {
  /** Both servers say that the owner gives 5 of this token (or gets it). */
  const flow = async (token: Address, says: Partial<Contract> = {}, network: Network = ETHEREUM, comes = false) => {
    const node = () => server(chain([token, says]), (now) => [moveToken(now, token, comes ? SITE : ME, comes ? ME : SITE, 5n)]);
    const both = [node(), node()];
    serve(network, ...both);
    const told = (await tryCall(network, call())) as Extract<Trial, { kind: 'seen' }>;
    const named = both.some((s) => s.asked.some(([{ blockStateCalls }]) => blockStateCalls[0].calls.some((c) => c.data.slice(66) === '95d89b41' && c.data.includes(low(token).slice(2)))));
    return { ...(comes ? told.in : told.out)[0], named };
  };
  const words = (symbol: string | null, decimals: number | null, listed: boolean, more: object = {}) => expect.objectContaining({ symbol, decimals, listed, named: !listed, ...more });
  const add = (...custom: Token[]) => getTokenStore().update((p) => ({ ...p, custom }));

  it('one on the list the app carries: its name there, and its contract is not asked', async () => {
    expect(await flow(USDC.ethereum)).toEqual({ ...usdc(5n), named: false });
  });

  it('USDC on Base and on Polygon and Base’s WETH, which that list does not have', async () => {
    expect(await flow(USDC.base, {}, NETWORKS.base)).toEqual({ ...usdc(5n, USDC.base), named: false });
    expect(await flow(USDC.polygon, {}, NETWORKS.polygon)).toEqual({ ...usdc(5n, USDC.polygon), named: false });
    expect(await flow(BASE_WETH, {}, NETWORKS.base)).toEqual(words('WETH', 18, true));
    // The same address on another network is another contract.
    expect(await flow(USDC.base, {}, NETWORKS.polygon)).toEqual(words('SAYS', 3, false));
  });

  it('one the owner added: as on their list', async () => {
    add(customToken('ethereum', ODD, 'MINE', 9));
    expect(await flow(ODD)).toEqual(words('MINE', 9, true));
    expect(await flow(ODD, {}, NETWORKS.base)).toEqual(words('SAYS', 3, false));
  });

  it('JPYC, on the owner’s list or taken off it', async () => {
    const jpyc = tokensFor('ethereum').find((t) => t.symbol === 'JPYC')!;
    expect(await flow(jpyc.address!)).toEqual(words('JPYC', 18, true));
    getTokenStore().update((p) => ({ ...p, removed: [jpyc.id] }));
    expect(await flow(jpyc.address!)).toEqual(words('JPYC', 18, true));
  });

  it('any other: what it says itself, as the app shows such a name, and marked as unknown', async () => {
    expect(await flow(ODD)).toEqual({ token: ODD, amount: 5n, symbol: 'SAYS', decimals: 3, listed: false, named: true });
    expect(await flow(ODD, { symbol: 'A\u202e very long name indeed' })).toEqual(words('A very long ', 3, false));
    expect(await flow(ODD, { decimals: 255 })).toEqual(words('SAYS', null, false));
  });

  it('two servers that say it differently: not known', async () => {
    const says = (contract: Partial<Contract>) => server(chain([ODD, contract]), (now) => [moveToken(now, ODD, ME, SITE, 5n)]);
    serve(ETHEREUM, says({ symbol: 'USDC', decimals: 6 }), says({ symbol: 'JUNK', decimals: 18 }));
    expect(await tryCall(ETHEREUM, call())).toEqual(seen({ out: [{ token: ODD, amount: 5n, symbol: null, decimals: null, listed: false }] }));
  });

  it('while the app’s list is not read yet, that is begun, and the token’s own word stands with the mark of an unknown one', async () => {
    forgetMajorTokens();
    expect(await flow(USDC.ethereum)).toEqual(words('SAYS', 3, false));
    for (let i = 0; i < 200 && !majorTokensIfRead('ethereum'); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await flow(USDC.ethereum)).toEqual({ ...usdc(5n), named: false });
    for (const id of ['polygon', 'base'] as const) majorTokens(id);
  });

  it('the app’s list read while the servers answer: the real USDC is not said to be another that calls itself so', async () => {
    forgetMajorTokens();
    // The first answers before the list is read, the second never. On the list this one's symbol is aETHc.
    const ANKR = '0xE95A203B1a91a908F9B9CE46459d101078c2c3cb';
    const held = chain([USDC.ethereum, { symbol: 'USDC', decimals: 6 }], [ODD, { symbol: 'USDC', decimals: 6 }], [ANKR, { symbol: 'ankrETH', decimals: 6 }]);
    serve(ETHEREUM, server(held, (now) => [moveToken(now, ODD, ME, SITE, 7n), moveToken(now, USDC.ethereum, ME, SITE, 5n), moveToken(now, ANKR, ME, SITE, 3n)]), honest());
    takes = { [SECOND]: Infinity };
    const { said } = await timed(() => tryCall(ETHEREUM, call()));
    const read = majorTokensIfRead('ethereum');
    for (const id of ['ethereum', 'polygon', 'base'] as const) majorTokens(id);
    expect(read).not.toBeNull();
    const ankr: Flow = { token: ANKR, amount: 3n, symbol: 'aETHc', decimals: 18, listed: true };
    expect(said).toEqual(seen({ out: [usdc(5n), ankr, { ...usdc(7n, ODD), listed: false, posing: true }] }));
  });

  describe('one that calls itself what a token the wallet knows is called', () => {
    it.each<[string, string, Network]>([
      ['USDC from the list', 'USDC', ETHEREUM],
      ['in small letters', 'usdc', ETHEREUM],
      ['with a letter of another alphabet', 'USD\u0421', ETHEREUM],
      ['with a letter that is not seen', 'US\u200bDC', ETHEREUM],
      ['with a sign for a letter', 'USD\u20ae', ETHEREUM],
      // 「5 000 USDC」
      ['behind zeros, which look like a part of the amount', '000 USDC', ETHEREUM],
      ['the same with a comma, and JPYC', '000,000 JPYC', ETHEREUM],
      ['in full-width letters', '\uff35\uff33\uff24\uff34', ETHEREUM],
      ['JPYC', 'JPYC', ETHEREUM],
      ['the coin', 'ETH', ETHEREUM],
      ['POL, which is a token here', 'POL', ETHEREUM],
      ['USDC on Base', 'USDC', NETWORKS.base],
      ['WETH on Base', 'WETH', NETWORKS.base],
      ['USDC on Polygon', 'USDC', NETWORKS.polygon],
      // The list spells it WMATIC; the contract says WPOL.
      ['what a listed token’s contract says', 'WPOL', NETWORKS.polygon],
    ])('is marked: %s', async (_, symbol, network) => {
      expect(await flow(ODD, { symbol, decimals: 6 }, network, true)).toEqual(words(expect.any(String) as never, 6, false, { posing: true }));
      expect(await flow(ODD, { symbol, decimals: 6 }, network)).toEqual(words(expect.any(String) as never, 6, false, { posing: true }));
    });

    it('is marked too with the name of one the owner added', async () => {
      add(customToken('ethereum', SITE, 'MINE', 9));
      for (const symbol of ['MINE', 'Mine', 'M1NE']) expect(await flow(ODD, { symbol })).toEqual(words(symbol, 3, false, { posing: true }));
      expect(await flow(ODD, { symbol: 'MINES' })).toEqual(expect.not.objectContaining({ posing: true }));
    });

    it('stays marked though the owner added it, where the app calls it a possible fake', async () => {
      const fake = customToken('ethereum', ODD, 'JPYC', 18);
      expect(fake.imitates).toBe('JPYC');
      add(fake);
      expect(await flow(ODD, { symbol: 'JPYC', decimals: 18 })).toEqual(words('JPYC', 18, false, { posing: true }));
    });

    it.each<[string, Address, string, Network]>([
      ['another name', ODD, 'UNI-V2', ETHEREUM],
      ['one with a digit before a known name', ODD, '3Crv', ETHEREUM],
      ['digits alone', ODD, '1000', ETHEREUM],
      ['the name of a token of another network', ODD, 'WPOL', NETWORKS.base],
      ['no name', ODD, '', ETHEREUM],
      ['the real POL on Ethereum', '0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6', 'POL', ETHEREUM],
    ])('is not said of %s', async (_, token, symbol, network) => {
      expect(await flow(token, { symbol }, network)).toEqual(expect.not.objectContaining({ posing: true }));
    });
  });
});
