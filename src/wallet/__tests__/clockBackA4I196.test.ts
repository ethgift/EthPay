/**
 * Audit A4-I196 (C382) and A4-I197 (C383): the phone's clock is set back while the app stays open. A "not again so
 * soon" that counted a time still ahead as "just now" kept the prices unread, and an allowed site's notices unshown,
 * for as long as the clock had gone back.
 */
import type { Address } from 'viem';

import { FEEDS } from '@/core/chain/priceFeeds';

import { pricesNow, resetPrices } from '../prices';
import { currentSiteNotices, pushSiteNotice, resetSiteNotice, SITE_NOTICE_EVERY } from '../siteNotice';

const mockRead = jest.fn();
jest.mock('../chainState', () => ({
  getClient: () => ({ getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }), readContract: mockRead }),
}));
jest.mock('../opinions', () => ({ publicOpinions: () => [] }));

const HOUR = 3_600_000;
const NOW = 1_796_979_323_000;
/** What the feeds say of an ETH, in dollars. */
let usd = 2000n;

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  resetPrices();
  resetSiteNotice();
  usd = 2000n;
  mockRead.mockReset().mockImplementation(async ({ address }: { address: Address }) => {
    const at = BigInt(Math.floor(Date.now() / 1000) - 60);
    const answer = address === FEEDS.ethUsd.address ? usd * 10n ** 8n : address === FEEDS.eurUsd.address ? 108_000_000n : 650_000n;
    return [1n, answer, at, at, 1n];
  });
});
afterEach(() => jest.useRealTimers());

it('A4-I196: the prices are read again after the clock went back, and not twice within ten minutes', async () => {
  expect((await pricesNow()).ethUsd).toBe(2000n * 10n ** 8n);
  usd = 4000n;
  jest.setSystemTime(NOW + 9 * 60_000);
  expect((await pricesNow()).ethUsd).toBe(2000n * 10n ** 8n);
  // Five hours back, and an hour goes by.
  jest.setSystemTime(NOW - 4 * HOUR);
  expect((await pricesNow()).ethUsd).toBe(4000n * 10n ** 8n);
});

it("A4-I197: an allowed site's notice is shown after the clock went back, and still not twice within 1.5 seconds", () => {
  const from = (title: string) => ({ origin: 'https://a.example', url: 'https://a.example/', tab: 't1', title, body: '' });
  expect(pushSiteNotice(from('one'), NOW)).toBe(true);
  expect(pushSiteNotice(from('two'), NOW + SITE_NOTICE_EVERY - 1)).toBe(false);
  expect(pushSiteNotice(from('three'), NOW - 2 * HOUR)).toBe(true);
  expect(currentSiteNotices().map((n) => n.title)).toEqual(['three']);
  expect(pushSiteNotice(from('four'), NOW - 2 * HOUR + 1)).toBe(false);
});
