/**
 * Review of A3-L6 (R-A2-4): the ceiling of a plain ETH send is set by the estimate of the same send to a fresh address
 * without code, and only the usual RPC was asked for it. A usual RPC that lies (millions for the fresh address) and a
 * recipient of the same attacker's that burns gas on receive made the ceiling as good as none. Now the second RPC
 * (opinions()[1]) is asked too, with the same wait as guardedQuote's. Ordinary sends ask nothing more. Since D168 a
 * recipient past the ceiling is refused (RecipientGasTooHigh). Since audit A4 (C253) the higher answer is taken, for the
 * estimate and the ceiling, but none above TRANSFER_GAS_CEILING: an RPC still on the rules before Glamsterdam must not
 * have a send to a new account refused, or signed with 21,000. Mocked clients only.
 */
import { getAddress, type Address } from 'viem';

import { TRANSFER_GAS_CEILING } from '@/core/chain/feeGuard';
import { NETWORKS } from '@/core/chain/networks';

import { guardedQuote, PLAIN_SEND_CODE_GAS, plainSendGas, RecipientGasTooHigh } from '../feeQuote';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const BURNER = getAddress('0x000000000000000000000000000000000000bEEF');
const SAFE = getAddress('0x00000000000000000000000000000000005afe00');

/** What one RPC says: for the burner, for the Safe (38,000 unless said), and for any other (fresh) address. */
type Says = { burner: bigint | 'fails'; fresh: bigint | 'fails' | 'never'; safe?: bigint | 'fails' };
const node = (says: () => Says) => ({
  getFeeHistory: jest.fn(async () => ({ baseFeePerGas: Array(11).fill(10n ** 9n), reward: Array(10).fill([10n ** 8n]), gasUsedRatio: [], oldestBlock: 1n })),
  estimateMaxPriorityFeePerGas: jest.fn(async () => 10n ** 8n),
  getBlock: jest.fn(async () => ({ baseFeePerGas: 10n ** 9n })),
  estimateGas: jest.fn(async ({ to }: { to: Address }) => {
    const s = says();
    const answer = (x: bigint | 'fails') => {
      if (x === 'fails') throw new Error('execution reverted');
      return x;
    };
    if (getAddress(to) === BURNER) return answer(s.burner);
    if (getAddress(to) === SAFE) return answer(s.safe ?? 38_000n);
    if (s.fresh === 'fails') throw new Error('execution reverted');
    if (s.fresh === 'never') return new Promise<bigint>(() => undefined);
    return s.fresh;
  }),
});
const state = { primary: { burner: 30_000_000n, fresh: 30_000_000n } as Says, second: { burner: 30_000_000n, fresh: 21_000n } as Says, hasSecond: true };
const mockNodes = { primary: node(() => state.primary), second: node(() => state.second) };
jest.mock('../chainState', () => ({ getClient: () => mockNodes.primary }));
jest.mock('../opinions', () => ({ opinions: () => (state.hasSecond ? [mockNodes.primary, mockNodes.second] : [mockNodes.primary]) }));

const plain = (to: Address) => ({ from: ME, to, value: 10n ** 15n });
/** The ceiling over a fresh send of `fresh` gas, and the gas the amount screen keeps back for it (with the headroom). */
const bare = (fresh: bigint) => fresh + PLAIN_SEND_CODE_GAS;
const held = (fresh: bigint) => (bare(fresh) * 120n) / 100n;
const freshAsked = (n: ReturnType<typeof node>) => n.estimateGas.mock.calls.map(([a]) => getAddress((a as { to: Address }).to)).filter((a) => a !== BURNER && a !== SAFE);

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
  state.primary = { burner: 30_000_000n, fresh: 30_000_000n };
  state.second = { burner: 30_000_000n, fresh: 21_000n };
  state.hasSecond = true;
});

describe('R-A2-4: the plain send ceiling asks the second RPC too', () => {
  it('a usual RPC that says millions for the fresh address does not lift the ceiling: the honest second’s 21,000 is taken, and the burner is refused (D168)', async () => {
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: bare(21_000n) });
    expect(await plainSendGas('ethereum', ME, BURNER)).toBe(held(21_000n));
    // Both asked at the same fresh address.
    expect(freshAsked(mockNodes.primary)).toHaveLength(2);
    expect(freshAsked(mockNodes.second)).toEqual(freshAsked(mockNodes.primary));
  });

  it('both honest where a new account costs more (EIP-8037): the higher of two near answers (audit A4, C253)', async () => {
    state.primary.fresh = 207_000n;
    state.second.fresh = 206_000n;
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: bare(207_000n) });
    expect(await plainSendGas('ethereum', ME, BURNER)).toBe(held(207_000n));
  });

  it('a second that answers under 21,000 is not taken, nor one that fails: the usual one’s answer stands', async () => {
    state.primary.fresh = 207_000n;
    state.second.fresh = 20_000n;
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: bare(207_000n) });
    state.second.fresh = 'fails';
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: bare(207_000n) });
  });

  it('a second that never answers is waited for 4 seconds at most', async () => {
    state.primary.fresh = 207_000n;
    state.second.fresh = 'never';
    jest.useFakeTimers();
    let gas: bigint | null = null;
    void plainSendGas('ethereum', ME, BURNER).then((g) => (gas = g));
    await jest.advanceTimersByTimeAsync(3_900);
    expect(gas).toBeNull();
    await jest.advanceTimersByTimeAsync(200);
    expect(gas).toBe(held(207_000n));
  });

  it('the usual one failing: the second’s answer (audit A4, C253); with no second RPC its answer alone, as before', async () => {
    state.primary.fresh = 'fails';
    state.second.fresh = 207_000n;
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: bare(207_000n) });
    state.hasSecond = false;
    state.primary.fresh = 207_000n;
    await expect(guardedQuote(NETWORKS.ethereum, plain(BURNER))).rejects.toMatchObject({ ceiling: bare(207_000n) });
  });

  it('an ordinary recipient asks nothing more of either RPC', async () => {
    expect((await guardedQuote(NETWORKS.ethereum, plain(SAFE))).gas).toBe((38_000n * 120n) / 100n);
    expect(await plainSendGas('ethereum', ME, SAFE)).toBe((38_000n * 120n) / 100n);
    expect(freshAsked(mockNodes.primary)).toEqual([]);
    expect(freshAsked(mockNodes.second)).toEqual([]);
  });
});

describe('D168: an RPC that lies about the estimate never has a plain send signed over the fixed maximum', () => {
  it('the usual RPC says millions for an honest Safe: the honest second’s answer is taken, and the send goes as before', async () => {
    state.primary = { burner: 30_000_000n, fresh: 21_000n, safe: 30_000_000n };
    state.second = { burner: 30_000_000n, fresh: 21_000n };
    expect((await guardedQuote(NETWORKS.ethereum, plain(SAFE))).gas).toBe((38_000n * 120n) / 100n);
  });

  it('both RPCs say millions for an honest Safe: refused, never signed with millions', async () => {
    state.primary = { burner: 30_000_000n, fresh: 21_000n, safe: 30_000_000n };
    state.second = { burner: 30_000_000n, fresh: 21_000n, safe: 30_000_000n };
    await expect(guardedQuote(NETWORKS.ethereum, plain(SAFE))).rejects.toBeInstanceOf(RecipientGasTooHigh);
  });

  it('an RPC that says too little for the fresh address does not lower the ceiling (audit A4, C253)', async () => {
    // One says 21,000 for a new account where it really costs 207,000 (EIP-8037): a recipient of 250,000 is within the
    // honest ceiling (307,000) and is sent to.
    state.primary = { burner: 250_000n, fresh: 21_000n };
    state.second = { burner: 250_000n, fresh: 207_000n };
    expect((await guardedQuote(NETWORKS.ethereum, plain(BURNER))).gas).toBe(300_000n);
    state.primary = { burner: 250_000n, fresh: 207_000n };
    state.second = { burner: 250_000n, fresh: 21_000n };
    expect((await guardedQuote(NETWORKS.ethereum, plain(BURNER))).gas).toBe(300_000n);
  });

  it('whatever one RPC says, with the other honest the gas signed is never over TRANSFER_GAS_CEILING (with headroom), and the burner is only sent to when it lied low', async () => {
    const lies: (bigint | 'fails')[] = [20_000n, 21_000n, 121_000n, 121_001n, 207_000n, 1_000_000n, 30_000_000n, 'fails'];
    const truth = { burner: 30_000_000n, fresh: 21_000n, safe: 38_000n };
    const top = (TRANSFER_GAS_CEILING * 120n) / 100n;
    let sent = 0;
    let refused = 0;
    for (const liar of ['primary', 'second'] as const) {
      for (const to of [BURNER, SAFE]) {
        for (const about of lies) {
          for (const fresh of lies) {
            const said: Says = { burner: about === 'fails' ? 'fails' : about, fresh, safe: about === 'fails' ? 'fails' : about };
            state.primary = liar === 'primary' ? said : { ...truth };
            state.second = liar === 'second' ? said : { ...truth };
            try {
              const q = await guardedQuote(NETWORKS.ethereum, plain(to));
              expect(q.gas).toBeLessThanOrEqual(top);
              sent++;
            } catch (e) {
              // Refused, or an estimate that failed; the honest Safe is never called a recipient that burns gas.
              if (to === SAFE) expect(e).not.toBeInstanceOf(RecipientGasTooHigh);
              refused++;
            }
          }
        }
      }
    }
    // Both happen: the honest Safe goes, the burner never does.
    expect(sent).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });
});
