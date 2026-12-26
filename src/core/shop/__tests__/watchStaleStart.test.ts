/**
 * The proof of concept F15-02 (docs/security/poc/2026-12-11/tests/F15-02-code), turned round (audit A2-L60): the
 * simple register's watch begins after the newest block any RPC has, so neither an RPC that answers the first
 * eth_blockNumber low, in any place, nor an honest one that lags at the start brings back an earlier customer's
 * payment of the same amount. A payment made after the start is still found. startWatch/lookAgain are the real code;
 * only the chain below is made up.
 */
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type Address, type Hex } from 'viem';

import { confirmationsFor } from '../confirmations';
import { lookAgain, startWatch, type Reader, type WatchState, type WatchTarget } from '../watch';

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

/** A real payment to the shop: a token Transfer, or the coin itself (token null). */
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

async function lookUntilFound(clients: Reader[], target: WatchTarget, state: WatchState, looks: number): Promise<WatchState> {
  for (let i = 0; i < looks && !state.found; i++) state = await lookAgain(clients, target, state);
  return state;
}

describe('an earlier payment of the same amount does not pay a new order (audit A2-L60, F15-02)', () => {
  it.each([0, 1, 2])('A. one RPC (place %i of three) that answers the first eth_blockNumber low does not bring back a past customer’s payment', async (place) => {
    let head = 10_000n;
    // A past customer paid exactly the same price, long before this order (block 5000).
    const paid: Paid[] = [{ hash: h(1), block: 5_000n, from: ALICE, value: 450n, token: JPYC }];
    const truth = chain(paid, () => head);
    let lie: bigint | null = 4_000n; // the first eth_blockNumber only; true afterwards
    const liar = { ...truth, getBlockNumber: async () => lie ?? head } as unknown as Reader;
    const clients = [truth, truth, truth];
    clients[place] = liar;
    const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: confirmationsFor('polygon') };

    let state = await startWatch(clients, target);
    expect(state.start).toBe(10_000n);
    lie = null;
    state = await lookUntilFound(clients, target, state, 20);
    expect(state.found).toBeNull();

    // This order's own payment, after the start, is found as before.
    paid.push({ hash: h(3), block: 10_001n, from: BOB, value: 450n, token: JPYC });
    head = 10_016n;
    state = await lookUntilFound(clients, target, state, 3);
    expect(state.found).toMatchObject({ hash: h(3), payer: BOB, block: 10_001n, amount: 450n });
  });

  it('B. the coin: an honest node 11 blocks behind at the start does not bring back the previous ETH payment', async () => {
    let head = 2_010n;
    const price = 10n ** 16n; // 0.01 ETH
    const paid: Paid[] = [{ hash: h(2), block: 2_001n, from: ALICE, value: price, token: null }];
    const truth = chain(paid, () => head);
    let lag = 11n;
    const behind = { ...truth, getBlockNumber: async () => head - lag } as unknown as Reader;
    const clients = [truth, behind, truth];
    const target: WatchTarget = { token: null, to: SHOP, amount: price, need: confirmationsFor('ethereum') };

    let state = await startWatch(clients, target); // order 2, rung up 9 blocks after Alice's payment was found
    expect(state.start).toBe(2_010n);
    lag = 0n;
    head = 2_011n;
    state = await lookUntilFound(clients, target, state, 5);
    expect(state.found).toBeNull();

    // This order's own payment, after the start, is found as before.
    paid.push({ hash: h(4), block: 2_012n, from: BOB, value: price, token: null });
    head = 2_013n;
    state = await lookUntilFound(clients, target, state, 3);
    expect(state.found).toMatchObject({ hash: h(4), payer: BOB, block: 2_012n, amount: price });
  });
});
