/**
 * The proof of concept F15-01 (docs/security/poc/2026-12-11/tests/F15-01-code), turned round (audit A2-L64): a payment
 * is proved by the receipts of enough RPCs, not by one RPC's copy of a receipt. Three RPCs, as on Polygon (the token)
 * and Ethereum (the coin), and two where a case says so. One of them lies about a real transaction: for a token, it
 * adds a Transfer of the price to the shop to its logs and to its copy of the receipt; for the coin, it says the
 * transaction sent the shop the price, from a payer of its choosing. Or its copy of the receipt cannot be read.
 * startWatch/lookAgain are the real code; only the chain below is made up.
 */
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hex } from 'viem';

import { confirmationsFor } from '../confirmations';
import { lookAgain, startWatch, type Reader, type WatchTarget } from '../watch';

const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const MALLORY = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const STRANGER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const OTHER = '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const bh = (n: bigint) => `0x${n.toString(16).padStart(64, 'b')}` as Hex;
const PRICE = 450n;
const COIN_PRICE = 10n ** 16n;

const rawLog = (p: { from: Address; to: Address; value: bigint; tx: Hex; token?: Address; block: bigint }) => ({
  address: p.token ?? JPYC,
  topics: encodeEventTopics({ abi: [TRANSFER], eventName: 'Transfer', args: { from: p.from, to: p.to } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [p.value]),
  blockNumber: p.block,
  transactionHash: p.tx,
  logIndex: 0,
});
type RawLog = ReturnType<typeof rawLog>;
const decoded = (l: RawLog) => ({
  args: { from: `0x${(l.topics[1] as Hex).slice(26)}` as Address, to: `0x${(l.topics[2] as Hex).slice(26)}` as Address, value: BigInt(l.data) },
  blockNumber: l.blockNumber,
  transactionHash: l.transactionHash,
});

class NotFound extends Error {
  name = 'TransactionReceiptNotFoundError';
}

/** A transaction on the chain: `to` is the token's contract for a token transfer, the receiver for the coin. */
type RealTx = { hash: Hex; block: bigint; from: Address; to: Address; value: bigint; logs: RawLog[] };
const tokenTx = (p: { hash: Hex; block: bigint; from: Address; to: Address; value: bigint; token?: Address }): RealTx => ({
  hash: p.hash,
  block: p.block,
  from: p.from,
  to: p.token ?? JPYC,
  value: 0n,
  logs: [rawLog({ from: p.from, to: p.to, value: p.value, tx: p.hash, token: p.token, block: p.block })],
});
const coinTx = (p: { hash: Hex; block: bigint; from: Address; to: Address; value: bigint }): RealTx => ({ ...p, logs: [] });

/** An RPC that tells the truth about the chain made of `real`. */
function honest(real: RealTx[], head: () => bigint): Reader {
  return {
    getBlockNumber: async () => head(),
    getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
      real
        .filter((t) => t.block >= fromBlock && t.block <= toBlock)
        .flatMap((t) => t.logs.filter((l) => l.address === JPYC && (l.topics[2] as Hex).toLowerCase().endsWith(SHOP.slice(2).toLowerCase())).map(decoded)),
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      transactions: real.filter((t) => t.block === blockNumber).map((t) => ({ hash: t.hash, from: t.from, to: t.to, value: t.value, type: 'eip1559' })),
    }),
    getBalance: async ({ blockNumber }: { blockNumber: bigint }) => real.filter((t) => t.to === SHOP && t.block <= blockNumber).reduce((a, t) => a + t.value, 0n),
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const t = real.find((x) => x.hash === hash);
      if (!t) throw new NotFound('none');
      return { status: 'success', blockNumber: t.block, blockHash: bh(t.block), from: t.from, to: t.to, logs: t.logs, type: 'eip1559', gasUsed: 21_000n, effectiveGasPrice: 1n };
    },
    getCode: async () => '0x',
  } as unknown as Reader;
}

/** Answers the head as `truth` does, `lag` blocks lower: the least advanced RPC is the one whose logs and blocks are read. */
const behind = (truth: Reader, lag: bigint) => async () => (await truth.getBlockNumber()) - lag;

/** Rate-limited on receipts, true otherwise. */
const busy = (truth: Reader) => ({ ...truth, getTransactionReceipt: async () => Promise.reject(new Error('HTTP request failed. Status: 429')) }) as unknown as Reader;

/**
 * True about the chain, except a Transfer of the price from MALLORY to the shop inside `tx`: in its answer to
 * eth_getLogs (in block `opts.block`, by default the transaction's own) and in its copy of the receipt.
 */
function forger(truth: Reader, tx: RealTx, opts: { block?: bigint; lag?: bigint } = {}): Reader {
  const forged = rawLog({ from: MALLORY, to: SHOP, value: PRICE, tx: tx.hash, block: opts.block ?? tx.block });
  return {
    ...truth,
    getBlockNumber: behind(truth, opts.lag ?? 0n),
    getLogs: async () => [decoded(forged)],
    getTransactionReceipt: async (a: { hash: Hex }) => {
      const r = (await truth.getTransactionReceipt(a)) as unknown as { logs: unknown[] };
      return a.hash === tx.hash ? { ...r, logs: [...r.logs, forged] } : r;
    },
  } as unknown as Reader;
}

/**
 * True about the chain, except that `tx` sent the shop the coin price from MALLORY: the only transaction of its block
 * as it gives it, and in its copy of the receipt.
 */
function namer(truth: Reader, tx: RealTx, lag = 0n): Reader {
  return {
    ...truth,
    getBlockNumber: behind(truth, lag),
    getBlock: async (a: { blockNumber: bigint }) =>
      a.blockNumber === tx.block ? { transactions: [{ hash: tx.hash, from: MALLORY, to: SHOP, value: COIN_PRICE, type: 'eip1559' }] } : truth.getBlock(a),
    getTransactionReceipt: async (a: { hash: Hex }) => {
      const r = (await truth.getTransactionReceipt(a)) as unknown as object;
      return a.hash === tx.hash ? { ...r, from: MALLORY, to: SHOP } : r;
    },
  } as unknown as Reader;
}

describe('a token payment is in the receipts of enough RPCs (audit A2-L64)', () => {
  const target: WatchTarget = { token: JPYC, to: SHOP, amount: PRICE, need: confirmationsFor('polygon') };
  /** Someone else's transfer of another token, in the block after the order began. */
  const UNRELATED = tokenTx({ hash: h(0xabc), block: 1001n, from: STRANGER, to: OTHER, value: 7n, token: OTHER });
  /** The same, long before the order. */
  const OLD = tokenTx({ hash: h(0xdef), block: 500n, from: STRANGER, to: OTHER, value: 7n, token: OTHER });
  const PAID = tokenTx({ hash: h(0x123), block: 1001n, from: ALICE, to: SHOP, value: PRICE });

  it('the first RPC alone cannot make someone else’s transaction the payment', async () => {
    let head = 1000n;
    const truth = honest([UNRELATED], () => head);
    const clients = [forger(truth, UNRELATED), truth, truth];
    let state = await startWatch(clients, target);
    head = 1001n + 20n;
    state = await lookAgain(clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [], refused: [UNRELATED.hash] });
  });

  it('nor the second, whose logs are read, when the first does not answer for the receipt', async () => {
    let head = 1000n;
    const truth = honest([UNRELATED], () => head);
    const clients = [busy(truth), forger(truth, UNRELATED, { lag: 1n }), truth];
    let state = await startWatch(clients, target);
    head = 1001n + 20n;
    state = await lookAgain(clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [{ hash: UNRELATED.hash }] });
  });

  it('nor bring back a transaction from before the order, its log in its own block or after the start', async () => {
    for (const block of [OLD.block, 1001n]) {
      let head = 1000n;
      const truth = honest([OLD], () => head);
      const clients = [forger(truth, OLD, { block }), truth, truth];
      let state = await startWatch(clients, target);
      head = 1001n + 20n;
      state = await lookAgain(clients, target, state);
      expect(state.found).toBeNull();
    }
  });

  it('a real payment is found as before, by three RPCs or by the two that answer', async () => {
    let head = 1000n;
    const truth = honest([PAID], () => head);
    for (const clients of [[truth, truth, truth], [busy(truth), truth, truth]]) {
      head = 1000n;
      let state = await startWatch(clients, target);
      head = 1001n + 20n;
      state = await lookAgain(clients, target, state);
      expect(state.found).toEqual({ hash: PAID.hash, payer: ALICE, block: 1001n, amount: PRICE });
    }
  });

  it('a copy of the receipt that cannot be read does not have the Transfer: two other RPCs find it, with one other it waits', async () => {
    let head = 1000n;
    const truth = honest([PAID], () => head);
    const broken = [
      // A receipt without its logs.
      async (a: { hash: Hex }) => ({ ...(await truth.getTransactionReceipt(a)), logs: null }),
      // A log whose address is not one.
      async (a: { hash: Hex }) => ({ ...(await truth.getTransactionReceipt(a)), logs: PAID.logs.map((l) => ({ ...l, address: '0xnot' })) }),
    ].map((getTransactionReceipt) => ({ ...truth, getTransactionReceipt }) as unknown as Reader);
    for (const bad of broken) {
      head = 1000n;
      let clients = [bad, truth, truth];
      let state = await startWatch(clients, target);
      head = 1001n + 20n;
      state = await lookAgain(clients, target, state);
      expect(state.found).toEqual({ hash: PAID.hash, payer: ALICE, block: 1001n, amount: PRICE });

      head = 1000n;
      clients = [bad, truth];
      state = await startWatch(clients, target);
      head = 1001n + 20n;
      state = await lookAgain(clients, target, state);
      expect(state).toMatchObject({ found: null, candidates: [{ hash: PAID.hash }] });
    }
  });
});

describe('a payment in the coin is sent to the shop by its payer, as the receipts of enough RPCs say (audit A2-L64)', () => {
  const target: WatchTarget = { token: null, to: SHOP, amount: COIN_PRICE, need: confirmationsFor('ethereum') };
  /** Alice's real payment of the price. */
  const PAID = coinTx({ hash: h(0x456), block: 1001n, from: ALICE, to: SHOP, value: COIN_PRICE });
  /** Someone else's coin, sent elsewhere in the same block. */
  const ELSEWHERE = coinTx({ hash: h(0x789), block: 1001n, from: STRANGER, to: OTHER, value: 1n });

  it('the first RPC names a transaction that went elsewhere, in the block the payment came in: not the payment', async () => {
    let head = 1000n;
    const truth = honest([PAID, ELSEWHERE], () => head);
    const clients = [namer(truth, ELSEWHERE), truth, truth];
    let state = await startWatch(clients, target);
    head = 1003n;
    state = await lookAgain(clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [], refused: [ELSEWHERE.hash] });
  });

  // Until audit A4-L19 the payment was refused here, and so never found, by one RPC naming another payer once.
  it('the first RPC names another payer for the payment that came in: it is the payment, from the payer the others say', async () => {
    let head = 1000n;
    const truth = honest([PAID, ELSEWHERE], () => head);
    const clients = [namer(truth, PAID), truth, truth];
    let state = await startWatch(clients, target);
    head = 1003n;
    state = await lookAgain(clients, target, state);
    expect(state.found).toEqual({ hash: PAID.hash, payer: ALICE, block: 1001n, amount: COIN_PRICE });
  });

  it('nor the second, whose block is read, when the first does not answer for the receipt', async () => {
    let head = 1000n;
    const truth = honest([PAID, ELSEWHERE], () => head);
    const clients = [busy(truth), namer(truth, ELSEWHERE, 1n), truth];
    let state = await startWatch(clients, target);
    head = 1003n;
    state = await lookAgain(clients, target, state);
    // Turned away for good: two blocks say that it went elsewhere (audit A4-I84; before, only waited on).
    expect(state).toMatchObject({ found: null, candidates: [], refused: [ELSEWHERE.hash] });
  });

  it('a real payment is found as before, by three RPCs or by the two that answer', async () => {
    let head = 1000n;
    const truth = honest([PAID, ELSEWHERE], () => head);
    for (const clients of [[truth, truth, truth], [busy(truth), truth, truth]]) {
      head = 1000n;
      let state = await startWatch(clients, target);
      head = 1003n;
      state = await lookAgain(clients, target, state);
      expect(state.found).toEqual({ hash: PAID.hash, payer: ALICE, block: 1001n, amount: COIN_PRICE });
    }
  });
});
