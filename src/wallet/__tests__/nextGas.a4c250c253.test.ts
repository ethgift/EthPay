/**
 * Audit A4, C250 and C253: the gas numbers of the next upgrade (Glamsterdam, EIP-8037; read on Sepolia by the audit),
 * from stand-in endpoints, nothing leaves the test.
 *
 * C250: an endpoint that drops the EIP-7702 list from eth_estimateGas (eth.drpc.org does) was made good with 25,000,
 * where an authorization then costs 235,606 for an account that does not exist yet: every new customer's first
 * 「手数料はお店」 was signed with 263,286 gas and failed. Now such an endpoint gave no answer.
 *
 * C253: a plain send took the lower of two estimates, and 21,000 when there was none: a send to an address never used
 * (204,600) was signed with 21,000 when one endpoint was behind or the estimate failed.
 */
import type { Address, Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { TxRequest } from '@/core/chain/fees';
import { TRANSFER_GAS_CEILING } from '@/core/chain/feeGuard';
import { NETWORKS } from '@/core/chain/networks';
import { refused } from '@/core/chain/sendErrors';

import { guardedQuote, plainSendGas, RecipientGasTooHigh } from '../feeQuote';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const TO = '0x00000000000000000000000000000000000000bb' as Address;

type Asked = { to: Address; authorizationList?: unknown[]; stateOverride?: unknown[] };
type Says = (a: Asked) => bigint | 'fails';
const node = (says: Says) => ({
  getFeeHistory: jest.fn(async () => ({ baseFeePerGas: Array(11).fill(10n ** 9n), reward: Array(10).fill([10n ** 8n]), gasUsedRatio: [], oldestBlock: 1n })),
  estimateMaxPriorityFeePerGas: jest.fn(async () => 10n ** 8n),
  estimateGas: jest.fn(async (a: Asked) => {
    const g = says(a);
    if (g === 'fails') throw new Error('execution reverted');
    return g;
  }),
});
const mockNodes: { own: ReturnType<typeof node>; second: ReturnType<typeof node> | null } = { own: node(() => 21_000n), second: null };
jest.mock('../chainState', () => ({ getClient: () => mockNodes.own }));
jest.mock('../opinions', () => ({ opinions: () => [mockNodes.own, ...(mockNodes.second ? [mockNodes.second] : [])] }));

const signed = (gas: bigint) => (gas * 120n) / 100n;

describe('C250: an endpoint that drops the authorization list has given no answer', () => {
  // A public test key, no real funds.
  const customer = privateKeyToAccount(`0x${'0'.repeat(63)}2` as Hex);
  const first = async (): Promise<TxRequest> => ({
    from: ME,
    to: customer.address,
    value: 0n,
    data: '0x12345678',
    authorizationList: [await customer.signAuthorization({ contractAddress: '0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00', chainId: 1, nonce: 0 })],
  });
  /** With the list, and with the customer's code put in place instead. */
  const honest = (withList: bigint, delegated: bigint): Says => (a) => (a.authorizationList ? withList : delegated);
  const dropping = (noCode: bigint, delegated: bigint): Says => (a) => (a.authorizationList ? noCode : delegated);

  it('after the upgrade, a customer who never had ETH: the honest endpoint’s 431,881 alone, not 194,405 + 25,000', async () => {
    mockNodes.own = node(honest(431_881n, 194_405n));
    mockNodes.second = node(dropping(69_359n, 194_405n));
    expect((await guardedQuote(NETWORKS.ethereum, await first())).gas).toBe(signed(431_881n));
  });

  it('one that exists already (an authorization costs 52,006)', async () => {
    mockNodes.own = node(honest(194_405n + 52_006n, 194_405n));
    mockNodes.second = node(dropping(69_359n, 194_405n));
    expect((await guardedQuote(NETWORKS.ethereum, await first())).gas).toBe(signed(246_411n));
  });

  it('the usual endpoint drops it: no quote, so nothing is signed, and it is not said as a refusal of the chain', async () => {
    mockNodes.own = node(dropping(69_359n, 194_405n));
    mockNodes.second = node(honest(431_881n, 194_405n));
    const e = await guardedQuote(NETWORKS.ethereum, await first()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(refused(e)).toBe(false);
  });

  it('today’s first payment stays at about 141,000 gas, with a second endpoint that drops the list or not', async () => {
    mockNodes.own = node(honest(117_541n, 92_442n));
    for (const second of [dropping(34_398n, 92_442n), honest(117_541n, 92_442n)]) {
      mockNodes.second = node(second);
      expect((await guardedQuote(NETWORKS.ethereum, await first())).gas).toBe(141_049n);
    }
  });
});

describe('C253: a plain send is never signed with 21,000 for want of an estimate', () => {
  const plain: TxRequest = { from: ME, to: TO, value: 10n ** 15n };
  const NEW = 207_391n;
  const always = (g: bigint | 'fails'): Says => () => g;
  /** One answer for the recipient, another for any other (fresh) address. */
  const both = (to: bigint | 'fails', fresh: bigint | 'fails'): Says => (a) => (a.to === TO ? to : fresh);
  const gas = async () => (await guardedQuote(NETWORKS.ethereum, plain)).gas;

  it('to an address that is used, both at 21,000: exactly 21,000, and kept back so on the amount screen', async () => {
    mockNodes.own = node(always(21_000n));
    mockNodes.second = node(always(21_000n));
    expect(await gas()).toBe(21_000n);
    expect(await plainSendGas('ethereum', ME, TO)).toBe(21_000n);
    expect(mockNodes.own.estimateGas.mock.calls.every(([a]) => a.to === TO)).toBe(true);
  });

  it('a new address after the upgrade, one of the two still on the old rules, whichever: 248,869, and the amount screen keeps back the same', async () => {
    for (const [own, second] of [
      [NEW, 21_000n],
      [21_000n, NEW],
      [NEW, NEW],
    ]) {
      mockNodes.own = node(always(own));
      mockNodes.second = node(always(second));
      expect(await gas()).toBe(248_869n);
      expect(await plainSendGas('ethereum', ME, TO)).toBe(248_869n);
    }
  });

  it('the usual client cannot estimate: the second’s answer; neither can: no quote', async () => {
    mockNodes.own = node(always('fails'));
    mockNodes.second = node(always(NEW));
    expect(await gas()).toBe(248_869n);
    mockNodes.second = node(always('fails'));
    await expect(gas()).rejects.toThrow('execution reverted');
    mockNodes.second = null;
    await expect(gas()).rejects.toThrow('execution reverted');
  });

  it('only the made-up address could not be estimated: an estimate that failed, never 「送れません」 nor 21,000', async () => {
    for (const second of [null, node(both('fails', 'fails')), node(always(21_000n)), node(both(21_000n, 'fails'))]) {
      mockNodes.own = node(both(NEW, 'fails'));
      mockNodes.second = second;
      const e = await gas().then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(RecipientGasTooHigh);
    }
    // The other one could: its answer is enough.
    mockNodes.second = node(always(NEW));
    expect(await gas()).toBe(248_869n);
  });

  it('one fixed maximum: an answer over it is not used, and a recipient that needs more is refused', async () => {
    mockNodes.own = node(always(30_000_000n));
    mockNodes.second = node(always(21_000n));
    expect(await gas()).toBe(21_000n);
    mockNodes.own = node(both(TRANSFER_GAS_CEILING + 1n, 450_000n));
    mockNodes.second = null;
    await expect(gas()).rejects.toMatchObject({ ceiling: TRANSFER_GAS_CEILING });
  });
});
