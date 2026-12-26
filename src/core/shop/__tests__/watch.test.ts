import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hex } from 'viem';

import { BLOCK_SPAN, CoinNotCheckable, KEEP_WATCH_MS, LOG_OVERLAP, LOG_SPAN, MAX_SEEN, READ_ON_MS, TooFewAnswers, lookAgain, lookForMore, startWatch, type Reader, type WatchTarget } from '../watch';

const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const OTHER_TOKEN = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Address;
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const blockHash = (n: bigint, fork = 0) => `0x${(n + BigInt(fork) * 1_000_000n).toString(16).padStart(64, 'b')}` as Hex;
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

type Log = { from: Address; value: bigint; block: bigint | null; hash: Hex; token?: Address };
type Tx = { from: Address; to: Address | null; value: bigint; hash: Hex; type?: string; typeHex?: Hex };
type ReceiptOver = { status?: 'success' | 'reverted'; block?: bigint; fork?: number; logs?: Log[]; gasUsed?: bigint };

const transferLog = (l: Log) => ({
  address: l.token ?? TOKEN,
  topics: encodeEventTopics({ abi: [TRANSFER], eventName: 'Transfer', args: { from: l.from, to: SHOP } }),
  data: encodeAbiParameters([{ type: 'uint256' }], [l.value]),
  blockNumber: l.block,
  transactionHash: l.hash,
  logIndex: 0,
});

class NotFound extends Error {
  name = 'TransactionReceiptNotFoundError';
}

/**
 * A chain made of what the test puts in it, asked through two RPCs. By default both RPCs see the same chain, and every
 * transaction in it went through; a test can give an RPC its own head, hide receipts from it, make it answer
 * "no logs" for blocks it does not have yet, or let it keep the state (balances) of recent blocks only.
 */
function chain() {
  const c = {
    head: 100n,
    heads: [] as (bigint | 'down' | undefined)[],
    logs: [] as Log[],
    blocks: new Map<bigint, Tx[]>(),
    balances: new Map<bigint, bigint>(),
    receipts: new Map<Hex, ReceiptOver>(),
    hidden: [new Set<Hex>(), new Set<Hex>()],
    behind: [] as (bigint | undefined)[],
    /** For each RPC, the oldest block whose state it still keeps (a node that is not an archive). */
    keptFrom: [] as (bigint | undefined)[],
    code: '0x' as Hex,
    calls: { getLogs: [] as { fromBlock: bigint; toBlock: bigint }[], getBlock: [] as bigint[], receipts: 0 },
    clients: [] as Reader[],
  };
  const balanceAt = (n: bigint) => {
    let b = 0n;
    for (const [at, v] of [...c.balances].sort((x, y) => (x[0] < y[0] ? -1 : 1))) if (at <= n) b = v;
    return b;
  };
  const receiptOf = (h: Hex) => {
    const over = c.receipts.get(h) ?? {};
    const log = c.logs.find((l) => l.hash === h && l.block !== null);
    const inBlock = [...c.blocks].find(([, txs]) => txs.some((tx) => tx.hash === h));
    if (!log && !inBlock) return null;
    const block = over.block ?? log?.block ?? inBlock![0];
    const tx = inBlock?.[1].find((x) => x.hash === h);
    return {
      status: over.status ?? 'success',
      blockNumber: block,
      blockHash: blockHash(block!, over.fork),
      from: tx?.from,
      to: tx?.to,
      logs: (over.logs ?? (log ? [log] : [])).map(transferLog),
      type: tx?.type ?? 'eip1559',
      typeHex: tx?.typeHex,
      gasUsed: over.gasUsed ?? 21_000n,
      effectiveGasPrice: 1n,
    };
  };
  const reader = (i: number): Reader =>
    ({
      getBlockNumber: async () => {
        const h = c.heads[i] ?? c.head;
        if (h === 'down') throw new Error('timeout');
        return h;
      },
      getBalance: async ({ blockNumber }: { blockNumber: bigint }) => {
        const kept = c.keptFrom[i];
        if (kept !== undefined && blockNumber < kept) throw new Error('missing trie node');
        return balanceAt(blockNumber);
      },
      getCode: async () => c.code,
      getLogs: async ({ fromBlock, toBlock, args, address }: { fromBlock: bigint; toBlock: bigint; args: { to: Address }; address: Address }) => {
        c.calls.getLogs.push({ fromBlock, toBlock });
        expect([address, args.to]).toEqual([TOKEN, SHOP]);
        const has = c.behind[i];
        return c.logs
          .filter((l) => (l.token ?? TOKEN) === TOKEN && (l.block === null || (l.block >= fromBlock && l.block <= toBlock && (has === undefined || l.block <= has))))
          .map((l) => ({ args: { from: l.from, to: SHOP, value: l.value }, blockNumber: l.block, transactionHash: l.hash }));
      },
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
        c.calls.getBlock.push(blockNumber);
        return { transactions: c.blocks.get(blockNumber) ?? [] };
      },
      getTransactionReceipt: async ({ hash: h }: { hash: Hex }) => {
        c.calls.receipts += 1;
        const r = c.hidden[i].has(h) ? null : receiptOf(h);
        if (!r) throw new NotFound('none');
        return r;
      },
    }) as unknown as Reader;
  c.clients = [reader(0), reader(1)];
  return c;
}

describe('a payment in a token', () => {
  const target: WatchTarget = { token: TOKEN, to: SHOP, amount: 450n };

  it('begins after the newest block and finds the exact amount once its receipt says it went through', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    expect(state).toMatchObject({ start: 100n, scanned: 100n, found: null, others: [], candidates: [] });

    c.head = 102n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, target, state);
    expect(c.calls.getLogs).toEqual([{ fromBlock: 101n, toBlock: 102n }]);
    expect(state.found).toEqual({ hash: hash(1), payer: ALICE, block: 101n, amount: 450n });
    expect(state.scanned).toBe(102n);
  });

  it('does not take a payment from before the watch began', async () => {
    const c = chain();
    c.logs.push({ from: ALICE, value: 450n, block: 100n, hash: hash(1) });
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
    expect(c.calls.getLogs).toEqual([{ fromBlock: 101n, toBlock: 101n }]);
  });

  it('reports other amounts beside it, once each, and keeps looking', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: BOB, value: 400n, block: 101n, hash: hash(2) });
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
    expect(state.others).toEqual([{ hash: hash(2), payer: BOB, block: 101n, amount: 400n }]);

    c.head = 102n;
    c.logs.push({ from: ALICE, value: 450n, block: 102n, hash: hash(3) });
    state = await lookAgain(c.clients, target, state);
    expect(state.found?.payer).toBe(ALICE);
    expect(state.others).toHaveLength(1);
  });

  it('other amounts pushed out by the cap are not added again when their block is read again (review 2026-12-15)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    for (let n = 1; n <= 7; n++) c.logs.push({ from: BOB, value: 400n + BigInt(n), block: 101n, hash: hash(n) });
    state = await lookAgain(c.clients, target, state);
    const shown = state.others.map((x) => x.hash);
    expect(shown).toEqual([3, 4, 5, 6, 7].map(hash));
    // The next looks read block 101 again: the list the register shows stays as it is.
    for (const head of [102n, 103n, 104n]) {
      c.head = head;
      state = await lookAgain(c.clients, target, state);
      expect(state.others.map((x) => x.hash)).toEqual(shown);
    }
    // A new one still comes in, newest last.
    c.head = 105n;
    c.logs.push({ from: ALICE, value: 900n, block: 105n, hash: hash(8) });
    state = await lookAgain(c.clients, target, state);
    expect(state.others.map((x) => x.hash)).toEqual([4, 5, 6, 7, 8].map(hash));
  });

  it('a log read once is kept in `seen` only while its block is read again, and at most MAX_SEEN', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: BOB, value: 400n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, target, state);
    expect(state.seen).toHaveLength(1);
    // Still read again at the look that reaches 64 blocks past it; let go at the one after.
    c.head = 101n + LOG_OVERLAP;
    state = await lookAgain(c.clients, target, state);
    expect(state.seen).toHaveLength(1);
    c.head += 1n;
    state = await lookAgain(c.clients, target, state);
    expect(state.seen).toHaveLength(0);
    c.head += 1n;
    for (let n = 0; n < MAX_SEEN + 10; n++) c.logs.push({ from: BOB, value: 400n, block: c.head, hash: hash(1000 + n) });
    state = await lookAgain(c.clients, target, state);
    expect(state.seen).toHaveLength(MAX_SEEN);
  });

  it('takes the first of two payments of the same amount', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) }, { from: BOB, value: 450n, block: 101n, hash: hash(2) });
    state = await lookAgain(c.clients, target, state);
    expect(state.found?.payer).toBe(ALICE);
  });

  it('leaves out transfers of nothing and logs without a block yet', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: BOB, value: 0n, block: 101n, hash: hash(4) }, { from: ALICE, value: 450n, block: null, hash: hash(5) });
    state = await lookAgain(c.clients, target, state);
    expect([state.found, state.others, state.candidates]).toEqual([null, [], []]);
  });

  it('reads a long gap a span at a time, the last two blocks again', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 100n + LOG_SPAN + 10n;
    state = await lookAgain(c.clients, target, state);
    expect(state.scanned).toBe(100n + LOG_SPAN);
    state = await lookAgain(c.clients, target, state);
    expect(state.scanned).toBe(c.head);
    expect(c.calls.getLogs).toEqual([
      { fromBlock: 101n, toBlock: 100n + LOG_SPAN },
      { fromBlock: 100n + LOG_SPAN - LOG_OVERLAP + 1n, toBlock: c.head },
    ]);
  });

  it('a transfer whose transaction failed is not the payment (audit H4)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    c.receipts.set(hash(1), { status: 'reverted' });
    state = await lookAgain(c.clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [], refused: [hash(1)] });
    expect(c.calls.receipts).toBeGreaterThan(0);
    // Read again in the overlap, it is not asked about again.
    const asked = c.calls.receipts;
    c.head = 102n;
    state = await lookAgain(c.clients, target, state);
    expect(c.calls.receipts).toBe(asked);
  });

  it('a receipt without the token’s own Transfer of the amount to the shop is not the payment', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    c.receipts.set(hash(1), { logs: [{ from: ALICE, value: 450n, block: 101n, hash: hash(1), token: OTHER_TOKEN }] });
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
    c.logs.push({ from: BOB, value: 450n, block: 101n, hash: hash(2) });
    c.receipts.set(hash(2), { logs: [{ from: BOB, value: 449n, block: 101n, hash: hash(2) }] });
    c.head = 102n;
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
  });

  it('one RPC with the receipt is not enough while the other has none; it is found once both do (audit L12)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    c.hidden[1].add(hash(1));
    state = await lookAgain(c.clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [{ hash: hash(1) }] });
    c.hidden[1].clear();
    state = await lookAgain(c.clients, target, state);
    expect(state.found?.hash).toBe(hash(1));
  });

  it('two RPCs that put it in different blocks are not agreement', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    c.receipts.set(hash(1), { fork: 1 });
    const second = c.clients[1].getTransactionReceipt;
    c.clients[1] = { ...c.clients[1], getTransactionReceipt: async (a: { hash: Hex }) => ({ ...(await second(a)), blockHash: blockHash(101n, 2) }) } as Reader;
    state = await lookAgain(c.clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [{ hash: hash(1) }] });
  });

  it('reads no further than the least advanced RPC has, and reads the last blocks again (audit L12)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.heads = [105n, 103n];
    state = await lookAgain(c.clients, target, state);
    expect(state.scanned).toBe(103n);
    expect(c.calls.getLogs).toEqual([{ fromBlock: 101n, toBlock: 103n }]);

    // The RPC said it had block 104 but answered "no logs" for it: the next look reads it again.
    c.heads = [104n, 104n];
    c.behind = [103n, 103n];
    c.logs.push({ from: ALICE, value: 450n, block: 104n, hash: hash(1) });
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
    c.behind = [];
    state = await lookAgain(c.clients, target, state);
    expect(state.found?.hash).toBe(hash(1));
    expect(c.calls.getLogs.at(-1)).toEqual({ fromBlock: 101n, toBlock: 104n });
  });

  it('finds a payment whose log the RPC left out for longer than two blocks: its logs lag behind the block it names (question 3, 2026-12-15)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.logs.push({ from: ALICE, value: 450n, block: 104n, hash: hash(1) });
    // A load-balanced RPC: the newest block from one server, the logs from another three blocks behind it.
    for (const head of [104n, 105n, 106n]) {
      c.head = head;
      c.behind = [head - 3n, head - 3n];
      state = await lookAgain(c.clients, target, state);
      expect(state.found).toBeNull();
    }
    c.head = 107n;
    c.behind = [104n, 104n];
    state = await lookAgain(c.clients, target, state);
    expect(state.found?.hash).toBe(hash(1));
    // Never more than one call for the logs at a look, and never before the watch began.
    expect(c.calls.getLogs.every((x) => x.fromBlock >= 101n)).toBe(true);
    expect(c.calls.getLogs).toHaveLength(4);
  });

  it('waits until it is in enough blocks, counted from the least advanced RPC', async () => {
    const c = chain();
    const two = { ...target, need: 2 };
    let state = await startWatch(c.clients, two);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, two, state);
    expect(state).toMatchObject({ found: null, confirmations: { have: 1, need: 2 } });
    c.heads = [102n, 101n];
    state = await lookAgain(c.clients, two, state);
    expect(state.found).toBeNull();
    c.heads = [102n, 102n];
    state = await lookAgain(c.clients, two, state);
    expect(state).toMatchObject({ found: { hash: hash(1), block: 101n }, confirmations: null });
  });

  it('after it is found, says it is gone when both RPCs lose its receipt, for two minutes', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, target, state, 0);
    expect(state.found).not.toBeNull();
    expect(await lookAgain(c.clients, target, state, 1000)).toBe(state);

    c.hidden[0].add(hash(1));
    expect(await lookAgain(c.clients, target, state, 2000)).toBe(state);
    c.hidden[1].add(hash(1));
    expect(await lookAgain(c.clients, target, state, KEEP_WATCH_MS + 1)).toBe(state);
    expect((await lookAgain(c.clients, target, state, 3000)).gone).toBe(true);
  });

  it('after it is found, says it is gone when it moved to another block', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, target, state, 0);
    c.receipts.set(hash(1), { block: 102n });
    expect((await lookAgain(c.clients, target, state, 1000)).gone).toBe(true);
  });

  it('a second payment of the same amount is told, this order\'s too: in the same look, or later, for ten minutes (audit A4 C277)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) }, { from: BOB, value: 450n, block: 101n, hash: hash(2) });
    state = await lookAgain(c.clients, target, state, 0);
    expect(state.found?.hash).toBe(hash(1));
    expect(state.again).toBeUndefined();
    state = await lookForMore(c.clients, target, state, 4000);
    expect(state).toMatchObject({ found: { hash: hash(1), payer: ALICE }, foundAt: 0, gone: false, again: [{ hash: hash(2), payer: BOB, blockHash: blockHash(101n) }] });
    c.head = 103n;
    c.logs.push({ from: ALICE, value: 450n, block: 103n, hash: hash(3) });
    state = await lookForMore(c.clients, target, state, 8000);
    expect(state.again?.map((x) => x.hash)).toEqual([hash(2), hash(3)]);
    expect(state.found?.hash).toBe(hash(1));
    // Nothing is counted twice, whatever is read again, and after ten minutes nothing is read.
    state = await lookForMore(c.clients, target, state, 12_000);
    expect(state.again).toHaveLength(2);
    expect(await lookForMore(c.clients, target, state, READ_ON_MS + 1)).toBe(state);
  });

  it('what the register sent for another order is not this one\'s payment, whatever its amount: it is told apart (audit A4 C276)', async () => {
    const c = chain();
    const of = { ...target, notMine: new Set([hash(1), hash(2)]) };
    let state = await startWatch(c.clients, of);
    c.head = 102n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) }, { from: ALICE, value: 300n, block: 101n, hash: hash(2) });
    state = await lookAgain(c.clients, of, state);
    expect(state).toMatchObject({ found: null, others: [], candidates: [] });
    expect(state.earlier?.map((x) => x.amount)).toEqual(expect.arrayContaining([450n, 300n]));
    // This order's own payment is found beside it.
    c.head = 103n;
    c.logs.push({ from: BOB, value: 450n, block: 103n, hash: hash(3) });
    state = await lookAgain(c.clients, of, state);
    expect(state.found?.hash).toBe(hash(3));
    expect(state.earlier).toHaveLength(2);
  });

  it('begins after the newest block an RPC has: one that lags or answers low does not bring back an earlier payment (audit A2-L60)', async () => {
    const c = chain();
    // A customer paid the same price for an earlier order, in block 60.
    c.logs.push({ from: ALICE, value: 450n, block: 60n, hash: hash(1) });
    c.heads = [100n, 50n];
    let state = await startWatch(c.clients, target);
    expect(state).toMatchObject({ start: 100n, scanned: 100n });
    // Nothing is read while an RPC has not got past the start.
    state = await lookAgain(c.clients, target, state);
    expect(c.calls.getLogs).toEqual([]);
    c.heads = [];
    c.head = 102n;
    state = await lookAgain(c.clients, target, state);
    expect(c.calls.getLogs).toEqual([{ fromBlock: 101n, toBlock: 102n }]);
    expect(state.found).toBeNull();
  });

  it('a transfer whose receipt is in a block at or before the start is not the payment (audit A2-L60, A2-L64)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    // The logs read put an earlier payment in a block after the start; the receipts say where it really is.
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    c.receipts.set(hash(1), { block: 90n });
    state = await lookAgain(c.clients, target, state);
    expect(state).toMatchObject({ found: null, candidates: [], refused: [hash(1)] });
  });

  it('a log outside the blocks asked for is not read (audit A2-L64)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 90n, hash: hash(1) }, { from: BOB, value: 450n, block: 102n, hash: hash(2) });
    // Asked for block 101, the RPC whose logs are read answers with logs of blocks 90 and 102.
    const first = c.clients[0];
    c.clients[0] = {
      ...first,
      getLogs: async () => [
        { args: { from: ALICE, to: SHOP, value: 450n }, blockNumber: 90n, transactionHash: hash(1) },
        { args: { from: BOB, to: SHOP, value: 450n }, blockNumber: 102n, transactionHash: hash(2) },
      ],
    } as unknown as Reader;
    state = await lookAgain(c.clients, target, state);
    expect([state.found, state.candidates, state.others, c.calls.receipts]).toEqual([null, [], [], 0]);
  });

  it('a payment that an earlier order took is not this one\'s (audit A2-L60)', async () => {
    const c = chain();
    // Taken for an earlier order in block 101, while both RPCs still answer 100 at the start.
    const again: WatchTarget = { ...target, taken: new Map([[hash(1), blockHash(101n)]]) };
    let state = await startWatch(c.clients, again);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, again, state);
    expect(state).toMatchObject({ found: null, candidates: [], refused: [hash(1)] });
    c.head = 102n;
    c.logs.push({ from: BOB, value: 450n, block: 102n, hash: hash(2) });
    state = await lookAgain(c.clients, again, state);
    expect(state).toMatchObject({ found: { hash: hash(2), block: 102n }, foundBlockHash: blockHash(102n) });
  });

  it('a payment that an earlier order took is known however the logs write its hash (audit A2-L60)', async () => {
    const c = chain();
    const again: WatchTarget = { ...target, taken: new Map([[`0x${'ab'.repeat(32)}` as Hex, blockHash(101n)]]) };
    let state = await startWatch(c.clients, again);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: `0x${'AB'.repeat(32)}` });
    state = await lookAgain(c.clients, again, state);
    expect([state.found, state.candidates]).toEqual([null, []]);
  });

  it('the same transaction in another block is not the one an earlier order took: a local chain started afresh (audit A2-L60)', async () => {
    const c = chain();
    const again: WatchTarget = { ...target, taken: new Map([[hash(1), blockHash(101n, 1)]]) };
    let state = await startWatch(c.clients, again);
    c.head = 101n;
    c.logs.push({ from: ALICE, value: 450n, block: 101n, hash: hash(1) });
    state = await lookAgain(c.clients, again, state);
    expect(state.found).toEqual({ hash: hash(1), payer: ALICE, block: 101n, amount: 450n });
  });

  it('does not go on when too few RPCs answer', async () => {
    const c = chain();
    c.heads = [undefined, 'down'];
    await expect(startWatch(c.clients, target)).rejects.toBeInstanceOf(TooFewAnswers);
    // A network with one RPC: that one decides.
    expect((await startWatch([c.clients[0]], target)).scanned).toBe(100n);
  });
});

describe('a payment in the network coin', () => {
  const target: WatchTarget = { token: null, to: SHOP, amount: 1000n };

  it('reads blocks only when the balance has changed', async () => {
    const c = chain();
    c.balances.set(0n, 5000n);
    let state = await startWatch(c.clients, target);
    expect(state).toMatchObject({ scanned: 100n, found: null, others: [] });

    c.head = 103n;
    state = await lookAgain(c.clients, target, state);
    expect([state.scanned, c.calls.getBlock]).toEqual([103n, []]);
    // The balance where the watch began, read once every RPC has that block (audit A2-L60).
    expect(state.startBalance).toBe(5000n);

    c.head = 105n;
    c.balances.set(104n, 6000n);
    c.blocks.set(104n, [
      { from: BOB, to: ALICE, value: 1000n, hash: hash(1) },
      { from: ALICE, to: SHOP, value: 1000n, hash: hash(2) },
    ]);
    state = await lookAgain(c.clients, target, state);
    expect(c.calls.getBlock.slice(0, 4)).toEqual([102n, 103n, 104n, 105n]);
    expect(state.found).toEqual({ hash: hash(2), payer: ALICE, block: 104n, amount: 1000n });
  });

  it('a failed transaction of the price beside 1 wei that did arrive is not the payment (audit H4)', async () => {
    const c = chain();
    c.balances.set(0n, 5000n);
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.balances.set(101n, 5001n);
    c.blocks.set(101n, [
      { from: ALICE, to: SHOP, value: 1n, hash: hash(1) },
      { from: ALICE, to: SHOP, value: 1000n, hash: hash(2) },
    ]);
    c.receipts.set(hash(2), { status: 'reverted' });
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
    expect(c.calls.receipts).toBeGreaterThan(0);
  });

  it('an OP-stack deposit is not even a candidate (audit H4)', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.balances.set(101n, 1n);
    c.blocks.set(101n, [{ from: ALICE, to: SHOP, value: 1000n, hash: hash(2), type: 'deposit', typeHex: '0x7e' }]);
    state = await lookAgain(c.clients, target, state);
    expect([state.found, state.candidates]).toEqual([null, []]);
  });

  it('a transaction that went through but did not raise the balance by the amount is not the payment', async () => {
    const c = chain();
    c.balances.set(0n, 5000n);
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.balances.set(101n, 5001n);
    c.blocks.set(101n, [{ from: ALICE, to: SHOP, value: 1000n, hash: hash(2) }]);
    state = await lookAgain(c.clients, target, state);
    expect(state).toMatchObject({ found: null, refused: [hash(2)] });
  });

  it('adds back what the shop itself spent in the same block', async () => {
    const c = chain();
    c.balances.set(0n, 5000n);
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.balances.set(101n, 5979n);
    c.blocks.set(101n, [
      { from: ALICE, to: SHOP, value: 1000n, hash: hash(2) },
      { from: SHOP, to: BOB, value: 0n, hash: hash(3) },
    ]);
    c.receipts.set(hash(3), { gasUsed: 21n });
    state = await lookAgain(c.clients, target, state);
    expect(state.found?.hash).toBe(hash(2));
  });

  it('reports another amount and keeps looking', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.balances.set(101n, 700n);
    c.blocks.set(101n, [{ from: BOB, to: SHOP, value: 700n, hash: hash(1) }]);
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toBeNull();
    expect(state.others).toEqual([{ hash: hash(1), payer: BOB, block: 101n, amount: 700n }]);
  });

  it('counts exactly the amount arriving from inside a contract call, with nobody to name, under enough blocks', async () => {
    const c = chain();
    const two = { ...target, need: 2 };
    let state = await startWatch(c.clients, two);
    c.head = 101n;
    c.balances.set(101n, 1000n);
    state = await lookAgain(c.clients, two, state);
    expect(state.found).toBeNull();
    c.head = 102n;
    state = await lookAgain(c.clients, two, state);
    expect(state.found).toEqual({ hash: null, payer: null, block: 101n, amount: 1000n });
  });

  it('is not fooled by the shop paying a fee of its own', async () => {
    const c = chain();
    c.balances.set(0n, 5000n);
    let state = await startWatch(c.clients, target);
    c.head = 101n;
    c.balances.set(101n, 4979n);
    c.blocks.set(101n, [{ from: SHOP, to: BOB, value: 0n, hash: hash(1) }]);
    state = await lookAgain(c.clients, target, state);
    expect([state.found, state.others, state.candidates]).toEqual([null, [], []]);
  });

  it('begins after the newest block an RPC has: one that lags does not bring back an earlier payment (audit A2-L60)', async () => {
    const c = chain();
    // The earlier order's payment, in block 90.
    c.balances.set(90n, 1000n);
    c.blocks.set(90n, [{ from: ALICE, to: SHOP, value: 1000n, hash: hash(2) }]);
    c.heads = [100n, 89n];
    let state = await startWatch(c.clients, target);
    expect(state).toMatchObject({ start: 100n, scanned: 100n });
    expect(state.startBalance).toBeUndefined();
    c.heads = [];
    for (const head of [101n, 102n, 103n]) {
      c.head = head;
      state = await lookAgain(c.clients, target, state);
    }
    expect(state).toMatchObject({ found: null, startBalance: 1000n });
  });

  it('reads the balance where the watch began only once the RPCs say it alike; the coin from inside a contract call is still counted (audit A2-L60)', async () => {
    const c = chain();
    c.balances.set(0n, 1000n);
    const two = { ...target, need: 2 };
    let state = await startWatch(c.clients, two);
    // On the first look, the second RPC says another balance where the watch began.
    const second = c.clients[1];
    let once = true;
    c.clients[1] = {
      ...second,
      getBalance: async (a: { address: Address; blockNumber: bigint }) => {
        if (a.blockNumber !== 100n || !once) return second.getBalance(a);
        once = false;
        return 999n;
      },
    } as Reader;
    c.head = 101n;
    state = await lookAgain(c.clients, two, state);
    expect(state.startBalance).toBeUndefined();
    // Alike at the next look: read then. The coin arrives from inside a contract's call, in block 102.
    c.head = 102n;
    c.balances.set(102n, 2000n);
    state = await lookAgain(c.clients, two, state);
    expect(state).toMatchObject({ startBalance: 1000n, found: null });
    c.head = 103n;
    state = await lookAgain(c.clients, two, state);
    expect(state.found).toEqual({ hash: null, payer: null, block: 102n, amount: 1000n });
  });

  it('an RPC that gets past the start only after the other let the state of that block go: looking goes on, and a payment then is found (audit A2-L60)', async () => {
    const c = chain();
    c.balances.set(0n, 5000n);
    // The second RPC is far behind when the watch begins after block 100.
    c.heads = [100n, 20n];
    let state = await startWatch(c.clients, target);
    expect(state.start).toBe(100n);
    // It gets there when the first is at block 300 and keeps the state of the last 128 blocks only.
    c.heads = [];
    c.head = 300n;
    c.keptFrom = [300n - 128n];
    for (let i = 0; i < 20 && state.scanned < 300n; i++) state = await lookAgain(c.clients, target, state);
    expect(state).toMatchObject({ scanned: 300n, found: null });
    // The balance at block 100 is no longer had alike: left unread.
    expect(state.startBalance).toBeUndefined();
    // The customer pays now.
    c.head = 301n;
    c.balances.set(301n, 6000n);
    c.blocks.set(301n, [{ from: ALICE, to: SHOP, value: 1000n, hash: hash(2) }]);
    state = await lookAgain(c.clients, target, state);
    expect(state.found).toEqual({ hash: hash(2), payer: ALICE, block: 301n, amount: 1000n });
  });

  it('is not taken at an address with code', async () => {
    const c = chain();
    c.code = '0xef0100aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await expect(startWatch(c.clients, target)).rejects.toBeInstanceOf(CoinNotCheckable);
  });

  it('reads a long gap a span at a time', async () => {
    const c = chain();
    let state = await startWatch(c.clients, target);
    c.head = 100n + BLOCK_SPAN + 5n;
    c.balances.set(101n, 1n);
    state = await lookAgain(c.clients, target, state);
    expect(state.scanned).toBe(100n + BLOCK_SPAN);
    expect(c.calls.getBlock).toHaveLength(Number(BLOCK_SPAN));
  });
});
