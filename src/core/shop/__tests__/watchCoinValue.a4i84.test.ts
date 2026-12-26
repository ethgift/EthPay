/**
 * Audit A4-I84 (what was left of A2-L60 and A2-L64, "to be settled before the register is released"): paying in the
 * network's own coin,
 *   - how much a transaction sent was read in one RPC's block alone, so that one RPC could show a stranger's 1 wei,
 *     beside the real payment in the same block, as the payment, and the coupon went to the stranger;
 *   - with one RPC more than 128 blocks behind, the payment was never taken: looked at only once that one had caught up,
 *     when the others no longer had the shop's balance at so old a block.
 * startWatch/lookAgain are the real code; the chain is played.
 */
import type { Address, Hex } from 'viem';

import { lookAgain, startWatch, type Reader, type WatchState, type WatchTarget } from '../watch';

// Public development addresses (Hardhat/Foundry): nothing is sent anywhere.
const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const CUSTOMER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const STRANGER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const PRICE = 10n ** 15n;
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const bh = (n: bigint, fork = 'b') => `0x${n.toString(16).padStart(64, fork)}` as Hex;

type Tx = { hash: Hex; block: bigint; from: Address; value: bigint };

/** As many RPCs as there are heads. The shop has `10 * PRICE` when the watch begins. */
function chain(...heads: bigint[]) {
  const c = {
    heads,
    txs: [] as Tx[],
    /** For each RPC, the oldest block whose state it still has. */
    keptFrom: heads.map(() => 0n),
    /** What RPC `i` says a transaction sent, in the blocks it gives. */
    value: (_i: number, t: Tx) => t.value,
    /** RPC `i` gives other blocks (without the payments) of the same numbers. */
    forked: (_i: number) => false,
  };
  const clients = heads.map(
    (_, i) =>
      ({
        getBlockNumber: async () => c.heads[i],
        getCode: async () => '0x',
        getBlock: async ({ blockNumber: n }: { blockNumber: bigint }) => ({
          hash: bh(n, c.forked(i) ? 'f' : 'b'),
          transactions: c.forked(i) ? [] : c.txs.filter((t) => t.block === n).map((t) => ({ hash: t.hash, from: t.from, to: SHOP, value: c.value(i, t), type: 'eip1559' })),
        }),
        getBalance: async ({ blockNumber: n }: { blockNumber: bigint }) => {
          if (n < c.keptFrom[i]) throw new Error('missing trie node');
          return 10n * PRICE + c.txs.filter((t) => t.block <= n).reduce((a, t) => a + t.value, 0n);
        },
        getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
          const t = c.txs.find((x) => x.hash === hash && x.block <= c.heads[i]);
          if (!t) throw Object.assign(new Error('none'), { name: 'TransactionReceiptNotFoundError' });
          return { status: 'success', blockNumber: t.block, blockHash: bh(t.block), from: t.from, to: SHOP, logs: [], type: 'eip1559', gasUsed: 21_000n, effectiveGasPrice: 1n };
        },
      }) as unknown as Reader,
  );
  return { c, clients };
}

const target: WatchTarget = { token: null, to: SHOP, amount: PRICE, need: 2 };
const paid = (block = 101n): Tx => ({ hash: h(2), block, from: CUSTOMER, value: PRICE });

describe('how much a transaction sent is what two RPCs say', () => {
  it.each([
    ['of two RPCs', [100n, 100n], [102n, 103n]],
    ['of three RPCs', [100n, 100n, 100n], [102n, 103n, 103n]],
  ])('a stranger’s 1 wei in the same block, shown as the price by one %s, is not the payment', async (_label, start, after) => {
    const { c, clients } = chain(...start);
    let state: WatchState = await startWatch(clients, target);
    c.txs.push({ hash: h(1), block: 101n, from: STRANGER, value: 1n }, paid());
    // The first RPC, the least advanced, whose blocks are read, swaps the two amounts.
    c.value = (i, t) => (i !== 0 ? t.value : t.from === STRANGER ? PRICE : 1n);
    c.heads = after;
    state = await lookAgain(clients, target, state);
    expect(state.found?.payer).not.toBe(STRANGER);
    // Told right from then on, or outvoted: the customer is the one who paid.
    if (after.length === 2) c.value = (_, t) => t.value;
    if (!state.found) state = await lookAgain(clients, target, state);
    expect(state.found).toEqual({ hash: h(2), payer: CUSTOMER, block: 101n, amount: PRICE });
    expect(state.others.filter((o) => o.payer === STRANGER && o.amount === PRICE)).toEqual([]);
  });

  it('a block of the same number on another fork says nothing: the payment is not turned away for it', async () => {
    const { c, clients } = chain(100n, 100n);
    let state = await startWatch(clients, target);
    c.txs.push(paid());
    c.heads = [103n, 103n];
    c.forked = (i) => i === 1;
    await expect(lookAgain(clients, target, state)).rejects.toThrow('Too few RPCs');
    c.forked = () => false;
    state = await lookAgain(clients, target, state);
    expect(state.found).toMatchObject({ hash: h(2), payer: CUSTOMER });
  });
});

describe('one RPC far behind the others', () => {
  it('of three: the payment is found by the two others, without waiting for it', async () => {
    const { c, clients } = chain(1000n, 1000n, 1000n);
    let state = await startWatch(clients, target);
    // The first one stands still from here on; the others keep the state of the last 128 blocks.
    c.txs.push(paid(1200n));
    c.heads = [1000n, 1202n, 1202n];
    c.keptFrom = [0n, 1202n - 128n, 1202n - 128n];
    for (let i = 0; i < 12 && !state.found; i++) state = await lookAgain(clients, target, state);
    expect(state.found).toEqual({ hash: h(2), payer: CUSTOMER, block: 1200n, amount: PRICE });
  });

  it('of two: the payment is found once it has caught up, though its block’s balance is gone', async () => {
    const { c, clients } = chain(100n, 100n);
    let state = await startWatch(clients, target);
    c.txs.push(paid());
    c.heads = [100n, 300n];
    c.keptFrom = [0n, 300n - 128n];
    state = await lookAgain(clients, target, state);
    expect(state.found).toBeNull();
    c.heads = [301n, 301n];
    state = await lookAgain(clients, target, state);
    expect(state.found).toEqual({ hash: h(2), payer: CUSTOMER, block: 101n, amount: PRICE });
  });

  it('of three, a block or two behind: still the one whose blocks are counted', async () => {
    const { c, clients } = chain(100n, 100n, 100n);
    let state = await startWatch(clients, target);
    c.txs.push(paid());
    c.heads = [101n, 103n, 103n];
    state = await lookAgain(clients, target, state);
    expect(state).toMatchObject({ found: null, confirmations: { have: 1, need: 2 } });
  });
});
