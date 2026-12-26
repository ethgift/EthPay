/**
 * Audit A4-M10: a token's transfer was signed with 120,000 gas at most, whatever it needed, and nothing was said. After
 * Glamsterdam (EIP-8037) a first payment of JPYC to someone who holds none needs about 155,000: every such send would
 * have failed in its block, fee paid. Now a transfer is never signed with less gas than its estimate: up to
 * TRANSFER_GAS_CEILING it gets what it needs, above it there is no quote to sign with (TokenGasTooHigh).
 */
import { encodeFunctionData, erc20Abi, type Address } from 'viem';

import { TokenGasTooHigh, TRANSFER_GAS_CEILING } from '@/core/chain/feeGuard';
import type { TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { findToken } from '@/core/tokens/registry';
import { guardedQuote, tokenSendGas } from '@/wallet/feeQuote';

/** What the usual RPC and the second one estimate; null: the estimate fails. */
const chain = { own: 0n as bigint | null, other: 0n as bigint | null, asked: [] as { to: string; data?: string }[] };
jest.mock('@/wallet/chainState', () => {
  const { custom } = jest.requireActual('viem');
  const { createChainClient } = jest.requireActual('@/core/chain/client');
  const { NETWORKS: networks } = jest.requireActual('@/core/chain/networks');
  const GW = '0x77359400'; // 2 gwei
  const clientOf = (which: 'own' | 'other') =>
    createChainClient(networks.ethereum, [], custom({
      request: async ({ method, params }: { method: string; params: unknown[] }) => {
        if (method === 'eth_feeHistory') {
          const count = Number(params[0]);
          return { oldestBlock: '0x5a', baseFeePerGas: Array(count + 1).fill(GW), gasUsedRatio: Array(count).fill(0.5), reward: Array(count).fill(['0x1']) };
        }
        if (method === 'eth_maxPriorityFeePerGas') return '0x1';
        if (method === 'eth_estimateGas') {
          const s = jest.requireMock('@/wallet/chainState').__chain;
          s.asked.push(params[0]);
          if (s[which] === null) throw new Error('execution reverted');
          return '0x' + s[which].toString(16);
        }
        throw new Error(`Not asked here: ${method}`);
      },
    }, { retryCount: 0 }));
  const own = clientOf('own');
  const other = clientOf('other');
  return { getClient: () => own, __own: own, __other: other, __chain: undefined as unknown };
});
jest.mock('@/wallet/opinions', () => ({
  opinions: () => {
    const m = jest.requireMock('@/wallet/chainState');
    return [m.__own, m.__other];
  },
}));

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const NEW_HOLDER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const jpyc = findToken('ethereum:JPYC')!;
const send: TxRequest = { from: ME, to: jpyc.address!, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [NEW_HOLDER, 10n ** 18n] }) };

const needs = (own: bigint | null, other: bigint | null = own) => Object.assign(chain, { own, other });
beforeEach(() => {
  jest.requireMock('@/wallet/chainState').__chain = chain;
  chain.asked = [];
  needs(64_000n);
});

describe('A4-M10: a transfer is never signed with less gas than it needs', () => {
  it('as today: the estimate and its headroom', async () => {
    expect((await guardedQuote(NETWORKS.ethereum, send)).gas).toBe((64_000n * 120n) / 100n);
  });

  // Measured on 2026-12-23 with the mainnet contracts' own code under EIP-8037, to a recipient who holds none.
  it.each([
    ['JPYC', 155_087n],
    ['COINU', 142_382n],
    ['USDC', 154_216n],
    ['USDT', 153_581n],
    ['an Aave deposit token', 216_000n],
    ['SKL', 220_000n],
  ])('after Glamsterdam, %s to someone who holds none (%s gas) gets what it needs, with the headroom', async (_symbol, gas) => {
    needs(gas);
    expect((await guardedQuote(NETWORKS.ethereum, send)).gas).toBe((gas * 120n) / 100n);
  });

  it('the ceiling is 500,000: UMA to a new holder still gets what it needs, BAND and AMP are refused before signing', async () => {
    expect(TRANSFER_GAS_CEILING).toBe(500_000n);
    needs(486_500n);
    expect((await guardedQuote(NETWORKS.ethereum, send)).gas).toBe(500_000n);
    for (const gas of [502_304n, 520_788n]) {
      needs(gas);
      await expect(guardedQuote(NETWORKS.ethereum, send)).rejects.toBeInstanceOf(TokenGasTooHigh);
    }
  });

  it('near the ceiling only the headroom is cut, never what it needs', async () => {
    needs(TRANSFER_GAS_CEILING - 1n);
    expect((await guardedQuote(NETWORKS.ethereum, send)).gas).toBe(TRANSFER_GAS_CEILING);
    needs(TRANSFER_GAS_CEILING);
    expect((await guardedQuote(NETWORKS.ethereum, send)).gas).toBe(TRANSFER_GAS_CEILING);
  });

  it('above the ceiling there is no quote, so nothing can be signed', async () => {
    needs(TRANSFER_GAS_CEILING + 1n);
    const refused = guardedQuote(NETWORKS.ethereum, send);
    await expect(refused).rejects.toBeInstanceOf(TokenGasTooHigh);
    await expect(refused).rejects.toMatchObject({ estimate: TRANSFER_GAS_CEILING + 1n, ceiling: TRANSFER_GAS_CEILING });
    // Written with capitals in the data, it is the same transfer.
    await expect(guardedQuote(NETWORKS.ethereum, { ...send, data: `0xA9059CBB${send.data!.slice(10)}` })).rejects.toBeInstanceOf(TokenGasTooHigh);
  });

  it('one RPC that says too much does not stop a send the other can estimate', async () => {
    needs(30_000_000n, 64_000n);
    expect((await guardedQuote(NETWORKS.ethereum, send)).gas).toBe((64_000n * 120n) / 100n);
  });

  it('another call keeps no ceiling, as before', async () => {
    needs(900_000n);
    expect((await guardedQuote(NETWORKS.ethereum, { ...send, data: '0xa694fc3a' })).gas).toBe(1_080_000n);
  });
});

describe('the gas the amount screen keeps for a token send', () => {
  it('is the real estimate for this recipient, with the headroom', async () => {
    needs(155_087n);
    expect(await tokenSendGas('ethereum', ME, jpyc, NEW_HOLDER)).toBe((155_087n * 120n) / 100n);
    expect(chain.asked).toHaveLength(1);
    expect(chain.asked[0]).toMatchObject({ to: jpyc.address!, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [NEW_HOLDER, 1n] }) });
  });

  it('null when it cannot be estimated', async () => {
    needs(null);
    expect(await tokenSendGas('ethereum', ME, jpyc, NEW_HOLDER)).toBeNull();
  });
});
