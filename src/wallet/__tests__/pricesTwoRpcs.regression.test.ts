/**
 * Audit A2-L34 (docs/security/AUDIT_2026-12-11.md; PoCs docs/security/poc/2026-12-11/tests/F08-02-code/priceVerify
 * and F08-02-impact/priceOnly, expectations reversed): the yen, dollar and euro line under a fee was read through the
 * usual mainnet client alone (the first RPC that answers), which could put ETH/USD anywhere from $10 to $1,000,000 and
 * the yen from $0.001 to $0.05. One RPC that made the prices up showed a 0.05 ETH fee as 「約 10 円」 (really about
 * 25,581 円), or an ordinary 0.0002 ETH one as 「約 200,000 円」. Now the ranges are narrow (ETH $100–100,000, the
 * euro $0.7–1.6, the yen $0.004–0.02), a round answered in an earlier round is not used, and the three feeds are also
 * read through a public RPC independent of the usual client (rpcs[1], audit A2-L3), side by side: a price the two put
 * more than 5% apart is not used, so its line is not shown, as with a stale feed. When the public RPC gives nothing
 * within 1.5 s, the usual client's prices are used, as before (showing nothing then is held for the owner).
 * The real chainState / opinions / prices / priceFeeds / feeQuote modules and viem; fetch is faked per URL (nothing
 * leaves the test).
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { encodeFunctionResult, getAddress, numberToHex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { priced } from '@/core/chain/feeGuard';
import { NETWORKS } from '@/core/chain/networks';
import { feedAbi, FEEDS, usable, type FeedKey, type Prices, type RoundData } from '@/core/chain/priceFeeds';
import { getSettingsStore } from '@/store/settings';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { getClient } from '../chainState';
import { guardedQuote } from '../feeQuote';
import { publicOpinions } from '../opinions';
import { agreed, fiatOf, readPricesBoth, readPricesWith, resetPrices, useFiatFee } from '../prices';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const NOW = Math.floor(Date.now() / 1000);
const ZERO32 = `0x${'00'.repeat(32)}`;
const GWEI = 10n ** 9n;
const ethereum = NETWORKS.ethereum;
/** rpcs[0] (publicnode): the usual client answers from it (no own RPC set). rpcs[1] (drpc): the public RPC beside it. */
const [FIRST, SECOND, THIRD] = ethereum.rpcs;
const ME = getAddress('0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');
const SITE = getAddress('0x000000000000000000000000000000000000c1a1');
/** A 0.05 ETH fee: at the real prices about 25,581 円. */
const FEE = 5n * 10n ** 16n;

type Says = Record<FeedKey, bigint>;
/** $3,300 an ETH, €1 = $1.08, ¥1 = $0.00645 (8 decimals). */
const REAL: Says = { ethUsd: 3_300n * 10n ** 8n, eurUsd: 108_000_000n, jpyUsd: 645_000n };
const NO_PRICES: Prices = { ethUsd: null, eurUsd: null, jpyUsd: null };
const round = (answer: bigint, roundId = 1n, answeredInRound = roundId): RoundData => [roundId, answer, BigInt(NOW - 30), BigInt(NOW - 30), answeredInRound];

/** Ethereum mainnet as one RPC answers it: the three feeds' latestRoundData, the latest block, and what a fee quote asks. */
function mainnet(prices: Says, o: { base?: bigint; gas?: bigint } = {}): FakeRpc {
  const base = numberToHex(o.base ?? 10n * GWEI);
  const rpc = fakeRpc();
  rpc.handlers = {
    eth_chainId: () => ({ result: '0x1' }),
    eth_blockNumber: () => ({ result: numberToHex(21_000_000n) }),
    eth_maxPriorityFeePerGas: () => ({ result: numberToHex(GWEI / 10n) }),
    eth_estimateGas: () => ({ result: numberToHex(o.gas ?? 21_000n) }),
    eth_feeHistory: (params) => {
      const count = Number(params[0]);
      return { result: { oldestBlock: numberToHex(90n), baseFeePerGas: Array.from({ length: count + 1 }, () => base), gasUsedRatio: Array.from({ length: count }, () => 0.5), reward: Array.from({ length: count }, () => [numberToHex(GWEI / 10n)]) } };
    },
    eth_getBlockByNumber: () => ({
      result: {
        number: numberToHex(21_000_000n), hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: base,
        gasLimit: numberToHex(60_000_000n), gasUsed: '0x0', timestamp: numberToHex(NOW), transactions: [], difficulty: '0x0', extraData: '0x',
        logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: ZERO32, nonce: '0x0000000000000000', receiptsRoot: ZERO32,
        sha3Uncles: ZERO32, size: '0x0', stateRoot: ZERO32, totalDifficulty: '0x0', transactionsRoot: ZERO32, uncles: [],
      },
    }),
    eth_call: (params) => {
      const to = ((params[0] as { to?: string }).to ?? '').toLowerCase();
      const key = (Object.keys(FEEDS) as FeedKey[]).find((k) => FEEDS[k].address.toLowerCase() === to);
      if (!key) return { error: { code: 3, message: 'execution reverted' } };
      return { result: encodeFunctionResult({ abi: feedAbi, functionName: 'latestRoundData', result: round(prices[key]) }) };
    },
  };
  return rpc;
}

let first: FakeRpc;
/** rpcs[1] and rpcs[2]; undefined: down (every request fails). */
let second: FakeRpc | undefined;
/** RPCs that take a request and never answer it (until viem gives up and aborts it). */
const hanging = new Set<string>();
let net: { restore(): void };
beforeAll(() => {
  net = fakeFetch((url) => (url.startsWith(FIRST) ? first : url.startsWith(SECOND) || url.startsWith(THIRD) ? second : undefined));
  const answered = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (![...hanging].some((u) => url.startsWith(u))) return answered(input, init);
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  }) as typeof fetch;
});
afterAll(() => net.restore());
beforeEach(() => {
  hanging.clear();
  resetPrices();
  getSettingsStore().set('displayCurrency', 'jpy');
});

/** What refresh() reads: the usual client, and the public RPC beside it. */
const both = () => readPricesBoth(getClient('ethereum'), publicOpinions(ethereum)[0] ?? null);

/**
 * Back to real timers after a test on fake ones, letting the usual client's batch (16 ms) go out first: a fake timer
 * dropped there would leave the cached client waiting for it, and the tests after would hang on it.
 */
async function releaseBatch() {
  await jest.advanceTimersByTimeAsync(50);
  jest.useRealTimers();
}

describe('A2-L34: the ranges, and a round answered in an earlier one (usable)', () => {
  it("the PoC liar's prices are refused: ETH at $10 and $1,000,000, the yen at $0.05 and $0.001, the euro at $0.3 and $3", () => {
    expect(usable(FEEDS.ethUsd, round(10n * 10n ** 8n), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, round(1_000_000n * 10n ** 8n), NOW)).toBeNull();
    expect(usable(FEEDS.jpyUsd, round(5_000_000n), NOW)).toBeNull();
    expect(usable(FEEDS.jpyUsd, round(100_000n), NOW)).toBeNull();
    expect(usable(FEEDS.eurUsd, round(30_000_000n), NOW)).toBeNull();
    expect(usable(FEEDS.eurUsd, round(300_000_000n), NOW)).toBeNull();
  });

  it('real prices stand, and so do the edges: ETH $100–100,000, the euro $0.7–1.6, the yen $0.004–0.02', () => {
    expect(usable(FEEDS.ethUsd, round(REAL.ethUsd), NOW)).toBe(REAL.ethUsd);
    expect(usable(FEEDS.eurUsd, round(REAL.eurUsd), NOW)).toBe(REAL.eurUsd);
    expect(usable(FEEDS.jpyUsd, round(REAL.jpyUsd), NOW)).toBe(REAL.jpyUsd);
    const edges = [
      ['ethUsd', 100n * 10n ** 8n, 100_000n * 10n ** 8n],
      ['eurUsd', 70_000_000n, 160_000_000n],
      ['jpyUsd', 400_000n, 2_000_000n],
    ] as const;
    for (const [k, lo, hi] of edges) {
      expect(usable(FEEDS[k], round(lo), NOW)).toBe(lo);
      expect(usable(FEEDS[k], round(hi), NOW)).toBe(hi);
      expect(usable(FEEDS[k], round(lo - 1n), NOW)).toBeNull();
      expect(usable(FEEDS[k], round(hi + 1n), NOW)).toBeNull();
    }
  });

  it('an answer carried over from an earlier round (answeredInRound < roundId) is not used', () => {
    expect(usable(FEEDS.ethUsd, round(REAL.ethUsd, 7n, 6n), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, round(REAL.ethUsd, 7n, 7n), NOW)).toBe(REAL.ethUsd);
    expect(usable(FEEDS.ethUsd, round(REAL.ethUsd, 7n, 8n), NOW)).toBe(REAL.ethUsd);
  });
});

describe('A2-L34: agreed', () => {
  it('keeps a price the other puts within 5% (of the lower), and drops one 6% apart, feed by feed', () => {
    expect(agreed(REAL, { ...REAL, ethUsd: 3_310n * 10n ** 8n })).toEqual(REAL);
    expect(agreed(REAL, { ...REAL, ethUsd: 3_465n * 10n ** 8n })).toEqual(REAL);
    expect(agreed({ ...REAL, ethUsd: 3_465n * 10n ** 8n }, REAL)).toEqual({ ...REAL, ethUsd: 3_465n * 10n ** 8n });
    expect(agreed(REAL, { ...REAL, ethUsd: 3_498n * 10n ** 8n })).toEqual({ ...REAL, ethUsd: null });
    expect(agreed({ ...REAL, ethUsd: 3_498n * 10n ** 8n }, REAL)).toEqual({ ...REAL, ethUsd: null });
    expect(agreed(REAL, { ...REAL, jpyUsd: 683_700n })).toEqual({ ...REAL, jpyUsd: null });
  });

  it("where either has no price, the first one's stands: the public RPC alone never sets a line", () => {
    expect(agreed(REAL, NO_PRICES)).toEqual(REAL);
    expect(agreed({ ...REAL, eurUsd: null }, { ...REAL, jpyUsd: null })).toEqual({ ...REAL, eurUsd: null });
    expect(agreed(NO_PRICES, REAL)).toEqual(NO_PRICES);
  });
});

describe('A2-L34: rpcs[0] and rpcs[1] side by side (readPricesBoth), the real clients', () => {
  it('PoC F08-02-code, reversed: ETH at $10 and the yen at $0.05 from rpcs[0] are not taken, and rpcs[1] is asked; 0.05 ETH shows no line (HEAD: 「約 10 円」)', async () => {
    first = mainnet(REAL);
    second = mainnet(REAL);
    expect(fiatOf(FEE, 'jpy', await both())).toBe('約 25,581 円');
    first = mainnet({ ...REAL, ethUsd: 10n * 10n ** 8n, jpyUsd: 5_000_000n });
    const before = second.calls.filter((m) => m === 'eth_call').length;
    const p = await both();
    expect(second.calls.filter((m) => m === 'eth_call').length).toBe(before + 3);
    expect(p).toEqual({ ...REAL, ethUsd: null, jpyUsd: null });
    expect(fiatOf(FEE, 'jpy', p)).toBeNull();
    expect(fiatOf(FEE, 'usd', p)).toBeNull();
  });

  it('PoC F08-02-code, reversed: ETH at $1,000,000 and the yen at $0.001 are not taken either; 0.0002 ETH shows no line (HEAD: 「約 200,000 円」)', async () => {
    first = mainnet({ ethUsd: 1_000_000n * 10n ** 8n, eurUsd: 30_000_000n, jpyUsd: 100_000n });
    second = mainnet(REAL);
    const p = await both();
    expect(p).toEqual(NO_PRICES);
    expect(fiatOf(2n * 10n ** 14n, 'jpy', p)).toBeNull();
  });

  it('a liar inside the new ranges: rpcs[0] says ETH is $150, rpcs[1] $3,300; ETH/USD is not used, so no yen, dollar or euro line', async () => {
    first = mainnet({ ...REAL, ethUsd: 150n * 10n ** 8n });
    second = mainnet(REAL);
    // rpcs[0] alone (what HEAD read) shows 0.05 ETH as about 1,163 円.
    expect(fiatOf(FEE, 'jpy', await readPricesWith(getClient('ethereum')))).toBe('約 1,163 円');
    const p = await both();
    expect(p).toEqual({ ...REAL, ethUsd: null });
    for (const c of ['jpy', 'usd', 'eur'] as const) expect(fiatOf(FEE, c, p)).toBeNull();
  });

  it('two honest RPCs, the same price or $3,300 and $3,310 (a block apart): the line as before', async () => {
    first = mainnet(REAL);
    second = mainnet(REAL);
    expect(await both()).toEqual(REAL);
    second = mainnet({ ...REAL, ethUsd: 3_310n * 10n ** 8n });
    const p = await both();
    expect(p).toEqual(REAL);
    expect(fiatOf(FEE, 'jpy', p)).toBe('約 25,581 円');
  });

  it("rpcs[1] down: rpcs[0]'s prices are used, as before", async () => {
    first = mainnet(REAL);
    second = undefined;
    const p = await both();
    expect(p).toEqual(REAL);
    expect(fiatOf(FEE, 'jpy', p)).toBe('約 25,581 円');
  });

  it('side by side: rpcs[1] is asked before rpcs[0] has answered, not after it', async () => {
    jest.useFakeTimers();
    try {
      first = mainnet(REAL);
      second = mainnet(REAL);
      const out = both();
      // The usual client's questions wait 16 ms to go out together (its batch); rpcs[1]'s have gone already.
      await jest.advanceTimersByTimeAsync(5);
      expect(first.calls).toEqual([]);
      expect(second.calls.filter((m) => m === 'eth_call')).toHaveLength(3);
      await jest.advanceTimersByTimeAsync(20);
      expect(await out).toEqual(REAL);
    } finally {
      await releaseBatch();
    }
  });

  it('a usual client that cannot ask at all: the read fails as before, and rpcs[1] is not asked', async () => {
    second = mainnet(REAL);
    await expect(readPricesBoth({} as ChainClient, publicOpinions(ethereum)[0] ?? null)).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 20));
    expect(second.calls).toEqual([]);
  });

  it('PoC F08-02-impact, reversed: a lying rpcs[0] can neither raise the fee (the lower of two RPCs) nor set the yen line under it', async () => {
    // A site call that really burns about 30M gas; rpcs[0] also claims a 500 gwei base fee and prices inside the ranges.
    first = mainnet({ ...REAL, ethUsd: 150n * 10n ** 8n, jpyUsd: 2_000_000n }, { base: 500n * GWEI, gas: 40_000_000n });
    second = mainnet(REAL, { base: 3n * GWEI, gas: 30_000_000n });
    const q = priced(await guardedQuote(ethereum, { from: ME, to: SITE, value: 0n, data: '0x12345678' }), 1);
    expect(q.market!.baseFee).toBe(3n * GWEI);
    expect(q.gas).toBe(36_000_000n); // the lower estimate, +20%
    expect(fiatOf(q.likelyFee, 'jpy', await both())).toBeNull();
    // With the PoC's own prices ($10, the yen at $0.05), not even rpcs[0]'s read takes them.
    first = mainnet({ ...REAL, ethUsd: 10n * 10n ** 8n, jpyUsd: 5_000_000n }, { base: 500n * GWEI, gas: 40_000_000n });
    expect(fiatOf(q.likelyFee, 'jpy', await readPricesWith(getClient('ethereum')))).toBeNull();
  });
});

describe('A2-L34: the line under a fee (useFiatFee) is read through both', () => {
  it('rpcs[0] puts the yen at $0.02 (inside the range), rpcs[1] at $0.00645: no yen line; the dollars both agree on still show', async () => {
    first = mainnet({ ...REAL, jpyUsd: 2_000_000n });
    second = mainnet(REAL);
    getSettingsStore().set('displayCurrency', 'usd');
    const hook = await renderHook(() => useFiatFee(ethereum));
    await waitFor(() => expect(hook.result.current(FEE)).toBe('約 165 ドル'));
    await act(async () => getSettingsStore().set('displayCurrency', 'jpy'));
    // rpcs[0] alone (HEAD) showed 「約 8,250 円」.
    expect(hook.result.current(FEE)).toBeNull();
  });

  it('two honest RPCs: the yen line as before', async () => {
    first = mainnet(REAL);
    second = mainnet(REAL);
    const hook = await renderHook(() => useFiatFee(ethereum));
    await waitFor(() => expect(hook.result.current(FEE)).toBe('約 25,581 円'));
    expect(second.calls.filter((m) => m === 'eth_call')).toHaveLength(3);
  });

  it("rpcs[1] never answers: the line comes with rpcs[0]'s prices once 1.5 s have passed, not after viem's 8 s", async () => {
    jest.useFakeTimers();
    try {
      first = mainnet(REAL);
      second = mainnet(REAL);
      hanging.add(SECOND);
      const hook = await renderHook(() => useFiatFee(ethereum));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
      });
      // rpcs[0] has answered; rpcs[1] is still waited for.
      expect(first.calls.filter((m) => m === 'eth_call')).toHaveLength(3);
      expect(hook.result.current(FEE)).toBeNull();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(500);
      });
      expect(hook.result.current(FEE)).toBe('約 25,581 円');
    } finally {
      await releaseBatch();
    }
  });
});
