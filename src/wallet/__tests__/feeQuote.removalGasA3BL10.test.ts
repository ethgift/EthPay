import type { Address } from 'viem';

import { REMOVAL_GAS, type TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';

import { guardedQuote } from '../feeQuote';

/**
 * A3B-L10: the removal of the account's delegation (「委任を取り消す」) is quoted with fixed gas, never estimated: an
 * estimate runs the current delegate's code on the empty call to oneself, and a delegate made for it burnt ~6.3M gas
 * there on a mainnet fork (docs/security/poc/2026-12-13-B/del/removal.anvil.test.ts), so the address needed many times
 * the ETH the removal uses and could not take the delegation off. Two RPCs here, both of which would say millions.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const OTHER = '0x1111111111111111111111111111111111111111' as Address;
const node = () => ({
  getFeeHistory: jest.fn(async () => ({ baseFeePerGas: Array(11).fill(10n ** 9n), reward: Array(10).fill([10n ** 8n]), gasUsedRatio: [], oldestBlock: 1n })),
  estimateMaxPriorityFeePerGas: jest.fn(async () => 10n ** 8n),
  getBlock: jest.fn(async () => ({ baseFeePerGas: 10n ** 9n })),
  estimateGas: jest.fn(async () => 6_290_203n),
});
const mockNodes = { primary: node(), second: node() };
jest.mock('../chainState', () => ({ getClient: () => mockNodes.primary }));
jest.mock('../opinions', () => ({ opinions: () => [mockNodes.primary, mockNodes.second] }));

const removal = (over: Partial<TxRequest> = {}): TxRequest => ({ from: ME, to: ME, value: 0n, removeDelegation: true, ...over });

describe('A3B-L10 a removal is quoted with fixed gas, never through the delegate\'s code', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is 50,000 (21,000 + 25,000 for the authorization + 4,000)', () => {
    expect(REMOVAL_GAS).toBe(50_000n);
  });

  it('a delegate that would burn millions on the empty self-call: the removal is still 50,000 gas, and no RPC is asked to estimate it', async () => {
    const fee = await guardedQuote(NETWORKS.ethereum, removal());
    expect(fee.gas).toBe(50_000n);
    expect(fee.maxFee).toBe(50_000n * fee.maxFeePerGas);
    expect(mockNodes.primary.estimateGas).not.toHaveBeenCalled();
    expect(mockNodes.second.estimateGas).not.toHaveBeenCalled();
    // The price is still the market's, as for every transaction.
    expect(fee.maxFeePerGas).toBeGreaterThan(0n);
  });

  it('only in the shape a removal is signed in (to oneself, nothing, no data, no other authorization)', async () => {
    await expect(guardedQuote(NETWORKS.ethereum, removal({ to: OTHER }))).rejects.toThrow('Not a removal.');
    await expect(guardedQuote(NETWORKS.ethereum, removal({ value: 1n }))).rejects.toThrow('Not a removal.');
    await expect(guardedQuote(NETWORKS.ethereum, removal({ data: '0x01' }))).rejects.toThrow('Not a removal.');
    expect((await guardedQuote(NETWORKS.ethereum, removal({ data: '0x' }))).gas).toBe(50_000n);
  });

  it('a plain send of nothing to oneself (no removal) is still estimated, as before', async () => {
    for (const n of [mockNodes.primary, mockNodes.second]) n.estimateGas.mockImplementationOnce(async () => 35_000n);
    const fee = await guardedQuote(NETWORKS.ethereum, { from: ME, to: ME, value: 0n });
    expect(mockNodes.primary.estimateGas).toHaveBeenCalled();
    expect(fee.gas).toBe((35_000n * 120n) / 100n);
  });
});
