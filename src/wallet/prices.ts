import { useEffect, useSyncExternalStore } from 'react';

import type { ChainClient } from '@/core/chain/client';
import { NETWORKS, type Network } from '@/core/chain/networks';
import { convert, feedAbi, FEEDS, fiatText, usable, type DisplayCurrency, type FeedKey, type Prices, type RoundData } from '@/core/chain/priceFeeds';
import { useSetting } from '@/store/settings';

import { getClient } from './chainState';
import { publicOpinions } from './opinions';

/** Prices are read again after this long (ms), and not sooner after a failure. */
const TTL_MS = 10 * 60_000;
/** How long the public RPC's prices are waited for before the usual client's are used alone, as before (audit A2-L34). */
const SECOND_WAIT_MS = 1_500;

/** `p`, or null when it fails or has not settled within `ms` (a copy of feeQuote's). */
const within = <T,>(ms: number, p: Promise<T>): Promise<T | null> =>
  new Promise((resolve) => {
    const id = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      () => {
        clearTimeout(id);
        resolve(null);
      },
    );
  });

/**
 * Chains whose fee is paid in ETH itself, for a network the owner added: only these well-known ones, and only
 * when its coin is named ETH (an owner's network named ETH on another chain id is not converted).
 * Ethereum, OP Mainnet, Base, Arbitrum One, Linea, Scroll.
 */
const ETH_FEE_CHAINS = new Set([1, 10, 8453, 42161, 59144, 534352]);

/**
 * Whether fees on `network` may be shown in the display currency: Ethereum and Base, and an added network on one
 * of the chains above. Never a test network (its coin is worth nothing) and never Polygon (its fee coin is not ETH).
 */
export function convertible(network: Network): boolean {
  if (network.testnet) return false;
  if (network.id === 'ethereum' || network.id === 'base') return true;
  if (!network.id.startsWith('custom:')) return false;
  return network.chain.nativeCurrency.symbol === 'ETH' && network.chain.nativeCurrency.decimals === 18 && ETH_FEE_CHAINS.has(network.chain.id);
}

/**
 * Reads the three feeds and the latest block through `client` (Ethereum mainnet) and keeps what may be used.
 * Freshness is told against the later of the block's time and the phone's clock, so that neither an RPC that has
 * fallen behind nor a phone clock that is behind makes an old answer look new.
 */
export async function readPricesWith(client: ChainClient, phoneNow: number = Math.floor(Date.now() / 1000)): Promise<Prices> {
  const keys = Object.keys(FEEDS) as FeedKey[];
  const [block, ...rounds] = await Promise.all([
    client.getBlock({ blockTag: 'latest' }).catch(() => null),
    ...keys.map((k) =>
      client
        .readContract({ address: FEEDS[k].address, abi: feedAbi, functionName: 'latestRoundData' })
        .then((r) => r as RoundData)
        .catch(() => null),
    ),
  ]);
  const now = Math.max(phoneNow, block ? Number(block.timestamp) : 0);
  const out: Prices = { ethUsd: null, eurUsd: null, jpyUsd: null };
  keys.forEach((k, i) => {
    out[k] = usable(FEEDS[k], rounds[i], now);
  });
  return out;
}

/**
 * `p`, less each price that `q` puts more than 5% (of the lower) away from it: one RPC that makes a price up no longer
 * sets the line under a fee, it can only take it away, as a stale feed does (audit A2-L34). Where either has no price,
 * `p`'s stands, so `q` alone never sets one.
 */
export function agreed(p: Prices, q: Prices): Prices {
  const out: Prices = { ...p };
  for (const k of Object.keys(FEEDS) as FeedKey[]) {
    const a = p[k];
    const b = q[k];
    if (a === null || b === null) continue;
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    if ((hi - lo) * 100n > lo * 5n) out[k] = null;
  }
  return out;
}

/**
 * The prices `usual` (the wallet's mainnet client) reads, each checked against `second`, a public RPC independent of
 * it (audit A2-L34, A2-L3): one server's answer is not taken alone, as for fees. Both are read side by side, not one
 * after the other; `second` is waited for SECOND_WAIT_MS at most, and when it gives nothing by then (down, slow, or
 * none), `usual`'s prices are used alone, as before.
 */
export async function readPricesBoth(usual: ChainClient, second: ChainClient | null, phoneNow?: number): Promise<Prices> {
  const mine = readPricesWith(usual, phoneNow);
  // `second` is asked a microtask later, so still side by side; not when the usual read has failed at once (a client
  // that cannot ask at all): there is nothing to check then, and nothing is left waiting on `second`.
  let failed = false;
  mine.catch(() => {
    failed = true;
  });
  const other = Promise.resolve().then(() => (second && !failed ? within(SECOND_WAIT_MS, readPricesWith(second, phoneNow)) : null));
  const p = await mine;
  if (p.ethUsd === null && p.eurUsd === null && p.jpyUsd === null) return p;
  const q = await other;
  return q ? agreed(p, q) : p;
}

const NONE: Prices = { ethUsd: null, eurUsd: null, jpyUsd: null };
let current: Prices = NONE;
let readAt = 0;
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function refresh(): void {
  // Either way round: a phone's clock set back would keep the old prices until it catches up (audit A4-I196).
  if (reading || Math.abs(Date.now() - readAt) < TTL_MS) return;
  readAt = Date.now();
  reading = Promise.resolve()
    // The usual client and rpcs[1], side by side (audit A2-L34).
    .then(() => readPricesBoth(getClient('ethereum'), publicOpinions(NETWORKS.ethereum)[0] ?? null))
    .catch(() => NONE)
    .then((p) => {
      current = p;
      for (const l of listeners) l();
    })
    .finally(() => {
      reading = null;
    });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => current;

/**
 * What an amount of `network`'s coin comes to in the owner's display currency (「約 25 円」), or null: when the
 * display currency is ETH, the network is not convertible, or the prices are not known or not fresh.
 * Fees only.
 */
export function useFiatFee(network: Network): (wei: bigint) => string | null {
  const [currency] = useSetting('displayCurrency');
  const prices = useSyncExternalStore(subscribe, snapshot, snapshot);
  const on = currency !== 'eth' && convertible(network);
  useEffect(() => {
    if (on) refresh();
  }, [on]);
  return (wei) => (on ? fiatOf(wei, currency, prices) : null);
}

export function fiatOf(wei: bigint, currency: DisplayCurrency, prices: Prices): string | null {
  if (currency === 'eth') return null;
  const v = convert(wei, currency, prices);
  return v === null ? null : fiatText(v, currency);
}

/** For tests: forget the prices read. */
export function resetPrices(): void {
  current = NONE;
  readAt = 0;
  reading = null;
}

/** The prices read, as they stand (read again when old): for the register's fee cap, which is compared in its own currency. */
export function usePrices(): Prices {
  const prices = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    refresh();
  }, []);
  return prices;
}

/** The prices read, as they stand now, reading them again first when they are old (waits for that read). */
export async function pricesNow(): Promise<Prices> {
  refresh();
  if (reading) await reading;
  return current;
}
