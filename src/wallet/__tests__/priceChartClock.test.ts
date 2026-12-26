import { loadChart } from '../priceChart';

/**
 * Review of 2026-12-16, A4-WD-9: a chart is drawn up to the later of the phone's clock and the latest block's time, so a
 * phone clock set back does not drop the newest rounds as "from the future".
 */
const mockReadHistory = jest.fn();
const mockGetBlock = jest.fn();
jest.mock('@/core/extensions/priceHistory', () => ({
  ...jest.requireActual('@/core/extensions/priceHistory'),
  readHistory: (...a: unknown[]) => mockReadHistory(...a),
}));
jest.mock('../chainState', () => ({ getClient: () => ({ getBlock: mockGetBlock }) }));
jest.mock('@/store/settings', () => ({ useSetting: () => ['usd'] }));


const NOW = 1_800_000_000;
const history = { ok: true, feed: 'ethUsd', range: '1d', points: [{ at: NOW - 60, price: 300_000_000_000n }], opening: null, partial: false, stale: false, sampled: false, requests: 1 };

beforeEach(() => {
  mockReadHistory.mockReset().mockResolvedValue(history);
  mockGetBlock.mockReset();
});

it('uses the block time when the phone clock is behind', async () => {
  jest.spyOn(Date, 'now').mockReturnValue((NOW - 2 * 86_400) * 1000);
  mockGetBlock.mockResolvedValue({ timestamp: BigInt(NOW) });
  const data = await loadChart('ethUsd', '1d', 'usd');
  expect(mockReadHistory.mock.calls[0][3]).toBe(NOW);
  expect(data.status).toBe('ok');
});

it('keeps the phone clock when the block cannot be read, or is older', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
  mockGetBlock.mockRejectedValue(new Error('down'));
  await loadChart('ethUsd', '7d', 'usd');
  expect(mockReadHistory.mock.calls[0][3]).toBe(NOW);
  mockGetBlock.mockReset().mockResolvedValue({ timestamp: BigInt(NOW - 500) });
  await loadChart('ethUsd', '30d', 'usd');
  expect(mockReadHistory.mock.calls[1][3]).toBe(NOW);
});
