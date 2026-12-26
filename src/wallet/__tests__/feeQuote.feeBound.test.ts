/**
 * A2-L18, round 6: the fee every send path shows and signs with (guardedQuote: the send screens, sites, extensions,
 * shops, the register's coupons, a waiting site transaction priced again) is made from what the RPCs say: eth_feeHistory
 * (the next block's base fee, the median tip), the tip each suggests, the latest block's base fee, and the gas a call
 * needs. viem takes whatever the node answers (`BigInt(…)`, no bound, no sign check); feeGuard held a base fee or a tip
 * below 0 at 0 and took a huge one as it came. A fee or gas no chain can charge is now a read that failed, exactly as one
 * that throws: a history with one is dropped for the latest block, a tip, block or gas with one fails the view (the
 * ordinary RPC's: no quote; the second RPC's: left out, as when it does not answer), a plain send's gas is 21,000. The
 * failed quote is the one every caller already knows: the same rejection, sorted by sendErrors as a failed connection.
 * The clients are viem's own, over stand-in transports: the answers are the nodes' raw text.
 */
import { maxUint256, numberToHex, type Address, type Hex } from 'viem';

import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { alreadyKnown, feeTooLow, numberGone, outbid, refusalOf, refused, turnedAway } from '@/core/chain/sendErrors';

import { guardedQuote } from '../feeQuote';

/** What one RPC says, as raw text ('throws': that read fails): eth_feeHistory's base fees and median tips, the tip it suggests, the latest block's base fee, the gas. */
type Says = { history: string; reward: string; tip: string; block: string; gas: string };
const mockNodes: { primary: Says; second: Says; two: boolean } = { primary: {} as Says, second: {} as Says, two: false };
jest.mock('../chainState', () => {
  const { custom } = jest.requireActual('viem');
  const { createChainClient } = jest.requireActual('@/core/chain/client');
  const { NETWORKS: networks } = jest.requireActual('@/core/chain/networks');
  const said = (v: string) => {
    if (v === 'throws') throw new Error('timeout');
    return v;
  };
  const node = (which: 'primary' | 'second') => {
    const request = async ({ method, params }: { method: string; params: unknown[] }) => {
      const s = mockNodes[which];
      if (method === 'eth_feeHistory') {
        const count = Number(params[0]);
        said(s.history);
        return { oldestBlock: '0x5a', baseFeePerGas: Array(count + 1).fill(s.history), gasUsedRatio: Array(count).fill(0.5), reward: Array(count).fill([s.reward]) };
      }
      if (method === 'eth_maxPriorityFeePerGas') return said(s.tip);
      if (method === 'eth_estimateGas') return said(s.gas);
      if (method === 'eth_getBlockByNumber') {
        const zero = `0x${'00'.repeat(32)}`;
        return {
          number: '0x64', hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: said(s.block), gasLimit: '0x1c9c380', gasUsed: '0x0',
          timestamp: '0x6000', transactions: [], difficulty: '0x0', extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: zero,
          nonce: '0x0000000000000000', receiptsRoot: zero, sha3Uncles: zero, size: '0x0', stateRoot: zero, totalDifficulty: '0x0', transactionsRoot: zero, uncles: [],
        };
      }
      // eth_gasPrice, which viem asks for a tip when eth_maxPriorityFeePerGas fails: not here, so that read fails whole.
      throw new Error(`Not asked here: ${method}`);
    };
    return createChainClient(networks.ethereum, [], custom({ request }, { retryCount: 0 }));
  };
  const clients = { primary: node('primary'), second: node('second') };
  return { getClient: () => clients.primary, __clients: clients };
});
jest.mock('../opinions', () => ({
  opinions: () => {
    const { primary, second } = jest.requireMock('../chainState').__clients;
    return mockNodes.two ? [primary, second] : [primary];
  },
}));

const GWEI = 10n ** 9n;
const hex = (v: bigint) => numberToHex(v);
// A public development address (Hardhat/Foundry) and a made-up contract: nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const TO = '0x000000000000000000000000000000000000dEaD' as Address;
const CALL: TxRequest = { from: ME, to: TO, value: 0n, data: '0xa694fc3a' as Hex };
const PLAIN: TxRequest = { from: ME, to: TO, value: 1n };

/** Honest: the history says 2 gwei, the latest block 1 gwei (so which one was used shows), tips of 1 gwei, 50,000 gas. */
const honest = (): Says => ({ history: hex(2n * GWEI), reward: hex(GWEI), tip: hex(GWEI), block: hex(GWEI), gas: hex(50_000n) });
const IMPOSSIBLE: [string, string][] = [
  ['-5', '-5'],
  ["'-' and 40,000 nines", `-${'9'.repeat(40_000)}`],
  ['2^256', hex(2n ** 256n)],
  ['100,000 hex digits', `0x${'f'.repeat(100_000)}`],
];

/** The quote, or how it failed as every caller sorts it. */
async function quote(tx: TxRequest = CALL): Promise<{ quote: FeeQuote } | { failed: Record<string, unknown> }> {
  return guardedQuote(NETWORKS.ethereum, tx).then(
    (q) => ({ quote: q }),
    (e: unknown) => ({
      failed: {
        refused: refused(e),
        feeTooLow: feeTooLow(e),
        turnedAway: turnedAway(e),
        numberGone: numberGone(e),
        outbid: outbid(e),
        alreadyKnown: alreadyKnown(e),
        refusalOf: refusalOf([e]),
      },
    }),
  );
}

/** What the ordinary RPC's view gives when `change` is made to it, beside the same with `baseline`. */
async function primaryWith(change: Partial<Says>, baseline: Partial<Says>, tx?: TxRequest) {
  mockNodes.primary = { ...honest(), ...baseline };
  const failed = await quote(tx);
  mockNodes.primary = { ...honest(), ...change };
  return { failed, got: await quote(tx) };
}

beforeEach(() => {
  mockNodes.primary = honest();
  mockNodes.second = honest();
  mockNodes.two = false;
});

describe('A2-L18 round 6: a fee or gas no chain can charge, from the ordinary RPC, is a read that failed', () => {
  it.each(IMPOSSIBLE)("the history's base fee %s: the history is dropped for the latest block, as when it throws", async (_label, raw) => {
    const { failed, got } = await primaryWith({ history: raw }, { history: 'throws' });
    expect(failed).toMatchObject({ quote: { market: { baseFee: GWEI, tip: GWEI, tipCap: 2n * GWEI } } });
    expect(got).toEqual(failed);
  });

  it.each(IMPOSSIBLE)("the history's median tip %s: the history is dropped, as when it throws", async (_label, raw) => {
    const { failed, got } = await primaryWith({ reward: raw }, { history: 'throws' });
    expect(got).toEqual(failed);
  });

  it.each(IMPOSSIBLE)('the tip it suggests %s: no quote, as when that read throws', async (_label, raw) => {
    const { failed, got } = await primaryWith({ tip: raw }, { tip: 'throws' });
    expect(failed).toEqual({ failed: { refused: false, feeTooLow: false, turnedAway: false, numberGone: false, outbid: false, alreadyKnown: false, refusalOf: 'other' } });
    expect(got).toEqual(failed);
  });

  it.each(IMPOSSIBLE)("the latest block's base fee %s (no history): no quote, as when that read throws", async (_label, raw) => {
    const { failed, got } = await primaryWith({ history: 'throws', block: raw }, { history: 'throws', block: 'throws' });
    expect(failed).toMatchObject({ failed: { refused: false } });
    expect(got).toEqual(failed);
  });

  it.each(IMPOSSIBLE)("a call's gas %s: no quote, as when the estimate throws", async (_label, raw) => {
    const { failed, got } = await primaryWith({ gas: raw }, { gas: 'throws' });
    expect(failed).toMatchObject({ failed: { refused: false } });
    expect(got).toEqual(failed);
  });

  it.each(IMPOSSIBLE)("a plain send's gas %s: no quote, as when the estimate throws (audit A4, C253; it was 21,000)", async (_label, raw) => {
    const { failed, got } = await primaryWith({ gas: raw }, { gas: 'throws' }, PLAIN);
    expect(failed).toMatchObject({ failed: { refused: false } });
    expect(got).toEqual(failed);
  });
});

describe('A2-L18 round 6: from the second RPC, it is a read of that RPC that failed', () => {
  /** The quote with the second RPC's `change`, beside the same with its `baseline`; the ordinary RPC honest. */
  async function secondWith(change: Partial<Says>, baseline: Partial<Says>) {
    mockNodes.two = true;
    mockNodes.second = { ...honest(), ...baseline };
    const failed = await quote();
    mockNodes.second = { ...honest(), ...change };
    return { failed, got: await quote() };
  }

  it.each(IMPOSSIBLE)('%s in its history (base fee or median tip): its latest block is used, as when its history throws', async (_label, raw) => {
    for (const part of ['history', 'reward'] as const) {
      const { failed, got } = await secondWith({ [part]: raw }, { history: 'throws' });
      expect(failed).toMatchObject({ quote: { market: { baseFee: GWEI } } });
      expect([part, got]).toEqual([part, failed]);
    }
  });

  it.each(IMPOSSIBLE)('%s as its tip, or as its block when it has no history: its view is left out, as when that read throws', async (_label, raw) => {
    const tip = await secondWith({ tip: raw }, { tip: 'throws' });
    expect(tip.failed).toMatchObject({ quote: { market: { baseFee: 2n * GWEI, tip: GWEI } } });
    expect(tip.got).toEqual(tip.failed);
    const block = await secondWith({ history: 'throws', block: raw }, { history: 'throws', block: 'throws' });
    expect(block.got).toEqual(block.failed);
  });

  it.each(IMPOSSIBLE)('%s as its gas: left out, as when its estimate throws', async (_label, raw) => {
    const { failed, got } = await secondWith({ gas: raw }, { gas: 'throws' });
    expect(failed).toMatchObject({ quote: { gas: 60_000n } });
    expect(got).toEqual(failed);
  });
});

describe('A2-L18 round 6: honest fees give the quote as before', () => {
  /** A call with data: 50,000 gas with 20% headroom; the tip under twice the median (at least 2 gwei on Ethereum). */
  const expected = (base: bigint) => {
    const maxFeePerGas = (base * 12n) / 10n + GWEI;
    const likely = base + GWEI < maxFeePerGas ? base + GWEI : maxFeePerGas;
    return { gas: 60_000n, maxFeePerGas, maxPriorityFeePerGas: GWEI, maxFee: 60_000n * maxFeePerGas, likelyFee: 60_000n * likely, market: { baseFee: base, tip: GWEI, tipCap: 2n * GWEI } };
  };

  it.each([
    ['0', 0n],
    ['1 gwei', GWEI],
    ['a large one', 10n ** 70n],
    ['the most a uint256 holds', maxUint256],
  ])('a base fee of %s, from one RPC and from two', async (_label, base) => {
    mockNodes.primary = { ...honest(), history: hex(base) };
    expect(await quote()).toEqual({ quote: expected(base) });
    mockNodes.two = true;
    mockNodes.second = { ...honest(), history: hex(base) };
    expect(await quote()).toEqual({ quote: expected(base) });
  });

  it('the latest block when there is no history; 0 tips; a plain send of 21,000', async () => {
    mockNodes.primary = { ...honest(), history: 'throws', block: hex(GWEI) };
    expect(await quote()).toEqual({ quote: expected(GWEI) });
    mockNodes.primary = { ...honest(), history: '0x0', reward: '0x0', tip: '0x0' };
    expect(await quote()).toMatchObject({ quote: { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, market: { baseFee: 0n, tip: 0n, tipCap: 2n * GWEI } } });
    mockNodes.primary = { ...honest(), gas: hex(21_000n) };
    expect(await quote(PLAIN)).toMatchObject({ quote: { gas: 21_000n } });
  });
});
