/**
 * Audit A3-L6 (docs/security/AUDIT_2026-12-13.md; PoC docs/security/poc/2026-12-13/web/rpc/plainSendGasNoCeiling.poc.test.ts,
 * expectations reversed): since D131 (A2-L5) a plain ETH send is quoted with the RPCs' gas estimate, and it had no
 * ceiling: a recipient whose code burns gas on receive made an honest estimate of 30,000,000 gas and the send was
 * signed with 36,000,000. Now the recipient's code gets at most PLAIN_SEND_CODE_GAS above the same send to an address
 * without code; ordinary recipients (an EOA, a Safe, an EIP-7702 account, a new account where the chain charges for
 * making one) are quoted exactly as before. Since D168 a recipient that wants more is not sent to at all
 * (RecipientGasTooHigh), instead of being sent the ceiling's gas to fail in its block; the amount screen's
 * plainSendGas still keeps back no more than the ceiling. Both RPCs are honest here; nothing leaves the test.
 */
import { getAddress, type Address, type Hex } from 'viem';

import { TokenGasTooHigh } from '@/core/chain/feeGuard';
import type { TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';

import { guardedQuote, PLAIN_SEND_CODE_GAS, plainSendGas, RecipientGasTooHigh } from '@/wallet/feeQuote';

/** What eth_estimateGas answers: by recipient, else `fresh` (any other address: a new one without code). */
const chain = { byTo: new Map<string, bigint>(), fresh: 21_000n, freshFails: false, asked: [] as string[] };
jest.mock('@/wallet/chainState', () => {
  const { custom, getAddress: checksum } = jest.requireActual('viem');
  const { createChainClient } = jest.requireActual('@/core/chain/client');
  const { NETWORKS: networks } = jest.requireActual('@/core/chain/networks');
  const GW = '0x77359400'; // 2 gwei
  const request = async ({ method, params }: { method: string; params: unknown[] }) => {
    if (method === 'eth_feeHistory') {
      const count = Number(params[0]);
      return { oldestBlock: '0x5a', baseFeePerGas: Array(count + 1).fill(GW), gasUsedRatio: Array(count).fill(0.5), reward: Array(count).fill(['0x1']) };
    }
    if (method === 'eth_maxPriorityFeePerGas') return '0x1';
    if (method === 'eth_estimateGas') {
      const s = jest.requireMock('@/wallet/chainState').__chain;
      const to = checksum((params[0] as { to: string }).to);
      s.asked.push(to);
      const known = s.byTo.get(to);
      if (known !== undefined) return '0x' + known.toString(16);
      if (s.freshFails) throw new Error('execution reverted');
      return '0x' + s.fresh.toString(16);
    }
    throw new Error(`Not asked here: ${method}`);
  };
  const c = createChainClient(networks.ethereum, [], custom({ request }, { retryCount: 0 }));
  return { getClient: () => c, __c: c, __chain: undefined as unknown };
});
jest.mock('@/wallet/opinions', () => ({
  opinions: () => {
    const { __c } = jest.requireMock('@/wallet/chainState');
    return [__c, __c];
  },
}));

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const BURNER = getAddress('0x000000000000000000000000000000000000bEEF');
const SAFE = getAddress('0x00000000000000000000000000000000005afe00');
const CALIBUR = getAddress('0x00000000000000000000000000000000ca11b0e0');
const EOA = getAddress('0x00000000000000000000000000000000000000aa');
const NEW = getAddress('0x00000000000000000000000000000000000000bb');

const plain = (to: Address): TxRequest => ({ from: ME, to, value: 10n ** 15n });

beforeEach(() => {
  jest.requireMock('@/wallet/chainState').__chain = chain;
  chain.byTo = new Map([
    [BURNER, 30_000_000n],
    [SAFE, 38_000n],
    [CALIBUR, 26_000n],
    [EOA, 21_000n],
  ]);
  chain.fresh = 21_000n;
  chain.freshFails = false;
  chain.asked = [];
});

describe('A3-L6: a plain send has a gas ceiling', () => {
  it('a recipient that burns 30,000,000 gas is not sent to at all (D168); the amount screen keeps back no more than the ceiling', async () => {
    const refused = guardedQuote(NETWORKS.ethereum, plain(BURNER));
    await expect(refused).rejects.toBeInstanceOf(RecipientGasTooHigh);
    await expect(refused).rejects.toMatchObject({ estimate: 30_000_000n, ceiling: 21_000n + PLAIN_SEND_CODE_GAS });
    expect(await plainSendGas('ethereum', ME, BURNER)).toBe(((21_000n + PLAIN_SEND_CODE_GAS) * 120n) / 100n);
  });

  it('ordinary recipients are quoted as before, and no more is asked of the RPC', async () => {
    expect((await guardedQuote(NETWORKS.ethereum, plain(EOA))).gas).toBe(21_000n);
    expect((await guardedQuote(NETWORKS.ethereum, plain(SAFE))).gas).toBe((38_000n * 120n) / 100n);
    expect((await guardedQuote(NETWORKS.ethereum, plain(CALIBUR))).gas).toBe((26_000n * 120n) / 100n);
    expect(await plainSendGas('ethereum', ME, SAFE)).toBe((38_000n * 120n) / 100n);
    // Only the recipients themselves were estimated (no fresh address).
    expect(chain.asked.every((a) => [EOA, SAFE, CALIBUR].includes(a as Address))).toBe(true);
  });

  it('a recipient at the ceiling exactly is sent to (with the usual headroom); one gas over it is not (D168)', async () => {
    chain.byTo.set(BURNER, 21_000n + PLAIN_SEND_CODE_GAS);
    expect((await guardedQuote(NETWORKS.ethereum, plain(BURNER))).gas).toBe(((21_000n + PLAIN_SEND_CODE_GAS) * 120n) / 100n);
    chain.byTo.set(BURNER, 21_000n + PLAIN_SEND_CODE_GAS + 1n);
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toBeInstanceOf(RecipientGasTooHigh);
  });

  it('where the chain charges for making an account (EIP-8037), a send to a new address keeps its estimate', async () => {
    chain.fresh = 207_000n;
    expect((await guardedQuote(NETWORKS.ethereum, plain(NEW))).gas).toBe((207_000n * 120n) / 100n);
    expect(await plainSendGas('ethereum', ME, NEW)).toBe((207_000n * 120n) / 100n);
    // A recipient there may use up to the new-account cost + PLAIN_SEND_CODE_GAS; a burner is refused.
    chain.byTo.set(SAFE, 207_000n + PLAIN_SEND_CODE_GAS);
    expect((await guardedQuote(NETWORKS.ethereum, plain(SAFE))).gas).toBe(((207_000n + PLAIN_SEND_CODE_GAS) * 120n) / 100n);
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: 207_000n + PLAIN_SEND_CODE_GAS });
  });

  it('the fresh address is a new random one each time', async () => {
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toBeInstanceOf(RecipientGasTooHigh);
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toBeInstanceOf(RecipientGasTooHigh);
    // Asked of both RPCs (here the same fake), at the same fresh address each time (review of A3-L6, R-A2-4).
    const fresh = [...new Set(chain.asked.filter((a) => a !== BURNER))];
    expect(fresh).toHaveLength(2);
    expect(fresh[0]).not.toBe(fresh[1]);
  });

  it('when the fresh send cannot be estimated, a burner past the fixed maximum is still refused', async () => {
    chain.freshFails = true;
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: 21_000n + PLAIN_SEND_CODE_GAS });
  });

  it('data of 0x is a plain send: it has the same ceiling, never none (D168)', async () => {
    await expect(guardedQuote(NETWORKS.ethereum, { ...plain(BURNER), data: '0x' })).rejects.toBeInstanceOf(RecipientGasTooHigh);
    expect((await guardedQuote(NETWORKS.ethereum, { ...plain(SAFE), data: '0x' })).gas).toBe((38_000n * 120n) / 100n);
    expect((await guardedQuote(NETWORKS.ethereum, { ...plain(EOA), data: '0x' })).gas).toBe(21_000n);
  });

  it('an ERC-20 transfer has its own ceiling, and is refused past it too (audit A4-M10)', async () => {
    const data = ('0xa9059cbb' + '00'.repeat(12) + BURNER.slice(2).toLowerCase() + '00'.repeat(31) + '01') as Hex;
    await expect(guardedQuote(NETWORKS.ethereum, { from: ME, to: BURNER, value: 0n, data })).rejects.toBeInstanceOf(TokenGasTooHigh);
  });
});
