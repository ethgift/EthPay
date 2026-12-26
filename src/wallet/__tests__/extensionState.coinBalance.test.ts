/**
 * A2-L18, round 5: the extension amount step reads the coin on its own (useBalanceOf) and shows it, keeps the fee
 * back from it and sets the slider by it. A coin balance no chain can hold is now what a failed read is there: no
 * balance yet (the step keeps saying もっている額を確かめています) and the read asked again in a little while. The
 * client is viem's own, over a stand-in transport: the answers are the node's raw text.
 */
import { act, renderHook } from '@testing-library/react-native';
import { maxUint256, numberToHex, type Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';

import { useBalanceOf } from '../extensionState';

/** What the node answers to eth_getBalance ('throws': the read fails), and how many times it was asked. */
const mockNode = { coin: '0x0', asked: 0 };
jest.mock('../chainState', () => {
  const { custom } = jest.requireActual('viem');
  const { createChainClient } = jest.requireActual('@/core/chain/client');
  const { NETWORKS: networks } = jest.requireActual('@/core/chain/networks');
  const request = async ({ method }: { method: string }) => {
    if (method !== 'eth_getBalance') throw new Error(`Not asked here: ${method}`);
    mockNode.asked += 1;
    if (mockNode.coin === 'throws') throw new Error('timeout');
    return mockNode.coin;
  };
  const client = createChainClient(networks.ethereum, [], custom({ request }, { retryCount: 0 }));
  return { getClient: () => client };
});
jest.mock('../protectedStores', () => ({ getContactsStore: () => ({ get: () => [] }), getExtensionsStore: () => ({}) }));
jest.mock('../tokenState', () => ({ allTokens: () => [] }));
jest.mock('../WalletProvider', () => ({ getAccountsStore: () => ({ get: () => ({ accounts: [] }) }) }));

// A public development address (Hardhat/Foundry): nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;

const IMPOSSIBLE: [string, string][] = [
  ['-5', '-5'],
  ['2^256', numberToHex(2n ** 256n)],
  ['a 66,000-digit hex', `0x${'f'.repeat(66_000)}`],
];
const HONEST: [string, string, bigint][] = [
  ['0', '0x0', 0n],
  ['1 wei', '0x1', 1n],
  ['maxUint256', numberToHex(maxUint256), maxUint256],
];

/** The step's coin balance and the times the node was asked: once read, then 3 s later. */
async function watch() {
  mockNode.asked = 0;
  const hook = await renderHook(() => useBalanceOf(NETWORKS.ethereum, ME, null));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  const first = { balance: hook.result.current, asked: mockNode.asked };
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });
  const later = { balance: hook.result.current, asked: mockNode.asked };
  await hook.unmount();
  return [first, later];
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('A2-L18 round 5: the extension amount step takes a coin balance no chain can hold as a failed read', () => {
  it.each(IMPOSSIBLE)('%s: no balance, asked again in a little while, as when the read throws', async (_label, raw) => {
    mockNode.coin = 'throws';
    const failed = await watch();
    expect(failed).toEqual([
      { balance: null, asked: 1 },
      { balance: null, asked: 2 },
    ]);
    mockNode.coin = raw;
    expect(await watch()).toEqual(failed);
  });

  it.each(HONEST)('%s is the balance, read once, as before', async (_label, raw, value) => {
    mockNode.coin = raw;
    expect(await watch()).toEqual([
      { balance: value, asked: 1 },
      { balance: value, asked: 1 },
    ]);
  });
});
