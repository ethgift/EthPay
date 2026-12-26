/**
 * A2-L18, round 6: the register (お店のレジ) finds a payment in the coin by its receipt and by the shop's balance
 * rising in its block by the amount, with what the shop itself spent in that block added back: what it sent, and the
 * gas its receipt gives × the gas price the receipt gives. viem takes both as the node gives them (`BigInt(…)`, no
 * bound, no sign check), so they made the sum say anything. Gas or a gas price no chain can charge (below 0, above a
 * uint256) is now no answer, as when the shop's own receipt cannot be read: the look misses and is made again. Honest
 * numbers are added back as before.
 */
import { maxUint256, type Address, type Hex } from 'viem';

import { CoinNotCheckable, lookAgain, startWatch, TooFewAnswers, type Reader, type WatchTarget } from '../watch';

// Public development addresses (Hardhat/Foundry): nothing is sent anywhere.
const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const PAID = `0x${'1'.padStart(64, '0')}` as Hex;
const SHOPS_OWN = `0x${'2'.padStart(64, '0')}` as Hex;
const BLOCK_HASH = `0x${'b'.repeat(64)}` as Hex;
const GWEI = 10n ** 9n;

/** What one RPC's receipt of the shop's own call gives: its gas and gas price (`throws`: that receipt cannot be read). */
type Said = { gasUsed: bigint; price: bigint; throws?: boolean };
const HONEST: Said = { gasUsed: 21n, price: 1n };

/**
 * A watch for 1000 of the coin, begun at block 100 and looked at again once block 101 is there. In block 101 Alice
 * pays the shop 1000, and the shop makes a call of its own that sends nothing, whose receipt each RPC gives as `said`.
 * The shop's balance is `before` up to block 100 and `after` from block 101. What the look ends with: the payment found,
 * the ones refused, or how it failed.
 */
async function watch(before: bigint, after: bigint, said: Said[], values: { paid?: bigint; own?: bigint } = {}) {
  let head = 100n;
  const rpc = (s: Said) =>
    ({
      getBlockNumber: async () => head,
      getCode: async () => '0x',
      getBalance: async ({ blockNumber }: { blockNumber: bigint }) => (blockNumber <= 100n ? before : after),
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
        transactions:
          blockNumber === 101n ? [{ from: ALICE, to: SHOP, value: values.paid ?? 1000n, hash: PAID }, { from: SHOP, to: BOB, value: values.own ?? 0n, hash: SHOPS_OWN }] : [],
      }),
      getLogs: async () => [],
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        const receipt = { status: 'success', blockNumber: 101n, blockHash: BLOCK_HASH, logs: [], type: 'eip1559' };
        if (hash === PAID) return { ...receipt, from: ALICE, to: SHOP, gasUsed: 21_000n, effectiveGasPrice: GWEI };
        if (s.throws) throw new Error('timeout');
        return { ...receipt, from: SHOP, to: BOB, gasUsed: s.gasUsed, effectiveGasPrice: s.price };
      },
    }) as unknown as Reader;
  const clients = said.map(rpc);
  const target: WatchTarget = { token: null, to: SHOP, amount: 1000n, need: 1 };
  try {
    let state = await startWatch(clients, target);
    head = 101n;
    state = await lookAgain(clients, target, state, 0);
    return { found: state.found?.hash ?? null, refused: state.refused };
  } catch (e) {
    // usePaymentWatch counts every other error as a look that missed (offline after a few).
    return { threw: e instanceof CoinNotCheckable ? 'CoinNotCheckable' : e instanceof TooFewAnswers ? 'TooFewAnswers' : 'missed' };
  }
}

const IMPOSSIBLE: [string, Said][] = [
  ['gas of -5', { gasUsed: -5n, price: 1n }],
  ['gas of 2^256', { gasUsed: 2n ** 256n, price: 1n }],
  ['gas of 100,000 digits', { gasUsed: 10n ** 99_999n, price: 1n }],
  ['a gas price of -5', { gasUsed: 21n, price: -5n }],
  ["a gas price of '-' and 40,000 nines", { gasUsed: 21n, price: -(10n ** 40_000n - 1n) }],
  ['a gas price of 2^256', { gasUsed: 21n, price: 2n ** 256n }],
  ['a gas price of 100,000 digits', { gasUsed: 21n, price: 10n ** 99_999n }],
];

describe("A2-L18 round 6: gas or a gas price no chain can charge, in the shop's own receipt, is no answer to the register", () => {
  it("when the shop's own receipt cannot be read, the look misses", async () => {
    expect(await watch(5000n, 5979n, [{ ...HONEST, throws: true }])).toEqual({ threw: 'missed' });
    expect(await watch(5000n, 5979n, [HONEST, { ...HONEST, throws: true }])).toEqual({ threw: 'missed' });
  });

  it.each(IMPOSSIBLE)('%s: the look misses, as when that receipt cannot be read', async (_label, said) => {
    expect(await watch(5000n, 5979n, [said])).toEqual(await watch(5000n, 5979n, [{ ...HONEST, throws: true }]));
  });

  it.each(IMPOSSIBLE)('%s from one of two RPCs: the look misses, as when that RPC cannot give the receipt', async (_label, said) => {
    expect(await watch(5000n, 5979n, [HONEST, said])).toEqual(await watch(5000n, 5979n, [HONEST, { ...HONEST, throws: true }]));
  });
});

describe('A2-L18 round 6: honest gas and gas prices are added back as before', () => {
  it.each([
    ['a gas price of 0', 5000n, 6000n, { gasUsed: 21_000n, price: 0n }],
    ['21 gas at 1 wei', 5000n, 5979n, HONEST],
    ['21,000 gas at 1 gwei', 10n ** 18n, 10n ** 18n + 1000n - 21_000n * GWEI, { gasUsed: 21_000n, price: GWEI }],
    ['21,000 gas at a large price', 10n ** 76n, 10n ** 76n + 1000n - 21_000n * 10n ** 70n, { gasUsed: 21_000n, price: 10n ** 70n }],
    ['1 gas at the most a uint256 holds', maxUint256, 1000n, { gasUsed: 1n, price: maxUint256 }],
  ])('%s: the payment is found, by one RPC and by two', async (_label, before, after, said) => {
    expect(await watch(before, after, [said])).toEqual({ found: PAID, refused: [] });
    expect(await watch(before, after, [said, said])).toEqual({ found: PAID, refused: [] });
  });

  it('a balance that rose by less than the amount, once the fee is added back, still refuses it', async () => {
    expect(await watch(5000n, 5900n, [HONEST])).toEqual({ found: null, refused: [PAID] });
    expect(await watch(10n ** 18n, 10n ** 18n + 999n - 21_000n * GWEI, [{ gasUsed: 21_000n, price: GWEI }])).toEqual({ found: null, refused: [PAID] });
  });
});

/**
 * Decision 2: a transaction's value from a block is the node's number as it is too. One no chain can carry (below 0,
 * above a uint256) is no answer, as a block that cannot be read: the look misses. The register showed it before
 * (「ちがう金額の入金がありました」) with no bound on its length.
 */
describe("A2-L18 round 6: a transaction's value no chain can carry, in a block, is no answer to the register", () => {
  const VALUES: [string, bigint][] = [
    ['-5', -5n],
    ["'-' and 40,000 nines", -(10n ** 40_000n - 1n)],
    ['2^256', 2n ** 256n],
    ['100,000 digits', 10n ** 99_999n],
  ];

  it.each(VALUES)("a payment's value of %s: the look misses", async (_label, paid) => {
    expect(await watch(5000n, 5979n, [HONEST], { paid })).toEqual({ threw: 'missed' });
  });

  it.each(VALUES)("the shop's own value of %s: the look misses", async (_label, own) => {
    expect(await watch(5000n, 5979n, [HONEST], { own })).toEqual({ threw: 'missed' });
  });

  it('a value of the most a uint256 holds is read as before: another amount, refused', async () => {
    expect(await watch(5000n, 5979n, [HONEST], { paid: maxUint256 })).toEqual({ found: null, refused: [] });
  });
});
