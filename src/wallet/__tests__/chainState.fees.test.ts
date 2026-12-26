/**
 * A2-L18, round 6: Home's gas price (useGasPrice, for the low-fee mark) and the send screen's max fee per gas
 * (useMaxFeePerGas, the fee kept back for the max and the slider) are read from the RPC through viem, which takes
 * whatever the node answers (`BigInt(…)`, no bound, no sign check). viem's estimateFeesPerGas adds the tip to 1.2 × the
 * block's base fee, so a base fee of '-' and 40,000 nines gave a max fee below 0, and a slightly negative one a max fee
 * under the tip. A fee no chain can charge is now what a read that throws is: null, as before it is known. The client
 * is viem's own, over a stand-in transport: the answers are the node's raw text.
 */
import { act, renderHook } from '@testing-library/react-native';
import { maxUint256, numberToHex } from 'viem';

import { getSettingsStore } from '@/store/settings';
import { getClient, useGasPrice, useMaxFeePerGas } from '@/wallet/chainState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
/**
 * What the node answers, as raw text ('throws': that read fails): eth_gasPrice, the latest block's base fee and
 * eth_maxPriorityFeePerGas. `asked`: the reads it was asked for.
 */
const mockNode = { gasPrice: '0x0', base: '0x0', tip: '0x0', asked: 0 };
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom } = jest.requireActual('viem');
  const said = (v: string) => {
    if (v === 'throws') throw new Error('timeout');
    return v;
  };
  const request = async ({ method }: { method: string }) => {
    mockNode.asked += 1;
    if (method === 'eth_gasPrice') return said(mockNode.gasPrice);
    if (method === 'eth_maxPriorityFeePerGas') return said(mockNode.tip);
    if (method === 'eth_getBlockByNumber') {
      const zero = `0x${'00'.repeat(32)}`;
      return {
        number: '0x64', hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: said(mockNode.base), gasLimit: '0x1c9c380', gasUsed: '0x0',
        timestamp: '0x6000', transactions: [], difficulty: '0x0', extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: zero,
        nonce: '0x0000000000000000', receiptsRoot: zero, sha3Uncles: zero, size: '0x0', stateRoot: zero, totalDifficulty: '0x0', transactionsRoot: zero, uncles: [],
      };
    }
    throw new Error(`Not asked here: ${method}`);
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});

const GWEI = 10n ** 9n;
const hex = (v: bigint) => numberToHex(v);
/** 100,000 hex digits. */
const LONG = `0x${'f'.repeat(100_000)}`;

/** What a hook settles on once the node was asked and answered. */
async function settle<T>(hook: () => T): Promise<T> {
  mockNode.asked = 0;
  const h = await renderHook(hook);
  for (let i = 0; i < 20 && mockNode.asked === 0; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
  const value = h.result.current;
  await h.unmount();
  return value;
}

beforeEach(() => {
  getSettingsStore().set('network', 'ethereum');
});

describe('A2-L18 round 6: Home\'s gas price', () => {
  it.each([
    ['-5', '-5'],
    ['2^256', hex(2n ** 256n)],
    ['100,000 hex digits', LONG],
    ['100,000 decimal digits', '9'.repeat(100_000)],
  ])('%s: no price, as when the read throws', async (_label, raw) => {
    mockNode.gasPrice = 'throws';
    expect(await settle(useGasPrice)).toBeNull();
    mockNode.gasPrice = raw;
    expect(await settle(useGasPrice)).toBeNull();
  });

  it.each([
    ['0', '0x0'],
    ['1 gwei', hex(GWEI)],
    ['maxUint256', hex(maxUint256)],
  ])('%s is the price, as viem reads it', async (_label, raw) => {
    mockNode.gasPrice = raw;
    const before = await getClient('ethereum').getGasPrice();
    expect(await settle(useGasPrice)).toBe(before);
  });
});

describe('A2-L18 round 6: the max fee per gas the send screen keeps back', () => {
  it.each([
    ["a base fee of '-' and 40,000 nines", `-${'9'.repeat(40_000)}`, hex(GWEI)],
    ['a base fee of -5 under a tip of 1 gwei (a max fee under the tip)', '-5', hex(GWEI)],
    ['a tip of -5', hex(GWEI), '-5'],
    ['a base fee of 100,000 hex digits', LONG, hex(GWEI)],
    ['a tip of 100,000 decimal digits', hex(GWEI), '9'.repeat(100_000)],
    ['a max fee of 2^256', '0x0', hex(2n ** 256n)],
  ])('%s: no fee, as when the read throws', async (_label, base, tip) => {
    Object.assign(mockNode, { base: 'throws', tip: hex(GWEI) });
    expect(await settle(useMaxFeePerGas)).toBeNull();
    Object.assign(mockNode, { base, tip });
    expect(await settle(useMaxFeePerGas)).toBeNull();
  });

  it.each([
    ['0', '0x0', '0x0', 0n],
    ['1 gwei and a tip of 1 gwei', hex(GWEI), hex(GWEI), 2_200_000_000n],
    ['a large one', hex(10n ** 70n), hex(GWEI), 12n * 10n ** 69n + GWEI],
    ['the most a uint256 holds (all of it tip)', '0x0', hex(maxUint256), maxUint256],
  ])('%s is the max fee per gas, as viem works it out', async (_label, base, tip, fee) => {
    Object.assign(mockNode, { base, tip });
    const before = (await getClient('ethereum').estimateFeesPerGas()).maxFeePerGas;
    expect(before).toBe(fee);
    expect(await settle(useMaxFeePerGas)).toBe(before);
  });
});
