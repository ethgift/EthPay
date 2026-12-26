/**
 * Question 5 of the 2026-12-14 emulator check: after paying a register, the customer's Home showed the old balance
 * for a few seconds. The balances are read again at once when a send or payment of the address comes to its end in
 * the send history (its own transaction, or a 「手数料はお店」 payment the register sent for it); not for another
 * address's, nor while it is only on its way.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { addSend, setStatus } from '@/core/history/history';
import { getSettingsStore } from '@/store/settings';
import { getHistoryStore, READ_AGAIN_AFTER_SEND_MS, useBalances } from '@/wallet/chainState';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
/** The coin balance the node answers, and how many times it was asked. */
const mockNode = { coin: 10n ** 18n, reads: 0 };
jest.mock('@/core/chain/client', () => {
  const actual = jest.requireActual('@/core/chain/client');
  const { custom, encodeAbiParameters, numberToHex } = jest.requireActual('viem');
  const request = async ({ method }: { method: string }) => {
    if (method === 'eth_getBalance') {
      mockNode.reads += 1;
      return numberToHex(mockNode.coin);
    }
    if (method === 'eth_call') return encodeAbiParameters([{ type: 'uint256' }], [0n]);
    throw new Error(`Not asked here: ${method}`);
  };
  return { ...actual, createChainClient: (network: unknown, extra: string[]) => actual.createChainClient(network, extra, custom({ request }, { retryCount: 0 })) };
});

const OWNER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const send = (from: Address, n: number) => ({ hash: hash(n), network: 'ethereum' as const, tokenId: 'ethereum:ETH', from, to: SHOP, amount: '1', at: Date.now(), status: 'pending' as const });

async function opened() {
  getSettingsStore().set('network', 'ethereum');
  const hook = await renderHook(() => useBalances(OWNER));
  await waitFor(() => expect(hook.result.current.status === 'ok' && !hook.result.current.refreshing).toBe(true));
  return hook;
}

beforeEach(() => {
  mockNode.reads = 0;
  mockNode.coin = 10n ** 18n;
  getHistoryStore().update(() => []);
});

describe('the balances after a send', () => {
  it('are read again as soon as a send of this address is in its block, and show what it left', async () => {
    const hook = await opened();
    await act(async () => getHistoryStore().update((l) => addSend(l, send(OWNER, 1))));
    expect(mockNode.reads).toBe(1);
    mockNode.coin = 4n * 10n ** 17n;
    await act(async () => getHistoryStore().update((l) => setStatus(l, hash(1), 'confirmed')));
    await waitFor(() => expect(hook.result.current.balances?.['ethereum:ETH']).toBe(4n * 10n ** 17n));
    expect(mockNode.reads).toBe(2);
  });

  it('are read again for a payment the register sent for it (written as done at once)', async () => {
    await opened();
    await act(async () => getHistoryStore().update((l) => addSend(l, { ...send(OWNER, 2), status: 'confirmed' })));
    await waitFor(() => expect(mockNode.reads).toBe(2));
  });

  it('are read again a little later: an RPC a few blocks behind answered the balance from before it (review 2026-12-15)', async () => {
    const hook = await opened();
    jest.useFakeTimers();
    try {
      await act(async () => getHistoryStore().update((l) => addSend(l, send(OWNER, 4))));
      // The first read after it ended comes from a server that has not got to its block yet: the old balance.
      await act(async () => getHistoryStore().update((l) => setStatus(l, hash(4), 'confirmed')));
      expect(mockNode.reads).toBe(2);
      expect(hook.result.current.balances?.['ethereum:ETH']).toBe(10n ** 18n);
      mockNode.coin = 3n * 10n ** 17n;
      await act(async () => {
        jest.advanceTimersByTime(READ_AGAIN_AFTER_SEND_MS[0]);
      });
      await act(async () => {});
      expect(mockNode.reads).toBe(3);
      expect(hook.result.current.balances?.['ethereum:ETH']).toBe(3n * 10n ** 17n);
      await act(async () => {
        jest.advanceTimersByTime(READ_AGAIN_AFTER_SEND_MS[1]);
      });
      await act(async () => {});
      expect(mockNode.reads).toBe(4);
    } finally {
      jest.useRealTimers();
    }
  });

  it('are not read again for another address’s send', async () => {
    await opened();
    await act(async () => getHistoryStore().update((l) => addSend(l, { ...send(OTHER, 3), status: 'confirmed' })));
    expect(mockNode.reads).toBe(1);
  });
});
