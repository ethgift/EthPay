/**
 * The proofs of concept REG-1 and REG-2 (docs/security/poc/2026-12-13/reg/highHead.poc.test.ts), turned round:
 * - A3-L13: one RPC that names a block far ahead at the start does not put the start beyond the chain: the watch
 *   begins after the newest block enough RPCs have, and the payment is found. With only two answering, it begins
 *   after the higher one; when they are far apart, the lower one is kept and gone back to (no further than
 *   START_SPREAD before what the RPCs then say) once both say a block well before the start, so that a liar that
 *   stops is outlasted, while one that answers low does not bring back an earlier payment (A2-L60, review R-A2-1,
 *   R-A2-2). Too few answers still throw TooFewAnswers.
 * - A3-L14: made-up Transfer logs that the other RPCs have no receipt for do not keep the candidate places: a real
 *   payment that comes later takes one, and the made-up ones leave after a while.
 * startWatch/lookAgain are the real code; only the chain below is made up (as in watchStaleStart.test.ts).
 */
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hex } from 'viem';

import { confirmationsFor } from '../confirmations';
import { DROP_UNSEEN_AFTER, lookAgain, START_SPREAD, startWatch, TooFewAnswers, type Reader, type WatchState, type WatchTarget } from '../watch';

const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const bh = (n: bigint) => `0x${n.toString(16).padStart(64, 'b')}` as Hex;

class NotFound extends Error {
  name = 'TransactionReceiptNotFoundError';
}

type Paid = { hash: Hex; block: bigint; from: Address; value: bigint; token: Address | null };

function chain(paid: Paid[], head: () => bigint): Reader {
  const log = (p: Paid) => ({
    address: p.token!,
    topics: encodeEventTopics({ abi: [TRANSFER], eventName: 'Transfer', args: { from: p.from, to: SHOP } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [p.value]),
    blockNumber: p.block,
    transactionHash: p.hash,
    logIndex: 0,
  });
  return {
    getBlockNumber: async () => head(),
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
      paid
        .filter((p) => p.token && p.block >= fromBlock && p.block <= toBlock && p.block <= head())
        .map((p) => ({ args: { from: p.from, to: SHOP, value: p.value }, blockNumber: p.block, transactionHash: p.hash })),
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const p = paid.find((x) => x.hash === hash && x.block <= head());
      if (!p) throw new NotFound('none');
      return { status: 'success', blockNumber: p.block, blockHash: bh(p.block), from: p.from, to: p.token ?? SHOP, logs: p.token ? [log(p)] : [], type: 'eip1559', gasUsed: 21_000n, effectiveGasPrice: 1n };
    },
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      transactions: paid.filter((p) => !p.token && p.block === blockNumber).map((p) => ({ hash: p.hash, from: p.from, to: SHOP, value: p.value, type: 'eip1559' })),
    }),
    getBalance: async ({ blockNumber }: { blockNumber: bigint }) => paid.filter((p) => !p.token && p.block <= blockNumber).reduce((a, p) => a + p.value, 0n),
    getCode: async () => '0x',
  } as unknown as Reader;
}

async function look(clients: Reader[], target: WatchTarget, state: WatchState, n: number): Promise<WatchState> {
  for (let i = 0; i < n && !state.found; i++) state = await lookAgain(clients, target, state);
  return state;
}

describe('A3-L13: one RPC that names a far-off newest block at the start does not blind the register', () => {
  it.each([0, 1, 2])('token (JPYC): the liar in place %i of three is outvoted, and the payment is found', async (place) => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 99_999_999n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, truth, truth];
    clients[place] = liar;
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };

    let state = await startWatch(clients, target);
    expect(state.start).toBe(20_000_000n);
    lie = null;
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 60 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB, block: 20_000_001n, amount: 450n });
  });

  it('a liar that keeps answering far too high at every look does not hide it either', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    const liar = { ...truth, getBlockNumber: async () => 99_999_999n } as unknown as Reader;
    const clients = [truth, liar, truth];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 60 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), block: 20_000_001n });
  });

  it('the coin (ETH) is found the same way', async () => {
    let head = 20_000_000n;
    const price = 10n ** 16n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 30_000_000n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, liar, truth];
    const target: WatchTarget = { token: null, to: SHOP, amount: price, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    expect(state.start).toBe(20_000_000n);
    lie = null;
    paid.push({ hash: h(8), block: 20_000_001n, from: BOB, value: price, token: null });
    for (let i = 0; i < 30 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(8), payer: BOB, block: 20_000_001n, amount: price });
  });

  it.each([0, 1])('two RPCs (the liar in place %i): one far-off answer begins the watch after it, and the watch goes back once both say a block before it', async (place) => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 99_999_999n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, truth];
    clients[place] = liar;
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };

    let state = await startWatch(clients, target);
    expect(state).toMatchObject({ start: 99_999_999n, low: 20_000_000n });
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    // While it keeps saying so, nothing is read.
    for (let i = 0; i < 5; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state).toMatchObject({ start: 99_999_999n, found: null });
    lie = null;
    for (let i = 0; i < 30 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.start).toBe(20_000_000n);
    expect(state.low).toBeUndefined();
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB, block: 20_000_001n, amount: 450n });
  });

  it('two RPCs: an honest one behind a load balancer that answers a block or two back does not bring the start back with a low liar (A2-L60)', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [{ hash: h(1), block: 19_999_990n, from: ALICE, value: 450n, token: JPYC }];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 19_999_000n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    let jitter = 0n;
    const honest = { ...truth, getBlockNumber: async () => head - jitter } as unknown as Reader;
    const clients = [liar, honest];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    expect(state).toMatchObject({ start: 20_000_000n, low: 19_999_000n });
    jitter = 2n;
    lie = 19_999_998n;
    state = await look(clients, target, state, 3);
    expect(state.start).toBe(20_000_000n);
    jitter = 0n;
    lie = null;
    for (let i = 0; i < 20; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state).toMatchObject({ start: 20_000_000n, found: null });
  });

  it('two RPCs: one that answered low at the start (A2-L60) cannot bring the start back by answering a little below it later', async () => {
    let head = 20_000_000n;
    // A past customer paid the same price ten blocks before this order.
    const paid: Paid[] = [{ hash: h(1), block: 19_999_990n, from: ALICE, value: 450n, token: JPYC }];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 19_999_000n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [liar, truth];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    expect(state).toMatchObject({ start: 20_000_000n, low: 19_999_000n });
    // Close to the honest one, but below the start: the honest one has the start, so it is not gone back from.
    lie = 19_999_995n;
    state = await look(clients, target, state, 3);
    expect(state.start).toBe(20_000_000n);
    lie = null;
    for (let i = 0; i < 20; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state).toMatchObject({ start: 20_000_000n, found: null });
    expect(state.low).toBeUndefined();
  });

  it('three RPCs, one down at the start: the watch goes back once the liar stops', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let down = true;
    const flaky = { ...truth, getBlockNumber: async () => (down ? Promise.reject(new Error('down')) : head) } as unknown as Reader;
    let lie: bigint | null = 99_999_999n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, liar, flaky];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    expect(state).toMatchObject({ start: 99_999_999n, low: 20_000_000n });
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    down = false;
    state = await look(clients, target, state, 3);
    expect(state.start).toBe(99_999_999n);
    lie = null;
    for (let i = 0; i < 30 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.start).toBe(20_000_000n);
    expect(state.found).toMatchObject({ hash: h(7), block: 20_000_001n });
  });

  it('two RPCs that do not answer at all: too few, as before', async () => {
    const down = { ...chain([], () => 1n), getBlockNumber: async () => Promise.reject(new Error('down')) } as unknown as Reader;
    await expect(startWatch([chain([], () => 100n), down], { token: JPYC, to: SHOP, amount: 450n })).rejects.toBeInstanceOf(TooFewAnswers);
  });

  it('two honest RPCs a few blocks apart still begin, at the higher of the two (review R-A2-1)', async () => {
    const paid: Paid[] = [];
    const a = chain(paid, () => 20_000_000n);
    const b = chain(paid, () => 20_000_000n - START_SPREAD);
    const state = await startWatch([a, b], { token: JPYC, to: SHOP, amount: 450n });
    expect(state.start).toBe(20_000_000n);
    expect(state.low).toBeUndefined();
  });

  it('one RPC alone is taken as it answers', async () => {
    const state = await startWatch([chain([], () => 123n)], { token: JPYC, to: SHOP, amount: 450n });
    expect(state.start).toBe(123n);
  });
});

describe('review R-A2-1, R-A2-2: an RPC that answers low cannot bring the start back to an earlier payment (A2-L60)', () => {
  const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };

  // R-A2-1: three RPCs, one down (as when one refuses). A liar answers 8 blocks low at the start; the two answers are
  // close, so the watch begins after the higher one, and a same-amount payment 5 blocks before the order (not taken
  // here, as on another register) does not pay this order.
  it('only two answer, close: the watch begins after the higher one, and a low liar does not bring back a payment before the order', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [{ hash: h(1), block: 19_999_995n, from: ALICE, value: 450n, token: JPYC }];
    const truth = chain(paid, () => head);
    const down = { ...truth, getBlockNumber: async () => Promise.reject(new Error('down')) } as unknown as Reader;
    let lie: bigint | null = head - START_SPREAD;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, liar, down];
    let state = await startWatch(clients, target);
    expect(state.start).toBe(20_000_000n);
    expect(state.low).toBeUndefined();
    lie = null;
    for (let i = 0; i < 20; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toBeNull();
    // The customer's own payment, after the order, is found.
    paid.push({ hash: h(7), block: head + 1n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 20 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB });
  });

  it('two honest RPCs 2 blocks apart (third down): a payment 1 block before the order does not count; the one after it does', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [{ hash: h(1), block: 19_999_999n, from: ALICE, value: 450n, token: JPYC }];
    const truth = chain(paid, () => head);
    const lag = { ...truth, getBlockNumber: async () => head - 2n } as unknown as Reader;
    const down = { ...truth, getBlockNumber: async () => Promise.reject(new Error('down')) } as unknown as Reader;
    const clients = [truth, lag, down];
    let state = await startWatch(clients, target);
    expect(state.start).toBe(20_000_000n);
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 20 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB, block: 20_000_001n });
  });

  it('a liar a few blocks high (within START_SPREAD) does not hide a payment after its number', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    const liar = { ...truth, getBlockNumber: async () => head + START_SPREAD } as unknown as Reader;
    const clients = [truth, liar];
    let state = await startWatch(clients, target);
    expect(state.start).toBe(20_000_000n + START_SPREAD);
    paid.push({ hash: h(7), block: state.start + 1n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 40 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB });
  });

  // R-A2-2: the kept `low` is the lowest answer, which can be the liar's. An honest RPC behind a load balancer that
  // answers 3 blocks back once (more than BACK_SLACK), with the liar close to it, does not send the start back to the
  // liar's number: no further back than START_SPREAD before what they then say.
  it('a low liar at the start + one 3-block step back of the honest RPC: the start goes back a few blocks at most', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [{ hash: h(1), block: 19_999_500n, from: ALICE, value: 450n, token: JPYC }];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 19_999_000n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    let jitter = 0n;
    const honest = { ...truth, getBlockNumber: async () => head - jitter } as unknown as Reader;
    const clients = [liar, honest];
    let state = await startWatch(clients, target);
    expect(state).toMatchObject({ start: 20_000_000n, low: 19_999_000n });
    jitter = 3n;
    lie = 19_999_997n;
    state = await look(clients, target, state, 1);
    expect(state.start).toBeGreaterThanOrEqual(20_000_000n - 3n - START_SPREAD);
    jitter = 0n;
    lie = null;
    for (let i = 0; i < 200 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toBeNull();
  });

  it('a far-high liar that lies for a long while and then stops: the watch goes back (to START_SPREAD before the chain) and a payment then is found', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 99_999_999n;
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, liar];
    let state = await startWatch(clients, target);
    expect(state).toMatchObject({ start: 99_999_999n, low: 20_000_000n });
    for (let i = 0; i < 30; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    lie = null;
    state = await look(clients, target, state, 1);
    expect(state.start).toBe(head - START_SPREAD);
    expect(state.low).toBeUndefined();
    paid.push({ hash: h(7), block: head + 1n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 20 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB });
  });
});

describe('A3-L14: logs of made-up transactions from the least advanced RPC do not keep the candidate places', () => {
  type Fake = { args: { from: Address; to: Address; value: bigint }; blockNumber: bigint; transactionHash: Hex };
  /** An RPC one block behind (so its logs are the ones read), adding `fakes` to its logs while `lying()`. */
  function laggingLiar(truth: Reader, head: () => bigint, fakes: Fake[], lying: () => boolean): Reader {
    return {
      ...truth,
      getBlockNumber: async () => head() - 1n,
      getLogs: async (a: { fromBlock: bigint; toBlock: bigint }) => {
        const real = (await (truth as unknown as { getLogs: (x: unknown) => Promise<Fake[]> }).getLogs(a)) as Fake[];
        return lying() ? [...fakes.filter((f) => f.blockNumber >= a.fromBlock && f.blockNumber <= a.toBlock), ...real] : real;
      },
    } as unknown as Reader;
  }
  const fake = (n: number, block: bigint): Fake => ({ args: { from: BOB, to: SHOP, value: 450n }, blockNumber: block, transactionHash: h(n) });

  it('the real payment that comes after the made-up ones is found, and the made-up ones leave', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lying = true;
    const fakes = [101, 102, 103, 104].map((n) => fake(n, 20_000_001n));
    const liar = laggingLiar(truth, () => head, fakes, () => lying);
    const clients = [truth, liar, truth];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    head += 2n;
    state = await look(clients, target, state, 1);
    expect(state.candidates).toHaveLength(4);
    lying = false;
    paid.push({ hash: h(7), block: head + 1n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 30 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB, amount: 450n });
  });

  it('made-up candidates that the other RPCs have no receipt for are let go after a while', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lying = true;
    const fakes = [101, 102].map((n) => fake(n, 20_000_001n));
    const liar = laggingLiar(truth, () => head, fakes, () => lying);
    const clients = [truth, liar, truth];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    head += 2n;
    state = await look(clients, target, state, 1);
    lying = false;
    expect(state.candidates).toHaveLength(2);
    for (let i = 0; i < DROP_UNSEEN_AFTER; i++) state = await look(clients, target, state, 1);
    expect(state.candidates).toEqual([]);
    expect(state.unseen).toBeUndefined();
    // Let go, not refused: a transaction that does go in later is still taken.
    expect(state.refused).toEqual([]);
  });

  it('made-up candidates let go stay gone while their block is still read again (LOG_OVERLAP, review 2026-12-15)', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    const fakes = [101, 102].map((n) => fake(n, 20_000_001n));
    // The liar keeps giving its made-up logs at every look.
    const liar = laggingLiar(truth, () => head, fakes, () => true);
    const clients = [truth, liar, truth];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    head += 2n;
    state = await look(clients, target, state, 1);
    expect(state.candidates).toHaveLength(2);
    for (let i = 0; i < DROP_UNSEEN_AFTER; i++) state = await look(clients, target, state, 1);
    expect(state.candidates).toEqual([]);
    // Block 20_000_001 is read again for the next 64 blocks: the made-up logs in it are not taken in again.
    for (let i = 0; i < 10; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
      expect([state.candidates, state.unseen]).toEqual([[], undefined]);
    }
    paid.push({ hash: h(7), block: head + 1n, from: BOB, value: 450n, token: JPYC });
    for (let i = 0; i < 10 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7), payer: BOB });
  });

  it('a real payment being counted is not pushed out by made-up logs that come after it', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let lying = false;
    const fakes = [101, 102, 103, 104, 105].map((n) => fake(n, 20_000_004n));
    const liar = laggingLiar(truth, () => head, fakes, () => lying);
    const clients = [truth, liar, truth];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: 12 };
    let state = await startWatch(clients, target);
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    head += 3n;
    state = await look(clients, target, state, 1);
    expect(state.candidates.map((c) => c.hash)).toEqual([h(7)]);
    lying = true;
    head += 2n;
    state = await look(clients, target, state, 1);
    expect(state.candidates[0].hash).toBe(h(7));
    lying = false;
    for (let i = 0; i < 20 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7) });
  });

  it('an honest candidate whose receipt the others do not have yet is kept while they catch up', async () => {
    let head = 20_000_000n;
    const paid: Paid[] = [];
    const truth = chain(paid, () => head);
    let late = true;
    // The two others say "no receipt" for a while after the block, then have it.
    const slow = { ...truth, getTransactionReceipt: async (a: { hash: Hex }) => (late ? Promise.reject(new NotFound('none')) : truth.getTransactionReceipt(a)) } as unknown as Reader;
    const clients = [truth, slow, slow];
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('ethereum') };
    let state = await startWatch(clients, target);
    paid.push({ hash: h(7), block: 20_000_001n, from: BOB, value: 450n, token: JPYC });
    head += 1n;
    state = await look(clients, target, state, DROP_UNSEEN_AFTER - 1);
    expect(state.candidates.map((c) => c.hash)).toEqual([h(7)]);
    late = false;
    for (let i = 0; i < 20 && !state.found; i++) {
      head += 1n;
      state = await look(clients, target, state, 1);
    }
    expect(state.found).toMatchObject({ hash: h(7) });
  });
});
