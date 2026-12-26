/**
 * Audit A4-L19: 「ちがう金額の入金がありました」 was said on one RPC's record alone, and that record, with the amount (or
 * the payer) of the real payment changed once, kept the payment itself from ever being found. Now a record only names
 * the transactions to look at: how much came, and from whom, is what two RPCs say alike. Three RPCs, as on Ethereum;
 * the one whose record is read (a block behind the others) lies. startWatch/lookAgain are the real code.
 */
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hex } from 'viem';

import { DROP_UNSEEN_AFTER, lookAgain, startWatch, type Reader, type WatchState, type WatchTarget } from '../watch';

const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const MALLORY = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const bh = (n: bigint) => `0x${n.toString(16).padStart(64, 'b')}` as Hex;

type Move = { from: Address; value: bigint };
type Tx = { hash: Hex; block: bigint; moves: Move[]; failed?: true };
/** What the lying RPC says instead: of the logs (or the block), and of the receipts. */
type Lie = { record?: (t: Tx) => Move[]; receipt?: (t: Tx) => Move[]; made?: Tx[] };

/** A chain of three RPCs; once the watch began, the first is a block behind (so its record is the one read). It tells `lie` while it is set. */
function chain(token: boolean) {
  const c = { head: 100n, lag: 0n, txs: [] as Tx[], lie: null as Lie | null, hiddenFrom: new Set<number>(), blocksRead: 0 };
  const log = (m: Move, t: Tx, i: number) => ({
    address: JPYC,
    topics: encodeEventTopics({ abi: [TRANSFER], eventName: 'Transfer', args: { from: m.from, to: SHOP } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [m.value]),
    blockNumber: t.block,
    blockHash: bh(t.block),
    transactionHash: t.hash,
    logIndex: i,
  });
  const reader = (i: number): Reader => {
    const lie = () => (i === 0 ? c.lie : null);
    const record = (from: bigint, to: bigint) => [...c.txs, ...(lie()?.made ?? [])].filter((t) => t.block >= from && t.block <= to && !t.failed).map((t) => ({ t, moves: lie()?.record?.(t) ?? t.moves }));
    return {
      getBlockNumber: async () => (i === 0 ? c.head : c.head + c.lag),
      getLogs: async (p: { fromBlock: bigint; toBlock: bigint }) =>
        record(p.fromBlock, p.toBlock).flatMap(({ t, moves }) => moves.map((m, k) => ({ ...log(m, t, k), args: { from: m.from, to: SHOP, value: m.value } }))),
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => {
        c.blocksRead++;
        return { transactions: record(blockNumber, blockNumber).map(({ t, moves }) => ({ hash: t.hash, from: moves[0].from, to: SHOP, value: moves[0].value, type: 'eip1559' })) };
      },
      getBalance: async ({ blockNumber }: { blockNumber: bigint }) => (token ? 0n : c.txs.filter((t) => t.block <= blockNumber && !t.failed).reduce((a, t) => a + t.moves[0].value, 0n)),
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        const t = c.txs.find((x) => x.hash === hash);
        if (!t || c.hiddenFrom.has(i)) throw Object.assign(new Error('none'), { name: 'TransactionReceiptNotFoundError' });
        const moves = lie()?.receipt?.(t) ?? t.moves;
        return { status: t.failed ? 'reverted' : 'success', blockNumber: t.block, blockHash: bh(t.block), from: moves[0].from, to: token ? JPYC : SHOP, logs: token ? moves.map((m, k) => log(m, t, k)) : [], type: 'eip1559', gasUsed: 21_000n, effectiveGasPrice: 1n };
      },
      getCode: async () => '0x',
    } as unknown as Reader;
  };
  return { c, clients: [reader(0), reader(1), reader(2)] };
}

describe.each([
  ['a token', true],
  ['the coin', false],
])('%s', (_name, token) => {
  const target: WatchTarget = { token: token ? JPYC : null, to: SHOP, amount: 1050n, need: 2 };
  const paid = (value = 1050n, n = 1): Tx => ({ hash: h(n), block: 101n, moves: [{ from: ALICE, value }] });
  async function begun() {
    const { c, clients } = chain(token);
    let state: WatchState = await startWatch(clients, target);
    expect(state.start).toBe(100n);
    c.lag = 1n;
    const look = async (n = 1) => {
      for (let i = 0; i < n; i++) state = await lookAgain(clients, target, state);
      return state;
    };
    await look();
    return { c, look };
  }

  it('1,050 paid, and the record read says 105, once: no 「ちがう金額」, and it is found', async () => {
    const { c, look } = await begun();
    c.txs.push(paid());
    c.lie = { record: () => [{ from: ALICE, value: 105n }] };
    c.head = 101n;
    expect(await look()).toMatchObject({ found: null, others: [] });
    c.lie = null;
    c.head = 103n;
    expect(await look()).toMatchObject({ found: { hash: h(1), payer: ALICE, amount: 1050n }, others: [] });
  });

  it('the same for as long as the lie goes on, in its receipts too: the two others are believed', async () => {
    const { c, look } = await begun();
    c.txs.push(paid());
    c.lie = { record: () => [{ from: ALICE, value: 105n }], receipt: () => [{ from: ALICE, value: 105n }] };
    c.head = 103n;
    expect(await look()).toMatchObject({ found: { hash: h(1), payer: ALICE, amount: 1050n }, others: [] });
  });

  it('the payer changed, once: found all the same, with the payer the others say', async () => {
    const { c, look } = await begun();
    c.txs.push(paid());
    c.lie = { record: () => [{ from: MALLORY, value: 1050n }] };
    c.head = 101n;
    await look();
    c.lie = null;
    c.head = 103n;
    expect(await look()).toMatchObject({ found: { hash: h(1), payer: ALICE, amount: 1050n } });
  });

  it('nobody paid, and the record says 1,000,000: nothing is said, and it is let go', async () => {
    const { c, look } = await begun();
    c.lie = { made: [{ hash: h(9), block: 101n, moves: [{ from: MALLORY, value: 1_000_000n }] }] };
    c.head = 103n;
    const state = await look();
    expect(state).toMatchObject({ found: null, others: [], candidates: [] });
    // The coin's blocks are not even read while the balance is the same.
    expect(state.odd ?? []).toHaveLength(token ? 1 : 0);
    // Once its block is behind the ones read again, it is dropped after enough looks.
    c.head = 200n;
    expect((await look(DROP_UNSEEN_AFTER)).odd).toBeUndefined();
  });

  it('another amount really came: said, with the amount the others say, though the record says the price', async () => {
    const { c, look } = await begun();
    c.txs.push(paid(105n));
    c.head = 103n;
    expect((await look()).others).toEqual([{ hash: h(1), payer: ALICE, block: 101n, amount: 105n }]);
    const again = await begun();
    again.c.txs.push(paid(105n));
    if (token) again.c.lie = { record: () => [{ from: ALICE, value: 1050n }] };
    again.c.head = 103n;
    const state = await again.look();
    expect(state).toMatchObject({ found: null, candidates: [], others: [{ hash: h(1), payer: ALICE, amount: 105n }] });
    // Said once, however often its block is read again.
    expect((await again.look(3)).others).toHaveLength(1);
  });

  // The coin comes once in a transaction (from inside a contract's call it is not read).
  if (token)
    it('two other amounts in one transaction are said once each, however the record has them', async () => {
      const { c, look } = await begun();
      c.txs.push({ hash: h(1), block: 101n, moves: [{ from: ALICE, value: 500n }, { from: ALICE, value: 550n }] });
      c.head = 103n;
      expect((await look()).others.map((o) => o.amount)).toEqual([500n, 550n]);
      expect((await look(3)).others).toHaveLength(2);
      // Two of the same amount were two payments.
      c.txs.push({ hash: h(2), block: 104n, moves: [{ from: ALICE, value: 10n }, { from: ALICE, value: 10n }] });
      c.head = 106n;
      expect((await look()).others.map((o) => o.amount)).toEqual([500n, 550n, 10n, 10n]);
    });

  it('a transfer of another amount whose receipt only the first RPC has is said once a second one has it', async () => {
    const { c, look } = await begun();
    c.txs.push(paid(105n));
    c.hiddenFrom = new Set([1, 2]);
    c.head = 101n;
    expect((await look()).others).toEqual([]);
    c.hiddenFrom = new Set([1]);
    c.head = 102n;
    expect((await look()).others).toHaveLength(1);
  });
});

describe('what the register sent for the order itself (audit A4-J97)', () => {
  const target: WatchTarget = { token: JPYC, to: SHOP, amount: 1050n, need: 2, own: [h(1)] };
  /** The RPC whose record is read never has the payment in it. */
  const begun = async (over: Partial<Tx> = {}) => {
    const { c, clients } = chain(true);
    let state = await startWatch(clients, target);
    c.lag = 1n;
    const look = async () => (state = await lookAgain(clients, target, state));
    await look();
    c.lie = { record: () => [] };
    return { c, look, paid: { hash: h(1), block: 101n, moves: [{ from: ALICE, value: 1050n }], ...over } as Tx };
  };

  it('is found by its receipt, though the record of logs leaves it out: with its payer, under as many blocks', async () => {
    const { c, look, paid } = await begun();
    expect(await look()).toMatchObject({ found: null, candidates: [] });
    c.txs.push(paid);
    c.head = 101n;
    expect(await look()).toMatchObject({ found: null, confirmations: { have: 1, need: 2 } });
    c.head = 102n;
    expect(await look()).toMatchObject({ found: { hash: h(1), payer: ALICE, amount: 1050n, block: 101n }, others: [] });
  });

  it('also when one RPC goes on saying that it has no receipt; not on one RPC’s word', async () => {
    const { c, look, paid } = await begun();
    c.txs.push(paid);
    c.head = 103n;
    c.hiddenFrom = new Set([0, 1]);
    expect(await look()).toMatchObject({ found: null, candidates: [] });
    c.hiddenFrom = new Set([0]);
    expect(await look()).toMatchObject({ found: { hash: h(1), payer: ALICE } });
  });

  it.each([
    ['another amount came by it', { moves: [{ from: ALICE, value: 7n }] }, [{ hash: h(1), amount: 7n }]],
    ['it was turned back', { failed: true as const }, []],
  ])('%s: it is not the payment', async (_name, over, others) => {
    const { c, look, paid } = await begun(over);
    c.txs.push(paid);
    c.head = 103n;
    const state = await look();
    expect(state).toMatchObject({ found: null, candidates: [] });
    expect(state.others).toMatchObject(others);
    expect(await look()).toMatchObject({ found: null, others });
  });
});
