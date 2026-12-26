/**
 * Audit A2-L52 (docs/security/AUDIT_2026-12-11.md; PoCs docs/security/poc/2026-12-11/tests/F08-03-code/gasHistoryVerify
 * and F08-03-impact/persist, expectations reversed): the 30 days of gas prices behind the fee row's colour and the
 * congestion meter were read through the usual client alone, kept on the phone and never read again. One RPC that said
 * every past block cost 500 gwei made the month's busiest hour read 「30 日の中で空いている方（下から 1%）」 (band 0,
 * green), still 「空いている方」 ten honest days later; one that said 1 gwei made an ordinary price band 4 (red). Now
 * each hour's block is also read through a public RPC independent of the usual client (rpcs[1], audit A2-L3), side by
 * side: a block the two give another number, time or base fee for is not kept, and its hour is read again later; the
 * tip, which each RPC works out for itself, is kept as the lower of the two and never drops a block. While the public
 * RPC answers this step (its own newest block, asked of it as the step starts), a block it does not give is not kept
 * either (review of c8d8a25: the usual RPC picks which blocks it is asked for, and kept all its lies by picking blocks
 * past the real head, or before London, which the public RPC has not got or has without a base fee); nor is a block it
 * gives no tip for while it gives tips for others. Only while it does not answer at all (it fails, or its client gives
 * up after 8 s) are the usual reads kept as before; one only slower to answer is waited for (review of f6e3cd6: a
 * 1.5 s cap after the usual reads let a usual RPC that answers at once keep a third to a half of its lies on Android,
 * which sends 5 requests at once to one host). The public RPC's reads go in JSON-RPC batches of 3 at most (dRPC
 * refuses more): 7 requests a step, not 20, after its newest block in one of its own. Removing an added network
 * forgets its history, so the same chain id added again is read anew.
 * The real gasHistory / gasStats / chainState / opinions / networkState modules; the wiring tests run viem's own
 * transports over a fake fetch (nothing leaves the test).
 */
import { renderHook, waitFor } from '@testing-library/react-native';
import { BlockNotFoundError, numberToHex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { coverage, levelOf, priceKind } from '@/core/chain/gasStats';
import { getNetwork, NETWORKS } from '@/core/chain/networks';
import { fakeFetch, fakeRpc, type FakeRpc } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { fillStep, parseGasHistory, resetGasHistory, startGasHistory, stopGasHistory, useGasHistory } from '../gasHistory';
import { addCustomNetwork, removeCustomNetwork } from '../networkState';
import { publicOpinions } from '../opinions';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});

const GWEI = 1e9;
const NOW = Math.floor(Date.now() / 1000);
/** The real chain's newest block, at NOW; one every 12 s before it. */
const HEAD = 21_000_000;
/** The first block with a base fee on the real chain (London). */
const LONDON = 12_965_000;
const ethereum = NETWORKS.ethereum;
/** rpcs[0] (publicnode): the usual client answers from it (no own RPC set). rpcs[1] (drpc): the public RPC beside it. */
const [FIRST, SECOND, THIRD] = ethereum.rpcs;

/** A real-looking month (the PoC's): 5 gwei at night up to 50 gwei in the busiest hour of the day (UTC 15). */
const honestBase = (t: number) => Math.round((5 + 45 * Math.max(0, Math.cos(((((t / 3600) % 24) - 15) / 24) * 2 * Math.PI))) * GWEI);
/** The busiest hour of a real day as the guarded market says it (base fee and tip). */
const BUSY = 50 * GWEI + GWEI;

/** A server as the phone reaches it: each request through it, in turn. */
type Host = <T>(answer: () => T) => Promise<T>;

/**
 * One host as Android reaches it (expo/fetch on OkHttp's default dispatcher): `max` requests at once, each `ms` long,
 * the others waiting in line for a free place.
 */
function host(max: number, ms: number): Host {
  let busy = 0;
  const line: (() => void)[] = [];
  return async <T,>(answer: () => T): Promise<T> => {
    while (busy >= max) await new Promise<void>((free) => line.push(free));
    busy += 1;
    try {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return answer();
    } finally {
      busy -= 1;
      line.shift()?.();
    }
  };
}

type Says = {
  /** The base fee it gives a block of time t. */
  base: (t: number) => number;
  /** The median tip it gives every block (default 0.1 gwei); null: it has no eth_feeHistory. */
  tip?: number | null;
  /**
   * In each step (counted from its newest block, which fillStep asks of it first), its eth_feeHistory fails every other
   * time: the second, the fourth, ... So it gives tips for some blocks of every step, and none for others.
   */
  flakyTips?: boolean;
  /** Each answer takes this long (ms). */
  ms?: number;
  /** Each read is a request of its own through this host (`ms` is then the host's). */
  via?: Host;
  /** Every read fails. */
  fail?: boolean;
  /** Asked for block n, it answers with block n + shift (a real block, its own pick). */
  shift?: number;
  /**
   * It makes up a chain of its own whose newest block is this one (at NOW, one every 12 s before it), each block with
   * the base fee `base` says. Without it, the real chain: newest block HEAD, none after it (not found, as viem says of
   * a null answer), and no base fee before London.
   */
  head?: number;
};

/** One RPC of a 12 s chain whose newest block is at NOW, as the client fillStep uses; and the blocks it was asked for. */
function rpcClient(says: Says): { client: ChainClient; asked: number[] } {
  const asked: number[] = [];
  const top = says.head ?? HEAD;
  const at = (n: number) => NOW - (top - n) * 12;
  let fees = 0;
  const answer = async <T,>(value: () => T): Promise<T> => {
    if (says.via) return says.via(value);
    if (says.ms) await new Promise((resolve) => setTimeout(resolve, says.ms));
    if (says.fail) throw new Error('down');
    return value();
  };
  const client = {
    getBlockNumber: () => {
      fees = 0;
      return answer(() => BigInt(top));
    },
    getBlock: (p: { blockTag?: string; blockNumber?: bigint }) => {
      const n = p.blockTag === 'latest' ? top : Number(p.blockNumber) + (says.shift ?? 0);
      if (p.blockTag !== 'latest') asked.push(Number(p.blockNumber));
      return answer(() => {
        if (n > top) throw new BlockNotFoundError({ blockNumber: BigInt(n) });
        const base = says.head === undefined && n < LONDON ? null : BigInt(says.base(at(n)));
        return { number: BigInt(n), timestamp: BigInt(at(n)), baseFeePerGas: base };
      });
    },
    getFeeHistory: (p: { blockNumber: bigint }) =>
      answer(() => {
        if (says.tip === null || (says.flakyTips && fees++ % 2 === 1)) throw new Error('method eth_feeHistory not here');
        if (Number(p.blockNumber) > top) throw new Error('request beyond head block');
        return { reward: [[BigInt(says.tip ?? GWEI / 10)]], baseFeePerGas: [], gasUsedRatio: [], oldestBlock: p.blockNumber };
      }),
  };
  return { client: client as unknown as ChainClient, asked };
}

const driver = () => jest.requireMock('../appDriver').appDriver();
const fresh = () => {
  resetGasHistory();
  jest.requireMock('../appDriver').__fresh();
};
const stored = (key = 'gasHistory.v1.ethereum', chain = 1) => parseGasHistory(driver().get(key), chain, NOW);

/** One run on Ethereum: steps until no hour is left to read (each hour tried twice at most). */
async function fill(own: ChainClient, check: ChainClient | null = null): Promise<void> {
  const tried = new Map<number, number>();
  while (await fillStep(ethereum, own, tried, check)) {}
}

beforeEach(fresh);
afterEach(() => jest.useRealTimers());

describe('A2-L52: each block the usual RPC gives is read through rpcs[1] too', () => {
  it('the PoC: it says every past block cost 500 gwei; none of that is kept, and an honest read later shows the busiest hour as busy', async () => {
    const liar = rpcClient({ base: () => 500 * GWEI, tip: GWEI });
    const check = rpcClient({ base: honestBase, tip: GWEI });
    await fill(liar.client, check.client);
    // HEAD kept about 720 samples of 500 gwei here, and the busiest hour read band 0, 「空いている方（下から 1%）」.
    expect(stored().samples).toEqual([]);
    // Every hour's block was asked of rpcs[1] as well, twice (once a try), before the run gave the hour up.
    expect(check.asked.length).toBeGreaterThanOrEqual(2 * 719);
    const lied = new Set(liar.asked);
    expect(check.asked.every((n) => lied.has(n))).toBe(true);
    // The meter keeps reading instead of saying something wrong.
    expect(levelOf(stored().samples, BUSY, NOW)).toBeNull();
    // Wanted again (a new run) with an honest usual RPC: the month is read, and the busiest hour reads busy.
    await fill(rpcClient({ base: honestBase, tip: GWEI }).client, check.client);
    expect(stored().samples.length).toBeGreaterThanOrEqual(710);
    expect(levelOf(stored().samples, BUSY, NOW)?.band).toBe(4);
  });

  it('the other way (PoC B): it says the month cost 1 gwei; none of that is kept, so 5 gwei is not made the busiest fifth', async () => {
    await fill(rpcClient({ base: () => GWEI, tip: GWEI }).client, rpcClient({ base: honestBase, tip: GWEI }).client);
    // HEAD: 5 gwei read 「混んでいる方（上から 1%）」, band 4 (red, larger).
    expect(stored().samples).toEqual([]);
    expect(levelOf(stored().samples, 5 * GWEI, NOW)).toBeNull();
  });

  it('two honest RPCs keep every sample, the very ones the usual client alone keeps today', async () => {
    await fill(rpcClient({ base: honestBase }).client);
    const alone = stored().samples;
    expect(alone.length).toBeGreaterThanOrEqual(710);
    fresh();
    await fill(rpcClient({ base: honestBase }).client, rpcClient({ base: honestBase }).client);
    expect(stored().samples).toEqual(alone);
    expect(coverage(stored().samples, NOW).ready).toBe(true);
  });

  it('rpcs[1] down, or without eth_feeHistory: what the usual client read is kept as before', async () => {
    await fill(rpcClient({ base: honestBase }).client);
    const alone = stored().samples;
    fresh();
    await fill(rpcClient({ base: honestBase }).client, rpcClient({ base: honestBase, fail: true }).client);
    expect(stored().samples).toEqual(alone);
    fresh();
    await fill(rpcClient({ base: honestBase }).client, rpcClient({ base: honestBase, tip: null }).client);
    // The usual client's tips stay: the meter still compares base fee and tip.
    expect(stored().samples).toEqual(alone);
    expect(priceKind(stored().samples)).toBe('full');
  });

  it('tips 20% apart, or tiny ones (1e6 and 1.3e6 wei): every sample is kept, with the lower tip, and the meter gets ready', async () => {
    await fill(rpcClient({ base: honestBase }).client);
    const count = stored().samples.length;
    fresh();
    await fill(rpcClient({ base: honestBase, tip: 1.2 * GWEI }).client, rpcClient({ base: honestBase, tip: GWEI }).client);
    expect(stored().samples).toHaveLength(count);
    expect(stored().samples.every((s) => s.tip === GWEI)).toBe(true);
    expect(levelOf(stored().samples, BUSY, NOW)).not.toBeNull();
    fresh();
    await fill(rpcClient({ base: honestBase, tip: 1e6 }).client, rpcClient({ base: honestBase, tip: 1.3e6 }).client);
    expect(stored().samples).toHaveLength(count);
    expect(stored().samples.every((s) => s.tip === 1e6)).toBe(true);
    expect(levelOf(stored().samples, BUSY, NOW)).not.toBeNull();
  });

  it('a block other than the one asked for (the usual RPC picks its own block of the hour, true as it is) is not kept', async () => {
    // Asked for block n, it answers with block n + 100, twenty minutes on: real, but its pick.
    await fillStep(ethereum, rpcClient({ base: honestBase, shift: 100 }).client, new Map(), rpcClient({ base: honestBase }).client);
    // HEAD kept its ten.
    expect(stored().samples).toEqual([]);
  });
});

describe('A2-L52, review of c8d8a25: the usual RPC picks which blocks rpcs[1] is asked for', () => {
  it.each([
    ['past the real head (its chain 10,000,000 blocks on): rpcs[1] has no such blocks', HEAD + 10_000_000, (n: number) => n > HEAD],
    ['before London (its chain at block 12,000,000): rpcs[1] has the blocks, without a base fee', 12_000_000, (n: number) => n < LONDON],
  ])('it makes up a chain %s; three runs of 500 gwei keep none of it, and the meter is not turned upside down', async (_, head, where) => {
    const liar = rpcClient({ base: () => 500 * GWEI, tip: GWEI, head });
    const check = rpcClient({ base: honestBase, tip: GWEI });
    for (let run = 0; run < 3; run++) await fill(liar.client, check.client);
    // c8d8a25 took these as blocks rpcs[1] could not say about and kept all 719, at 500 gwei: the busiest hour read band
    // 0, 「30 日の中で空いている方（下から 1%）」.
    expect(stored().samples).toEqual([]);
    expect(levelOf(stored().samples, BUSY, NOW)).toBeNull();
    // rpcs[1] answered each step (its newest block) and was asked for every hour, twice a run, each time a block it
    // could not give.
    expect(check.asked.length).toBeGreaterThanOrEqual(3 * 2 * 719);
    expect(check.asked.every(where)).toBe(true);
  });

  it('rpcs[1]’s eth_feeHistory fails for some blocks of each step: a block it gave no tip for is not kept on the usual RPC’s 500 gwei tip while it gave tips for others', async () => {
    const liar = rpcClient({ base: honestBase, tip: 500 * GWEI });
    const check = rpcClient({ base: honestBase, tip: GWEI / 10, flakyTips: true });
    for (let run = 0; run < 3; run++) await fill(liar.client, check.client);
    // c8d8a25 kept half the month with the usual RPC's 500 gwei tip, and the busiest hour read band 2. (A step in which
    // rpcs[1] gives no tip at all keeps the usual tips, as before: the test above, rpcs[1] without eth_feeHistory.)
    expect(stored().samples.every((s) => s.tip === GWEI / 10)).toBe(true);
    // The hours dropped were read again in later steps and runs: the month is read, and the busiest hour reads busy.
    expect(coverage(stored().samples, NOW).ready).toBe(true);
    expect(levelOf(stored().samples, BUSY, NOW)?.band).toBe(4);
  });
});

describe('A2-L52: rpcs[1] is read side by side with the usual client, and waited for in full', () => {
  it('a slower rpcs[1]: a step takes as long as the slower of the two reads, not both one after the other', async () => {
    jest.useFakeTimers();
    let done = false;
    const own = rpcClient({ base: honestBase, ms: 1_000 });
    const check = rpcClient({ base: honestBase, ms: 1_400 });
    const step = fillStep(ethereum, own.client, new Map(), check.client).then((more) => {
      done = true;
      return more;
    });
    // The newest block (1 s) and one well back for the pace (1 s), then the ten hours' blocks from both at once (1.4 s).
    await jest.advanceTimersByTimeAsync(3_350);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    expect(await step).toBe(true);
    expect(stored().samples).toHaveLength(10);
  });

  it('a usual RPC that makes its blocks up and answers at once: rpcs[1], however much slower (3 s), is waited for, and none is kept', async () => {
    jest.useFakeTimers();
    let done = false;
    const step = fillStep(ethereum, rpcClient({ base: () => 500 * GWEI }).client, new Map(), rpcClient({ base: honestBase, ms: 3_000 }).client).then((more) => {
      done = true;
      return more;
    });
    await jest.advanceTimersByTimeAsync(2_950);
    expect(done).toBe(false);
    await jest.advanceTimersByTimeAsync(100);
    expect(done).toBe(true);
    expect(await step).toBe(true);
    // f6e3cd6 stopped waiting for rpcs[1] 1.5 s after the usual reads, and kept these ten at 500 gwei.
    expect(stored().samples).toEqual([]);
  });

  it('an rpcs[1] that takes the requests and never answers: its client gives up after 8 s, and the step then keeps the usual reads as before', async () => {
    jest.useFakeTimers();
    const sizes: number[] = [];
    const prev = globalThis.fetch;
    // Every request to rpcs[1] left hanging until its client calls it off.
    globalThis.fetch = ((_: unknown, init?: RequestInit) => {
      sizes.push((JSON.parse(String(init?.body)) as unknown[]).length);
      return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    }) as typeof fetch;
    try {
      let done = false;
      // rpcs[1]'s client as step() asks it: batches of 3, given up after 8 s.
      void fillStep(ethereum, rpcClient({ base: honestBase, ms: 1_000 }).client, new Map(), publicOpinions(ethereum, 3)[0]).then(() => {
        done = true;
      });
      // rpcs[1] is asked for its newest block at once (given up at 8 s: it does not answer this step), for the ten
      // blocks at 2 s (after the newest block and one well back), the usual reads are in at 3 s, and rpcs[1] is given
      // up at 10 s.
      await jest.advanceTimersByTimeAsync(9_900);
      expect(sizes).toEqual([1, 3, 3, 3, 3, 3, 3, 2]);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(200);
      expect(done).toBe(true);
      expect(stored().samples).toHaveLength(10);
    } finally {
      // Nothing left hanging on the shared client for the tests after this one (viem would join their reads to it).
      await jest.advanceTimersByTimeAsync(10_000);
      globalThis.fetch = prev;
    }
  });
});

describe('A2-L52, review of f6e3cd6: rpcs[1] slower than the usual RPC, which lies and answers at once', () => {
  /** One step as the app runs it: to its end, then the 2 s pause before the next (STEP_MS). */
  async function stepAsTheAppDoes(step: Promise<boolean>): Promise<boolean> {
    let more: boolean | undefined;
    let failed: unknown;
    step.then(
      (m) => (more = m),
      (e: unknown) => (failed = e ?? new Error('failed')),
    );
    while (more === undefined && failed === undefined) await jest.advanceTimersByTimeAsync(100);
    if (failed !== undefined) throw failed;
    await jest.advanceTimersByTimeAsync(2_000);
    return more === true;
  }

  it.each([
    ['Android (5 requests at once to one host), 400 ms each', 5, 400],
    ['Android (5 requests at once to one host), 500 ms each', 5, 500],
    ['no line (iOS over HTTP/2), 1.6 s each', Infinity, 1_600],
  ])('%s: three runs of 500 gwei keep none of it, and the meter is not turned upside down', async (_, max, ms) => {
    jest.useFakeTimers({ now: NOW * 1000 });
    const liar = rpcClient({ base: () => 500 * GWEI, tip: GWEI });
    // Each read of rpcs[1] a request of its own, the worst case: 20 a step, four rounds of five on Android (the app's
    // batches of 3 make it 7 requests, two rounds).
    const check = rpcClient({ base: honestBase, tip: GWEI, via: host(max, ms) });
    for (let run = 0; run < 3; run++) {
      const tried = new Map<number, number>();
      while (await stepAsTheAppDoes(fillStep(ethereum, liar.client, tried, check.client))) {}
    }
    // f6e3cd6 kept 3 (400 ms) or 5 (500 ms) of every ten, or all ten (1.6 s), never to be read again; within a few runs
    // the busiest hour read band 0, 「30 日の中で空いている方（下から 1%）」.
    expect(stored().samples).toEqual([]);
    expect(levelOf(stored().samples, BUSY, NOW)).toBeNull();
    // rpcs[1] was asked for every hour, twice a run.
    expect(check.asked.length).toBeGreaterThanOrEqual(3 * 2 * 719);
  });
});

/**
 * One RPC over JSON-RPC, for viem's own transports: `base(t)` is the base fee it gives a block of time t. With `head`,
 * a chain of its own making whose newest block is that one (at NOW, one every 12 s before it), each block with a base
 * fee; without it, the real chain: newest block HEAD, `result: null` for one after it, no base fee before London.
 */
function chainRpc(base: (t: number) => number, head?: number): FakeRpc {
  const top = head ?? HEAD;
  const at = (n: number) => NOW - (top - n) * 12;
  const ZERO32 = `0x${'00'.repeat(32)}`;
  const block = (n: number) => ({
    number: numberToHex(n), hash: `0x${n.toString(16).padStart(64, '0')}`, parentHash: ZERO32,
    baseFeePerGas: head === undefined && n < LONDON ? undefined : numberToHex(BigInt(base(at(n)))),
    gasLimit: numberToHex(36_000_000), gasUsed: '0x0', timestamp: numberToHex(at(n)), transactions: [], difficulty: '0x0', extraData: '0x',
    logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: ZERO32, nonce: '0x0000000000000000', receiptsRoot: ZERO32,
    sha3Uncles: ZERO32, size: '0x0', stateRoot: ZERO32, totalDifficulty: '0x0', transactionsRoot: ZERO32, uncles: [],
  });
  const num = (v: unknown) => (v === 'latest' ? top : Number(BigInt(v as string)));
  const rpc = fakeRpc();
  rpc.handlers = {
    eth_chainId: () => ({ result: '0x1' }),
    eth_blockNumber: () => ({ result: numberToHex(top) }),
    eth_getBlockByNumber: (p) => ({ result: num(p[0]) > top ? null : block(num(p[0])) }),
    eth_feeHistory: (p) => {
      if (num(p[1]) > top) return { error: { code: -32000, message: 'request beyond head block' } };
      const fee = numberToHex(BigInt(base(at(num(p[1])))));
      return { result: { oldestBlock: numberToHex(num(p[1])), baseFeePerGas: [fee, fee], gasUsedRatio: [0.5], reward: [[numberToHex(GWEI)]] } };
    },
  };
  return rpc;
}

describe('A2-L52: the app’s own run (startGasHistory, useGasHistory) asks rpcs[1] beside the usual client', () => {
  let first: FakeRpc;
  let second: FakeRpc;
  let third: FakeRpc;
  let net: { restore(): void };
  /** How many calls each request to rpcs[1] carried. */
  let toSecond: number[] = [];
  beforeAll(() => {
    net = fakeFetch((url) => (url.startsWith(FIRST) ? first : url.startsWith(SECOND) ? second : url.startsWith(THIRD) ? third : undefined));
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? 'null')) as unknown;
      if (String(input).startsWith(SECOND)) toSecond.push(Array.isArray(body) ? body.length : 1);
      return inner(input, init);
    }) as typeof fetch;
  });
  afterAll(() => net.restore());

  it('rpcs[0] says every past block cost 500 gwei, rpcs[1] and rpcs[2] the truth: after the first step none of it is kept', async () => {
    first = chainRpc(() => 500 * GWEI);
    second = chainRpc(honestBase);
    third = chainRpc(honestBase);
    toSecond = [];
    startGasHistory();
    const hook = await renderHook(() => useGasHistory(ethereum));
    try {
      // The first step ends by writing what it kept.
      await waitFor(() => expect(driver().get('gasHistory.v1.ethereum')).not.toBeNull());
    } finally {
      stopGasHistory();
      await hook.unmount();
    }
    // The usual client read the newest block, one well back and ten hours from rpcs[0]; rpcs[1] was asked for its own
    // newest block, and for the ten.
    expect(first.calls.filter((m) => m === 'eth_getBlockByNumber')).toHaveLength(12);
    expect(second.calls.filter((m) => m === 'eth_blockNumber')).toHaveLength(1);
    expect(second.calls.filter((m) => m === 'eth_getBlockByNumber')).toHaveLength(10);
    // Its newest block in a request of its own as the step starts; then, in JSON-RPC batches of 3 at most (dRPC refuses
    // more), the 20 reads (block and tip of each) in 7 requests, which Android sends in two rounds of its 5 at once,
    // not four (f6e3cd6: 20 requests of one).
    expect(toSecond).toEqual([1, 3, 3, 3, 3, 3, 3, 2]);
    expect(third.calls).toEqual([]);
    // HEAD kept rpcs[0]'s ten hours at 500 gwei.
    expect(stored().samples).toEqual([]);
    expect(hook.result.current.samples).toEqual([]);
  });

  it('rpcs[0] makes up a chain 10,000,000 blocks past the real head at 500 gwei, and rpcs[1] answers `result: null` for its blocks: none of them is kept', async () => {
    first = chainRpc(() => 500 * GWEI, HEAD + 10_000_000);
    second = chainRpc(honestBase);
    third = chainRpc(honestBase);
    toSecond = [];
    startGasHistory();
    const hook = await renderHook(() => useGasHistory(ethereum));
    try {
      await waitFor(() => expect(driver().get('gasHistory.v1.ethereum')).not.toBeNull());
    } finally {
      stopGasHistory();
      await hook.unmount();
    }
    // c8d8a25 kept all ten at 500 gwei (viem's BlockNotFoundError counted as "rpcs[1] could not say").
    expect(stored().samples).toEqual([]);
    expect(hook.result.current.samples).toEqual([]);
    // rpcs[1] gave its newest block (it answers this step) and none of the ten (each above it).
    expect(second.calls.filter((m) => m === 'eth_blockNumber')).toHaveLength(1);
    expect(second.calls.filter((m) => m === 'eth_getBlockByNumber')).toHaveLength(10);
  });
});

describe('A2-L52: removing an added network forgets its 30 days', () => {
  const ARB = { chainId: 42161, name: 'Arb', rpc: 'https://rpc-a.example.org/v1', symbol: 'ETH', explorer: null };
  const KEY = 'gasHistory.v1.custom:42161';
  const add = () => {
    grant('network.add');
    addCustomNetwork(ARB);
    return getNetwork('custom:42161');
  };
  const remove = () => {
    grant('network.remove');
    removeCustomNetwork(42161);
  };

  it('what was kept goes with the network, and the same chain id added again starts with nothing', async () => {
    const arb = add();
    const tried = new Map<number, number>();
    // An added network's one RPC is the owner's: there is no public one to check it with.
    while (await fillStep(arb, rpcClient({ base: honestBase }).client, tried)) {}
    expect(stored(KEY, 42161).samples.length).toBeGreaterThanOrEqual(710);
    remove();
    // HEAD left the key, and the network added again showed those samples.
    expect(driver().get(KEY)).toBeNull();
    const again = add();
    const hook = await renderHook(() => useGasHistory(again));
    expect(hook.result.current.samples).toEqual([]);
    await hook.unmount();
    remove();
  });

  it('a step still reading when the network is removed does not write it back', async () => {
    jest.useFakeTimers();
    const arb = add();
    const step = fillStep(arb, rpcClient({ base: honestBase, ms: 1_000 }).client, new Map());
    await jest.advanceTimersByTimeAsync(500);
    remove();
    await jest.advanceTimersByTimeAsync(3_000);
    expect(await step).toBe(false);
    expect(driver().get(KEY)).toBeNull();
  });
});
