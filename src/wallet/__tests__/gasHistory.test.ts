import type { ChainClient } from '@/core/chain/client';
import { coverage, DAY, HOUR, priceKind } from '@/core/chain/gasStats';
import { NETWORKS } from '@/core/chain/networks';

import { blockAt, fillStep, missingHours, parseGasHistory, resetGasHistory } from '../gasHistory';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});

const NOW = 1_796_979_323;
const BLOCK = 12;
const GWEI = 10n ** 9n;

/** A chain of one block every 12 s since `genesis`, its base fee rising and falling with the hour of day. */
function fakeClient(opts: { genesis: number; feeHistory?: boolean; fail?: boolean }) {
  const head = Math.floor((NOW - opts.genesis) / BLOCK);
  const reads: bigint[] = [];
  const blockOf = (n: number) => ({ number: BigInt(n), timestamp: BigInt(opts.genesis + n * BLOCK), baseFeePerGas: (BigInt(n % 300) + 1n) * GWEI });
  const client = {
    getBlock: async (p: { blockTag?: string; blockNumber?: bigint }) => {
      if (p.blockTag === 'latest') return blockOf(head);
      if (opts.fail) throw new Error('down');
      reads.push(p.blockNumber!);
      return blockOf(Number(p.blockNumber));
    },
    getFeeHistory: async () => {
      if (!opts.feeHistory) throw new Error('method eth_feeHistory not here');
      return { reward: [[GWEI / 10n]], baseFeePerGas: [], gasUsedRatio: [], oldestBlock: 0n };
    },
  };
  return { client: client as unknown as ChainClient, reads, head };
}

const ethereum = NETWORKS.ethereum;
const stored = () => parseGasHistory(jest.requireMock('../appDriver').appDriver().get('gasHistory.v1.ethereum'), 1, NOW);

beforeEach(() => {
  resetGasHistory();
  jest.requireMock('../appDriver').__fresh();
});

describe('reading 30 days of gas prices a little at a time', () => {
  it('newest hours first, ten blocks a step, until the 30 days are whole', async () => {
    const { client, reads } = fakeClient({ genesis: NOW - 400 * DAY, feeHistory: true });
    const tried = new Map<number, number>();
    expect(await fillStep(ethereum, client, tried)).toBe(true);
    const first = stored().samples;
    expect(first).toHaveLength(10);
    // The last ten whole hours before now.
    expect(Math.min(...first.map((s) => s.t))).toBeGreaterThan(NOW - 11 * HOUR);
    // One block back for the pace, and ten samples.
    expect(reads).toHaveLength(11);
    let steps = 1;
    while (await fillStep(ethereum, client, tried)) steps += 1;
    const all = stored().samples;
    expect(all.length).toBeGreaterThanOrEqual(710);
    expect(coverage(all, NOW).ready).toBe(true);
    expect(priceKind(all)).toBe('full');
    expect(all.every((s) => s.tip === 1e8)).toBe(true);
    expect(steps).toBeLessThan(80);
    // At most ten blocks a step after the first.
    expect(reads.length).toBeLessThanOrEqual(11 + 10 * steps);
  });

  it('a chain younger than 30 days: read to its first block, then it stops', async () => {
    const { client } = fakeClient({ genesis: NOW - 3 * DAY, feeHistory: false });
    const tried = new Map<number, number>();
    let steps = 0;
    while (await fillStep(ethereum, client, tried)) steps += 1;
    const s = stored();
    // Its first block, to within the hour.
    expect(s.start).toBeGreaterThanOrEqual(NOW - 3 * DAY);
    expect(s.start).toBeLessThanOrEqual(NOW - 3 * DAY + HOUR);
    expect(s.samples.length).toBeGreaterThanOrEqual(70);
    expect(s.samples.length).toBeLessThanOrEqual(72);
    expect(priceKind(s.samples)).toBe('base');
    expect(steps).toBeLessThan(10);
    expect(missingHours(s, NOW, new Map())).toEqual([]);
  });

  it('every block read fails: the step throws (and nothing is written)', async () => {
    const { client } = fakeClient({ genesis: NOW - 400 * DAY, fail: true });
    await expect(fillStep(ethereum, client, new Map())).rejects.toThrow();
    expect(stored().samples).toEqual([]);
  });
});

describe('blockAt', () => {
  it('between two known blocks in proportion; past them at the pace of the nearest two; never below 0', () => {
    const anchors = [
      { n: 1000, t: 10_000 },
      { n: 2000, t: 22_000 },
    ];
    expect(blockAt(16_000, anchors)).toBe(1500);
    expect(blockAt(4_000, anchors)).toBe(500);
    expect(blockAt(28_000, anchors)).toBe(2500);
    expect(blockAt(-100_000, anchors)).toBe(0);
  });
});

describe('parseGasHistory: what was kept on the phone is checked again', () => {
  it('drops broken, negative, absurd, out-of-window and same-hour samples, and another chain’s history', () => {
    const good = { t: NOW - 2 * HOUR, n: 10, base: 5e9, tip: 1e8 };
    const raw = JSON.stringify({
      chain: 1,
      samples: [
        good,
        { ...good, t: good.t + 60, n: 11 },
        { t: NOW - HOUR, n: 12, base: -1, tip: null },
        { t: NOW - HOUR, n: 12, base: 1e30, tip: null },
        { t: NOW - HOUR, n: 12, base: '5', tip: null },
        { t: NOW - 40 * DAY, n: 1, base: 5e9, tip: null },
        { t: NOW + 5 * DAY, n: 99, base: 5e9, tip: null },
        { t: NOW - 3 * HOUR, n: 9, base: 4e9, tip: 'x' },
        null,
        { t: NOW - 4 * HOUR, n: 8, base: 3e9, tip: null },
      ],
      start: 'soon',
    });
    const s = parseGasHistory(raw, 1, NOW);
    expect(s.samples).toEqual([{ t: NOW - 4 * HOUR, n: 8, base: 3e9, tip: null }, good]);
    expect(s.start).toBeUndefined();
    expect(parseGasHistory(raw, 8453, NOW).samples).toEqual([]);
    expect(parseGasHistory('{not json', 1, NOW)).toEqual({ chain: 1, samples: [] });
  });
});
