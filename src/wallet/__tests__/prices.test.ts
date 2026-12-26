import type { Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import { customNetwork, NETWORKS } from '@/core/chain/networks';
import { FEEDS, type RoundData } from '@/core/chain/priceFeeds';

import { convertible, fiatOf, readPricesWith } from '../prices';

jest.mock('../chainState', () => ({ getClient: () => ({}) }));

const NOW = 1_796_979_323;
const round = (answer: bigint, updatedAt: number): RoundData => [1n, answer, BigInt(updatedAt), BigInt(updatedAt), 1n];

/** A mainnet client that answers latestRoundData per address, and a latest block at `blockTime`. */
function fakeClient(rounds: Partial<Record<Address, RoundData>>, blockTime: number) {
  const readContract = jest.fn(async ({ address, functionName }: { address: Address; functionName: string }) => {
    const r = rounds[address];
    if (functionName !== 'latestRoundData' || !r) throw new Error('execution reverted');
    return r;
  });
  return { client: { getBlock: async () => ({ timestamp: BigInt(blockTime) }), readContract } as unknown as ChainClient, readContract };
}

const fresh = {
  [FEEDS.ethUsd.address]: round(2000n * 10n ** 8n, NOW - 600),
  [FEEDS.eurUsd.address]: round(108_000_000n, NOW - 3600),
  [FEEDS.jpyUsd.address]: round(650_000n, NOW - 3600),
};

describe('readPricesWith', () => {
  it("reads each feed's latestRoundData at its address, and keeps the fresh answers", async () => {
    const { client, readContract } = fakeClient(fresh, NOW);
    const p = await readPricesWith(client, NOW);
    expect(p).toEqual({ ethUsd: 2000n * 10n ** 8n, eurUsd: 108_000_000n, jpyUsd: 650_000n });
    expect(readContract.mock.calls.map((c) => [c[0].address, c[0].functionName]).sort()).toEqual(
      [FEEDS.ethUsd.address, FEEDS.eurUsd.address, FEEDS.jpyUsd.address].map((a) => [a, 'latestRoundData']).sort(),
    );
    expect(fiatOf(1_100_000_000_000_000n, 'jpy', p)).toBe('約 338 円');
  });

  it('a feed that fails or is old is left out; the others stand', async () => {
    const { client } = fakeClient({ ...fresh, [FEEDS.jpyUsd.address]: undefined, [FEEDS.eurUsd.address]: round(108_000_000n, NOW - 5 * 86400) }, NOW);
    const p = await readPricesWith(client, NOW);
    expect(p).toEqual({ ethUsd: 2000n * 10n ** 8n, eurUsd: null, jpyUsd: null });
    expect(fiatOf(10n ** 15n, 'jpy', p)).toBeNull();
    expect(fiatOf(10n ** 15n, 'usd', p)).toBe('約 2.00 ドル');
  });

  it('an RPC a day behind does not make a day-old price look fresh (the phone’s clock is later)', async () => {
    const behind = NOW - 86400;
    const { client } = fakeClient({ ...fresh, [FEEDS.ethUsd.address]: round(2000n * 10n ** 8n, behind - 600) }, behind);
    expect((await readPricesWith(client, NOW)).ethUsd).toBeNull();
  });

  it('a phone clock that is behind does not either (the block is later)', async () => {
    const { client } = fakeClient({ ...fresh, [FEEDS.ethUsd.address]: round(2000n * 10n ** 8n, NOW - 5 * 3600) }, NOW);
    expect((await readPricesWith(client, NOW - 5 * 3600)).ethUsd).toBeNull();
  });

  it('no block at all: the phone’s clock alone', async () => {
    const { client } = fakeClient(fresh, NOW);
    (client as unknown as { getBlock: () => Promise<never> }).getBlock = async () => {
      throw new Error('fetch failed');
    };
    expect((await readPricesWith(client, NOW)).ethUsd).toBe(2000n * 10n ** 8n);
  });
});

describe('convertible: only where the fee is paid in ETH that is worth something', () => {
  it('Ethereum and Base; not Polygon, Sepolia or the local chain', () => {
    expect(convertible(NETWORKS.ethereum)).toBe(true);
    expect(convertible(NETWORKS.base)).toBe(true);
    expect(convertible(NETWORKS.polygon)).toBe(false);
    expect(convertible(NETWORKS.sepolia)).toBe(false);
    expect(convertible(NETWORKS.local)).toBe(false);
  });

  it('an added network only on a well-known ETH chain and with its coin named ETH', () => {
    const add = (chainId: number, symbol: string) => customNetwork({ chainId, name: 'x', rpc: 'https://rpc.example', symbol });
    expect(convertible(add(10, 'ETH'))).toBe(true);
    expect(convertible(add(42161, 'ETH'))).toBe(true);
    expect(convertible(add(10, 'OP'))).toBe(false);
    expect(convertible(add(56, 'ETH'))).toBe(false);
    expect(convertible(add(11155420, 'ETH'))).toBe(false);
  });
});
