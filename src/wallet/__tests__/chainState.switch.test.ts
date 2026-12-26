/**
 * The balances when the address in use changes (owner, 2026-12-23: Home comes back at once): an answer for the old
 * address that comes after the change, or its failure, is never shown as the new one's.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Address } from 'viem';

import { getSettingsStore } from '@/store/settings';
import { useBalances } from '@/wallet/chainState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
// Public development addresses; each case its own two, as the balances read are kept.
const CASES: ['answers' | 'fails', Address, Address][] = [
  ['answers', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'],
  ['fails', '0x90F79bf6EB2c4f870365E785982E1f101E93b906', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'],
];
/** What each address's coin read waits for: the test answers it. */
const mockAsked: { address: string; answer: (v: bigint) => void; fail: (e: Error) => void }[] = [];
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom, encodeAbiParameters, numberToHex } = jest.requireActual('viem');
  const request = ({ method, params }: { method: string; params: string[] }) => {
    if (method === 'eth_getBalance') {
      return new Promise<string>((resolve, reject) => {
        mockAsked.push({ address: params[0].toLowerCase(), answer: (v) => resolve(numberToHex(v)), fail: reject });
      });
    }
    return Promise.resolve(encodeAbiParameters([{ type: 'uint256' }], [0n]));
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});

const ETH = 'ethereum:ETH';
const asked = (a: Address) => mockAsked.filter((x) => x.address === a.toLowerCase());

beforeEach(() => {
  mockAsked.length = 0;
  getSettingsStore().set('network', 'ethereum');
});

it.each(CASES)('the read of the old address that %s late says nothing of the new one', async (how, A, B) => {
  const hook = await renderHook(({ address }: { address: Address }) => useBalances(address), { initialProps: { address: A } });
  await waitFor(() => expect(asked(A)).toHaveLength(1));
  // The late end comes before the new address's own read has begun.
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  try {
    const before = hook.result.current.of;
    await hook.rerender({ address: B });
    expect(hook.result.current.of).not.toBe(before);
    await act(async () => {
      if (how === 'answers') asked(A)[0].answer(5n);
      else asked(A)[0].fail(new Error('offline'));
      for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(() => r()));
    });
    expect(asked(B)).toHaveLength(0);
    expect(hook.result.current).toMatchObject({ balances: null, status: 'loading' });
    await act(async () => jest.runOnlyPendingTimers());
  } finally {
    jest.useRealTimers();
  }
  await waitFor(() => expect(asked(B)).toHaveLength(1));
  await act(async () => asked(B)[0].answer(2n));
  await waitFor(() => expect(hook.result.current.status).toBe('ok'));
  expect(hook.result.current.balances?.[ETH]).toBe(2n);
});
