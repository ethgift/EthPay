import { setLanguage } from '@/i18n';
import { decodeSetting } from '@/store/settings/schema';

import { convert, FEED_DECIMALS, FEEDS, fiatText, usable, type Prices, type RoundData } from '../priceFeeds';

const NOW = 1_796_979_323;
const round = (answer: bigint, updatedAt: number): RoundData => [1n, answer, BigInt(updatedAt), BigInt(updatedAt), 1n];

describe('the feeds', () => {
  it('are the three addresses checked on chain, each with its description', () => {
    expect(FEEDS.ethUsd).toMatchObject({ address: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', description: 'ETH / USD' });
    expect(FEEDS.eurUsd).toMatchObject({ address: '0xb49f677943BC038e9857d61E7d053CaA2C1734C1', description: 'EUR / USD' });
    expect(FEEDS.jpyUsd).toMatchObject({ address: '0xBcE206caE7f0ec07b545EddE332A47C2F75bbeb3', description: 'JPY / USD' });
  });
});

describe('usable: only a fresh, positive answer within the feed’s range', () => {
  it('takes a fresh answer', () => {
    expect(usable(FEEDS.ethUsd, round(144_626_733_827n, NOW - 22 * 60), NOW)).toBe(144_626_733_827n);
    expect(usable(FEEDS.jpyUsd, round(620_562n, NOW - 44 * 60), NOW)).toBe(620_562n);
  });

  it('refuses one that is old: ETH/USD past 3 hours, a currency past 4 days (over a weekend is fine)', () => {
    expect(usable(FEEDS.ethUsd, round(2000n * 10n ** 8n, NOW - 3 * 3600 - 1), NOW)).toBeNull();
    expect(usable(FEEDS.eurUsd, round(108_000_000n, NOW - 3 * 86400), NOW)).toBe(108_000_000n);
    expect(usable(FEEDS.eurUsd, round(108_000_000n, NOW - 4 * 86400 - 1), NOW)).toBeNull();
  });

  it('refuses zero, a negative answer, one out of range, one from the future, and none at all', () => {
    expect(usable(FEEDS.ethUsd, round(0n, NOW), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, round(-1n, NOW), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, round(5n * 10n ** 8n, NOW), NOW)).toBeNull();
    expect(usable(FEEDS.jpyUsd, round(108_000_000n, NOW), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, round(2000n * 10n ** 8n, NOW + 3600), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, round(2000n * 10n ** 8n, 0), NOW)).toBeNull();
    expect(usable(FEEDS.ethUsd, null, NOW)).toBeNull();
  });
});

describe('convert and fiatText', () => {
  // $2,000 an ETH, ¥1 = $0.0065, €1 = $1.08.
  const p: Prices = { ethUsd: 2000n * 10n ** 8n, jpyUsd: 650_000n, eurUsd: 108_000_000n };
  const fee = 1_100_000_000_000_000n; // 0.0011 ETH

  it('dollars from ETH/USD; yen and euros through dollars', () => {
    expect(fiatText(convert(fee, 'usd', p)!, 'usd')).toBe('約 2.20 ドル');
    expect(fiatText(convert(fee, 'jpy', p)!, 'jpy')).toBe('約 338 円');
    expect(fiatText(convert(fee, 'eur', p)!, 'eur')).toBe('約 2.04 ユーロ');
  });

  it('nothing for ETH, nor without the prices it needs', () => {
    expect(convert(fee, 'eth', p)).toBeNull();
    expect(convert(fee, 'jpy', { ...p, ethUsd: null })).toBeNull();
    expect(convert(fee, 'jpy', { ...p, jpyUsd: null })).toBeNull();
    expect(convert(fee, 'usd', { ...p, jpyUsd: null, eurUsd: null })).not.toBeNull();
  });

  it('small and large amounts', () => {
    const yen = (n: number) => fiatText(BigInt(Math.round(n * 1e8)), 'jpy');
    expect(yen(25.4)).toBe('約 25 円');
    expect(yen(12_345.6)).toBe('約 12,346 円');
    expect(yen(2.46)).toBe('約 2.5 円');
    expect(yen(0.031)).toBe('約 0.031 円');
    expect(yen(0.004)).toBe('0.01 円未満');
    const usd = (n: number) => fiatText(BigInt(Math.round(n * 1e8)), 'usd');
    expect(usd(1234.5)).toBe('約 1,235 ドル');
    expect(usd(0.5)).toBe('約 0.5 ドル');
    expect(usd(0.00002)).toBe('0.0001 ドル未満');
  });
});

describe('the setting', () => {
  it('円 by default; a stored value that is not one of the four is not taken', () => {
    expect(decodeSetting('displayCurrency', null)).toBe('jpy');
    expect(decodeSetting('displayCurrency', JSON.stringify('eur'))).toBe('eur');
    expect(decodeSetting('displayCurrency', JSON.stringify('btc'))).toBe('jpy');
  });

  it('per-network fee ratios: a map of known networks to numbers, nothing else', () => {
    expect(decodeSetting('feeRatios', JSON.stringify({ ethereum: 1.5, 'custom:10': 0.8 }))).toEqual({ ethereum: 1.5, 'custom:10': 0.8 });
    expect(decodeSetting('feeRatios', JSON.stringify({ ethereum: '1.5' }))).toEqual({});
    expect(decodeSetting('feeRatios', JSON.stringify({ mars: 1 }))).toEqual({});
    expect(decodeSetting('feeRatios', JSON.stringify([1]))).toEqual({});
  });
});

describe('A3-L10 the fee in the display currency groups thousands as the app does in that language', () => {
  const ONE = 10n ** BigInt(FEED_DECIMALS);
  afterEach(() => setLanguage('ja'));

  it.each([
    ['de', 'ca. 1’234 Yen', 'ca. 12’345 Euro'],
    ['fr', 'env. 1’234 ¥', 'env. 12’345 €'],
    ['it', 'ca. 1’234 yen', 'ca. 12’345 euro'],
  ] as const)('%s: "’", never "," (the decimal mark there)', (lang, yen, eur) => {
    setLanguage(lang);
    expect(fiatText(1234n * ONE, 'jpy')).toBe(yen);
    expect(fiatText(12345n * ONE, 'eur')).toBe(eur);
  });

  it('Japanese and English: "," as before', () => {
    expect(fiatText(1234n * ONE, 'jpy')).toBe('約 1,234 円');
    setLanguage('en');
    expect(fiatText(1234567n * ONE, 'usd')).toMatch(/1,234,567/);
  });
});
