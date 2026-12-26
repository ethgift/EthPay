/**
 * A2-L18, round 5: viem's getBalance takes whatever the node answers (`BigInt(balance)`, no bound): a negative
 * number, one above any uint256, a hex tens of thousands of digits long. Each went on as a balance, to the card, the
 * slider and the sums ('-5' showed as -5 on the card). No chain can hold such a balance, so it is now a failed read,
 * exactly as when the read throws. The client is viem's own, over a stand-in transport: the answers are the node's
 * raw text, as an RPC sends it.
 */
import { custom, encodeAbiParameters, maxUint256, numberToHex, type Address } from 'viem';

import { createChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { findToken } from '@/core/tokens/registry';

import { fetchBalances, readCoinBalance } from '../balances';

// A public development address (Hardhat/Foundry): nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const ETH = findToken('ethereum:ETH')!;
const JPYC = findToken('ethereum:JPYC')!;
const HELD = 10n ** 22n;

/** A client whose node answers eth_getBalance with `coin` as it stands ('throws': the read fails); every token holds HELD. */
function nodeSaying(coin: string) {
  const request = async ({ method }: { method: string }) => {
    if (method === 'eth_getBalance') {
      if (coin === 'throws') throw new Error('timeout');
      return coin;
    }
    if (method === 'eth_call') return encodeAbiParameters([{ type: 'uint256' }], [HELD]);
    throw new Error(`Not asked here: ${method}`);
  };
  return createChainClient(NETWORKS.ethereum, [], custom({ request }, { retryCount: 0 }));
}

/** Answers no chain can give: below 0, above a uint256, and far above it. */
const IMPOSSIBLE: [string, string][] = [
  ['-5', '-5'],
  ['2^256', numberToHex(2n ** 256n)],
  ['a 66,000-digit hex', `0x${'f'.repeat(66_000)}`],
];
/** The honest edges: nothing, one wei, the most a uint256 holds. */
const HONEST: [string, string, bigint][] = [
  ['0', '0x0', 0n],
  ['1 wei', '0x1', 1n],
  ['maxUint256', numberToHex(maxUint256), maxUint256],
];

describe('A2-L18 round 5: a coin balance no chain can hold is a failed read', () => {
  it.each(IMPOSSIBLE)('%s: the read fails, as one that throws does', async (_label, raw) => {
    await expect(readCoinBalance(nodeSaying('throws'), { address: ME })).rejects.toThrow();
    await expect(readCoinBalance(nodeSaying(raw), { address: ME })).rejects.toThrow('No chain can hold this balance.');
  });

  it.each(IMPOSSIBLE)('%s: the coin is left out and the other balances kept, as when its read throws', async (_label, raw) => {
    const failed = await fetchBalances(nodeSaying('throws'), ME, [JPYC, ETH]);
    expect(failed).toEqual({ [JPYC.id]: HELD });
    expect(await fetchBalances(nodeSaying(raw), ME, [JPYC, ETH])).toEqual(failed);
  });

  it.each(IMPOSSIBLE)('%s: with only the coin to read, nothing could be read: it throws, as when the read throws', async (_label, raw) => {
    await expect(fetchBalances(nodeSaying('throws'), ME, [ETH])).rejects.toThrow();
    await expect(fetchBalances(nodeSaying(raw), ME, [ETH])).rejects.toThrow('No chain can hold this balance.');
  });

  it.each(HONEST)('%s is read as a balance, as before', async (_label, raw, value) => {
    expect(await fetchBalances(nodeSaying(raw), ME, [JPYC, ETH])).toEqual({ [JPYC.id]: HELD, [ETH.id]: value });
    expect(await fetchBalances(nodeSaying(raw), ME, [ETH])).toEqual({ [ETH.id]: value });
  });

  it.each(HONEST)('%s: readCoinBalance gives it as the node said it', async (_label, raw, value) => {
    expect(await readCoinBalance(nodeSaying(raw), { address: ME })).toBe(value);
  });
});
