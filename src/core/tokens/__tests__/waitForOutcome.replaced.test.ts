/**
 * Device check 2026-12-13: a send cancelled from 進行中 showed on the home list as 「10 JPYC 送りました ✓」, though its
 * money never left. viem's wait for a receipt follows a replacement and ends with the cancel's receipt (a transfer of
 * nothing to oneself, status success), which was taken as this send gone through. Only one signed again for the same
 * call with a higher fee ('repriced') speaks for it now.
 */
import type { Hex } from 'viem';

import { waitForOutcome } from '../transfer';
import type { ChainClient } from '@/core/chain/client';

const SENT = `0x${'aa'.repeat(32)}` as Hex;
const OTHER = `0x${'bb'.repeat(32)}` as Hex;

/** A client whose wait ends with `hash`'s receipt, after telling of a replacement for `reason` when given. */
function client(hash: Hex, status: 'success' | 'reverted', reason?: 'cancelled' | 'replaced' | 'repriced'): ChainClient {
  return {
    waitForTransactionReceipt: jest.fn(async (o: { onReplaced?: (x: { reason: string }) => void }) => {
      if (reason) o.onReplaced?.({ reason });
      return { transactionHash: hash, status };
    }),
  } as unknown as ChainClient;
}

describe('waitForOutcome and a replacement', () => {
  it('a cancel that got in is not this send gone through', async () => {
    expect(await waitForOutcome(client(OTHER, 'success', 'cancelled'), SENT)).toBe('pending');
  });

  it('nor is another call for the same number', async () => {
    expect(await waitForOutcome(client(OTHER, 'success', 'replaced'), SENT)).toBe('pending');
    expect(await waitForOutcome(client(OTHER, 'reverted', 'replaced'), SENT)).toBe('pending');
  });

  it('the same call sent again with a higher fee speaks for it', async () => {
    expect(await waitForOutcome(client(OTHER, 'success', 'repriced'), SENT)).toBe('confirmed');
    expect(await waitForOutcome(client(OTHER, 'reverted', 'repriced'), SENT)).toBe('failed');
  });

  it('its own receipt, as before', async () => {
    expect(await waitForOutcome(client(SENT, 'success'), SENT)).toBe('confirmed');
    expect(await waitForOutcome(client(SENT, 'reverted'), SENT)).toBe('failed');
  });
});
