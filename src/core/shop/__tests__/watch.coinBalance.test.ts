/**
 * A2-L18, round 5: the register reads the shop's balance of the coin at a block, from each RPC, and adds and compares
 * what they say. viem takes whatever the node answers, and on a network with one RPC its word is used as it stands.
 * A balance no chain can hold is now no answer, exactly as when the read throws. The honest edges are used as
 * before: the coin that comes in from inside a contract's call is still found by the balance.
 */
import { maxUint256, type Address } from 'viem';

import { lookAgain, startWatch, TooFewAnswers, type Reader, type WatchTarget } from '../watch';

// A public development address (Hardhat/Foundry): nothing is sent anywhere.
const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;

class NotFound extends Error {
  name = 'TransactionReceiptNotFoundError';
}

/**
 * A watch for the coin through the network's one RPC, whose blocks hold no transactions and which says the shop's
 * balance at a block with `balance` (which may throw): begun at block 100, looked at again once block 101 is there.
 * What it ends with: the state, or the error that stopped it.
 */
async function watch(balance: (blockNumber: bigint) => bigint, target: WatchTarget) {
  let head = 100n;
  const rpc = {
    getBlockNumber: async () => head,
    getCode: async () => '0x',
    getBalance: async ({ blockNumber }: { blockNumber: bigint }) => balance(blockNumber),
    getBlock: async () => ({ transactions: [] }),
    getLogs: async () => [],
    getTransactionReceipt: async () => {
      throw new NotFound('none');
    },
  } as unknown as Reader;
  try {
    let state = await startWatch([rpc], target);
    head = 101n;
    state = await lookAgain([rpc], target, state, 0);
    return { state };
  } catch (e) {
    return { threw: e instanceof TooFewAnswers ? 'TooFewAnswers' : String(e) };
  }
}

describe('A2-L18 round 5: a coin balance no chain can hold is no answer to the register', () => {
  const target: WatchTarget = { token: null, to: SHOP, amount: 450n, need: 1 };

  it.each([
    ['-5', -5n],
    ['2^256', 2n ** 256n],
    ['a 66,000-digit hex', BigInt(`0x${'f'.repeat(66_000)}`)],
  ])('%s: the watch goes as when the balance read throws', async (_label, said) => {
    const failed = await watch(() => {
      throw new Error('timeout');
    }, target);
    expect(await watch(() => said, target)).toEqual(failed);
  });

  it.each([
    ['from 0 to 1 wei', 0n, 1n, 1n],
    ['up to maxUint256', maxUint256 - 450n, maxUint256, 450n],
  ])('%s: the coin from inside a contract call is found by the balance, as before', async (_label, before, after, amount) => {
    const got = await watch((n) => (n <= 100n ? before : after), { ...target, amount });
    expect(got.state?.found).toEqual({ hash: null, payer: null, block: 101n, amount });
  });
});
