import { keccak256, toHex, type Address } from 'viem';

import { AUTHORIZATION_GAS, type TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { CALIBUR_DESIGNATION } from '@/core/sponsored/calibur';
import { cleanupData, cleanupGasFloor } from '@/core/sponsored/cleanup';

import { CLEANUP_GAS_MAX, guardedQuote } from '../feeQuote';

/**
 * D153: 「残った鍵を消す」 is quoted with the HIGHER of two endpoints' estimates and half again on top (too little gas
 * would turn the removals back while the delegation stays on), estimated as on Calibur v1.0.0, and never sent with gas
 * no removal needs.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const node = (gas: bigint) => ({
  getFeeHistory: jest.fn(async () => ({ baseFeePerGas: Array(11).fill(10n ** 9n), reward: Array(10).fill([10n ** 8n]), gasUsedRatio: [], oldestBlock: 1n })),
  estimateMaxPriorityFeePerGas: jest.fn(async () => 10n ** 8n),
  getBlock: jest.fn(async () => ({ baseFeePerGas: 10n ** 9n })),
  estimateGas: jest.fn(async (_: unknown) => gas),
});
const mockNodes = { primary: node(100_000n), second: node(140_000n) };
jest.mock('../chainState', () => ({ getClient: () => mockNodes.primary }));
jest.mock('../opinions', () => ({ opinions: () => [mockNodes.primary, mockNodes.second] }));

const data = cleanupData(ME, { keys: [keccak256(toHex('k'))], spenders: [], resetEntryPoint: false });
const cleanup = (over: Partial<TxRequest> = {}): TxRequest => ({ from: ME, to: ME, value: 0n, data, cleanLeftovers: true, ...over });

describe('D153 「残った鍵を消す」 gas', () => {
  beforeEach(() => {
    mockNodes.primary = node(100_000n);
    mockNodes.second = node(140_000n);
  });

  it('the higher estimate (+ the authorization) and half again; estimated as on Calibur v1.0.0', async () => {
    const fee = await guardedQuote(NETWORKS.ethereum, cleanup());
    expect(fee.gas).toBe(((140_000n + AUTHORIZATION_GAS) * 150n) / 100n);
    expect(mockNodes.primary.estimateGas).toHaveBeenCalledWith(expect.objectContaining({ account: ME, to: ME, data, stateOverride: [{ address: ME, code: CALIBUR_DESIGNATION }] }));
    // A lower second answer does not lower it.
    mockNodes.primary = node(140_000n);
    mockNodes.second = node(30_000n);
    expect((await guardedQuote(NETWORKS.ethereum, cleanup())).gas).toBe(((140_000n + AUTHORIZATION_GAS) * 150n) / 100n);
  });

  it('reviewed: one endpoint alone is not taken; an estimate under what the removals need is raised to the floor', async () => {
    mockNodes.second = { ...node(0n), estimateGas: jest.fn(async (_: unknown): Promise<bigint> => { throw new Error('timeout'); }) };
    await expect(guardedQuote(NETWORKS.ethereum, cleanup())).rejects.toThrow('No second estimate.');
    // Both say about a call to an account with no code (an override dropped, or a lie).
    mockNodes.primary = node(22_000n);
    mockNodes.second = node(22_000n);
    const floor = cleanupGasFloor(ME, data);
    // After Glamsterdam the removal of one key takes 164,057, eight 899,443 (audit A4, C299; it was 131,000 and 446,000).
    expect(floor).toBe(21_000n + 52_006n + 40_000n + 115_000n);
    const eight = cleanupData(ME, { keys: Array.from({ length: 8 }, (_, i) => keccak256(toHex(`k${i}`))), spenders: [], resetEntryPoint: false });
    expect(cleanupGasFloor(ME, eight)).toBeGreaterThan(899_443n);
    expect((await guardedQuote(NETWORKS.ethereum, cleanup())).gas).toBe(floor);
  });

  it('an endpoint that says millions: not sent at all', async () => {
    mockNodes.second = node(5_000_000n);
    await expect(guardedQuote(NETWORKS.ethereum, cleanup())).rejects.toThrow('Cleanup gas out of range.');
    // Above the floor of the largest one: 8 keys, 8 allowances and the entry point (17 removals, 2,068,006).
    expect(CLEANUP_GAS_MAX).toBe(3_000_000n);
  });

  it('only to itself, nothing sent, with data', async () => {
    await expect(guardedQuote(NETWORKS.ethereum, cleanup({ to: '0x1111111111111111111111111111111111111111' }))).rejects.toThrow('Not a cleanup.');
    await expect(guardedQuote(NETWORKS.ethereum, cleanup({ value: 1n }))).rejects.toThrow('Not a cleanup.');
  });
});
