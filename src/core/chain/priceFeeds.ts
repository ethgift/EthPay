import { parseAbi, type Address } from 'viem';

import { groupThousands } from '@/core/tokens/amount';
import { msg, t } from '@/i18n';

/** 「表示する通貨」: what fees are also shown in. ETH is no conversion at all. */
export type DisplayCurrency = 'jpy' | 'usd' | 'eur' | 'eth';

export const DISPLAY_CURRENCIES: readonly { value: DisplayCurrency; label: string }[] = [
  { value: 'jpy', label: msg('円') },
  { value: 'usd', label: msg('ドル') },
  { value: 'eur', label: msg('ユーロ') },
  { value: 'eth', label: 'ETH' },
];

export const isDisplayCurrency = (v: unknown): v is DisplayCurrency => DISPLAY_CURRENCIES.some((c) => c.value === v);

const HOUR = 3600;
const DAY = 24 * HOUR;

export type FeedKey = 'ethUsd' | 'eurUsd' | 'jpyUsd';

export type Feed = {
  /** The feed's proxy on Ethereum mainnet. */
  address: Address;
  /** What description() answers; held to it in tests, as it was read on chain. */
  description: string;
  /** Older than this (seconds) and the answer is not used. */
  maxAge: number;
  /** The answer (8 decimals) is used only within these, so that a feed that has gone wrong is not believed. */
  min: bigint;
  max: bigint;
};

/**
 * Chainlink price feeds on Ethereum mainnet, read through the app's own mainnet RPC and a public one beside it
 * (src/wallet/prices.ts; no outside price service). Each address was checked on chain on 2026-12-11 against two
 * public RPCs: description(), decimals() = 8, latestRoundData() fresh and positive, version() = 6 and aggregator()
 * set. JPY and EUR go through USD.
 * ETH/USD moves at least hourly; the two currency feeds once a day and stop over the weekend, hence 4 days.
 * The ranges only refuse answers no real market would give (audit A2-L34): ETH $100–100,000, the euro $0.7–1.6, the
 * yen $0.004–0.02 (50 to 250 yen to the dollar). Outside them no conversion is shown until they are widened. Inside
 * them a made-up answer can still put a fee's line many times above or below the real one: what catches it is the
 * public RPC read beside the usual one (src/wallet/prices.ts, agreed: more than 5% apart, no line).
 */
export const FEEDS: Record<FeedKey, Feed> = {
  ethUsd: { address: '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419', description: 'ETH / USD', maxAge: 3 * HOUR, min: 100n * 10n ** 8n, max: 100_000n * 10n ** 8n },
  eurUsd: { address: '0xb49f677943BC038e9857d61E7d053CaA2C1734C1', description: 'EUR / USD', maxAge: 4 * DAY, min: 70_000_000n, max: 160_000_000n },
  jpyUsd: { address: '0xBcE206caE7f0ec07b545EddE332A47C2F75bbeb3', description: 'JPY / USD', maxAge: 4 * DAY, min: 400_000n, max: 2_000_000n },
};

export const FEED_DECIMALS = 8;
const ONE = 10n ** BigInt(FEED_DECIMALS);

export const feedAbi = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
]);

export type RoundData = readonly [bigint, bigint, bigint, bigint, bigint];

/**
 * The answer of a feed's latestRoundData when it may be used: positive, inside the feed's range, given in its own
 * round (not carried over from an earlier one, audit A2-L34), updated no later than a minute past `now` and no longer
 * ago than the feed's limit. Otherwise null (no conversion is shown).
 */
export function usable(feed: Feed, round: RoundData | null | undefined, now: number): bigint | null {
  if (!round) return null;
  const [roundId, answer, , updatedAt, answeredInRound] = round;
  if (typeof answer !== 'bigint' || typeof updatedAt !== 'bigint') return null;
  if (typeof roundId === 'bigint' && typeof answeredInRound === 'bigint' && answeredInRound < roundId) return null;
  if (answer <= 0n || answer < feed.min || answer > feed.max) return null;
  const at = Number(updatedAt);
  if (!Number.isFinite(at) || at <= 0 || at > now + 60 || now - at > feed.maxAge) return null;
  return answer;
}

/** The prices that may be used now (8 decimals, in US dollars); null for one that may not. */
export type Prices = { ethUsd: bigint | null; eurUsd: bigint | null; jpyUsd: bigint | null };

/** What `wei` of ETH comes to in `currency`, in units of 1e-8; null when it cannot be told (or for ETH). */
export function convert(wei: bigint, currency: DisplayCurrency, p: Prices): bigint | null {
  if (currency === 'eth' || p.ethUsd === null || wei < 0n) return null;
  const usd = (wei * p.ethUsd) / 10n ** 18n;
  if (currency === 'usd') return usd;
  const per = currency === 'eur' ? p.eurUsd : p.jpyUsd;
  return per === null ? null : (usd * ONE) / per;
}

/** 「約 … 円」 in each currency: a whole sentence each, so another language can put the unit where it goes. */
function about(amount: string, currency: Exclude<DisplayCurrency, 'eth'>): string {
  if (currency === 'jpy') return t('約 {amount} 円', { amount });
  if (currency === 'usd') return t('約 {amount} ドル', { amount });
  return t('約 {amount} ユーロ', { amount });
}

/** A whole number grouped by threes as the app's other amounts are in its language: "’" where "," is the decimal mark (audit A3-L10). */
function commas(n: number): string {
  return groupThousands(String(Math.round(n)));
}

function significant(n: number, figures: number): string {
  const digits = Math.max(0, figures - 1 - Math.floor(Math.log10(n)));
  return n.toFixed(Math.min(8, digits)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** 「約 25 円」, 「約 1.59 ドル」, 「約 0.031 円」; below the smallest step 「0.01 円未満」. */
export function fiatText(value: bigint, currency: Exclude<DisplayCurrency, 'eth'>): string {
  const n = Number(value) / Number(ONE);
  if (currency === 'jpy') {
    if (n >= 10) return about(commas(n), currency);
    if (n >= 1) return about(n.toFixed(1).replace(/\.0$/, ''), currency);
    if (n >= 0.01) return about(significant(n, 2), currency);
    return t('0.01 円未満');
  }
  if (n >= 100) return about(commas(n), currency);
  if (n >= 1) return about(n.toFixed(2), currency);
  if (n >= 0.0001) return about(significant(n, 2), currency);
  return currency === 'usd' ? t('0.0001 ドル未満') : t('0.0001 ユーロ未満');
}
