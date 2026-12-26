/**
 * Integration test against the local chain (docs/PLAN.md M2-1/M2-2).
 * Run with `npm run test:anvil` (starts anvil and the mock tokens first).
 * Uses anvil's public test accounts only.
 */
import { createChainClient } from '@/core/chain/client';
import { quoteFee } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';

import { signAndSend } from '@/test/chainSend';

import { fetchBalances } from '../balances';
import { tokensFor } from '../registry';
import { buildTransfer, waitForOutcome } from '../transfer';

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const TO = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

const client = createChainClient(NETWORKS.local);
const jpyc = tokensFor('local').find((t) => t.symbol === 'JPYC')!;
const eth = tokensFor('local').find((t) => t.address === null)!;

jest.setTimeout(60_000);

describe('sending on anvil', () => {
  it('reads balances, quotes the fee and sends ETH and a token', async () => {
    const before = await fetchBalances(client, TO, [jpyc, eth]);

    const ethTx = buildTransfer(eth, ME, TO, 10n ** 16n);
    const ethFee = await quoteFee(client, ethTx);
    expect(ethFee.gas).toBe(21000n);
    expect(ethFee.maxFee).toBeGreaterThan(0n);
    const h1 = await signAndSend(client, KEY, ethTx, ethFee);
    expect(await waitForOutcome(client, h1, 10_000)).toBe('confirmed');

    const tokTx = buildTransfer(jpyc, ME, TO, 1200n * 10n ** 18n);
    const tokFee = await quoteFee(client, tokTx);
    expect(tokFee.gas).toBeGreaterThan(21000n);
    const h2 = await signAndSend(client, KEY, tokTx, tokFee);
    expect(await waitForOutcome(client, h2, 10_000)).toBe('confirmed');

    const after = await fetchBalances(client, TO, [jpyc, eth]);
    expect(after[eth.id] - before[eth.id]).toBe(10n ** 16n);
    expect(after[jpyc.id] - before[jpyc.id]).toBe(1200n * 10n ** 18n);
  });

  it('refuses a key that does not match the sender', async () => {
    const tx = buildTransfer(eth, TO, ME, 1n);
    const fee = await quoteFee(client, tx);
    await expect(signAndSend(client, KEY, tx, fee)).rejects.toThrow('Key does not match');
  });
});
