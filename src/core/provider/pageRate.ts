import { siteKey } from '@/core/browser/siteUrl';

/**
 * How often a site may read through the wallet (audit M13, auth-gates-rpc.md §6): per site, 10 a second, 40
 * saved up at most. eth_getLogs only with numbered blocks no more than 2,000 apart. The owner's endpoint, and a
 * public one's patience, are not for any page to spend. A site is its registrable domain (siteKey), not its exact
 * origin: another name under the same domain, or another port, does not bring a budget of its own (audit A2-L14,
 * A3-L8).
 */
const RATE = 10;
const BURST = 40;
const LOG_SPAN = 2_000n;

type Bucket = { tokens: number; at: number };
const buckets = new Map<string, Bucket>();

function logsOk(params: unknown): boolean {
  const f = Array.isArray(params) ? (params[0] as { fromBlock?: unknown; toBlock?: unknown; blockHash?: unknown } | undefined) : undefined;
  if (!f || typeof f !== 'object') return false;
  if (typeof f.blockHash === 'string') return f.fromBlock === undefined && f.toBlock === undefined;
  const num = (v: unknown) => (typeof v === 'string' && /^0x[0-9a-f]{1,16}$/i.test(v) ? BigInt(v) : null);
  const from = num(f.fromBlock);
  const to = num(f.toBlock);
  return from !== null && to !== null && to >= from && to - from <= LOG_SPAN;
}

/**
 * Whether this read may go now (and counts it). `now` in milliseconds. The same window as the page's budgets below
 * (spend): a clock set back stops no site's reads for the time it went back.
 */
export function pageRateOk(origin: string, method: string, params: unknown, now = Date.now()): boolean {
  if (method === 'eth_getLogs' && !logsOk(params)) return false;
  return spend(buckets, siteKey(origin), 1, RATE, BURST, now);
}

/**
 * How much a page may send the app (audit A2-L27), counted in the length of the message as it comes, before any of
 * it is parsed: one message 1 MiB at most; each tab 2 MiB a second, 8 MiB saved up at most. The app's own messages
 * are a few KB, a request rarely more; without this, a page in any tab could keep the app busy with what it sent.
 */
export const MAX_PAGE_MESSAGE = 1 << 20;
const BYTES_RATE = 2 << 20;
const BYTES_BURST = 8 << 20;
const byteBuckets = new Map<string, Bucket>();

/**
 * How many messages a page may send the app besides its RPC requests (audit A2-L45): its name (`meta`), the
 * site-notify calls (ethpay_*), anything else it posts. Small ones pass the byte budget by the ten thousand a second.
 * Each tab 300 a second, 1,200 saved up at most. The app asks for its name once each onLoad, and on iOS a page's own
 * pushState and replaceState come as onLoad too, so a page that moves itself on every frame as it scrolls answers once
 * a frame. The basis: an honest page sends at most about 60 a second at 60 Hz, WebKit's usual rate, so 300 is five
 * times that. If the page draws at 120 Hz, the margin is 2.5 times. RPC requests are not counted here; reads have
 * pageRateOk. The onLoads themselves are counted apart, by the same numbers (pageLoadOk).
 */
const COUNT_RATE = 300;
const COUNT_BURST = 1_200;
const countBuckets = new Map<string, Bucket>();
const loadBuckets = new Map<string, Bucket>();

/** Takes `cost` from `key`'s bucket, which fills at `rate` a second up to `burst`; false, taking nothing, if short. */
function spend(pool: Map<string, Bucket>, key: string, cost: number, rate: number, burst: number, now: number): boolean {
  const b = pool.get(key) ?? { tokens: burst, at: now };
  // A clock set back saves nothing up, and owes nothing either.
  const tokens = Math.min(burst, b.tokens + (Math.max(0, now - b.at) / 1000) * rate);
  if (tokens < cost) {
    pool.set(key, { tokens, at: now });
    return false;
  }
  pool.set(key, { tokens: tokens - cost, at: now });
  if (pool.size > 200) pool.delete(pool.keys().next().value as string);
  return true;
}

/** Whether a message of `bytes` from this tab's page may be read now (and counts it). `now` in milliseconds. */
export function pageBytesOk(tab: string, bytes: number, now = Date.now()): boolean {
  return spend(byteBuckets, tab, bytes, BYTES_RATE, BYTES_BURST, now);
}

/** Whether one more message from this tab's page that is no RPC request may be read now (and counts it). */
export function pageCountOk(tab: string, now = Date.now()): boolean {
  return spend(countBuckets, tab, 1, COUNT_RATE, COUNT_BURST, now);
}

/**
 * Whether one more onLoad of this tab's page may cost what a load costs (and counts it): its line in the recent
 * sites, written whole, and the app asking the page for its name (audit A2-L45). On iOS the library reports a page's
 * own pushState and replaceState as onLoad, and a page can also post that report itself, as often as it likes. The
 * same 300 a second and 1,200 saved up as pageCountOk, in a bucket of its own: a page that moves itself on every
 * frame at 60 Hz spends 60 a second here and 60 there (its name, answered), each a fifth of its budget (at 120 Hz,
 * two fifths).
 */
export function pageLoadOk(tab: string, now = Date.now()): boolean {
  return spend(loadBuckets, tab, 1, COUNT_RATE, COUNT_BURST, now);
}

/** For tests. */
export function resetPageRate(): void {
  buckets.clear();
  byteBuckets.clear();
  countBuckets.clear();
  loadBuckets.clear();
}
