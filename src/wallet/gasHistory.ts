import { useEffect, useSyncExternalStore } from 'react';

import type { ChainClient } from '@/core/chain/client';
import { DAY, HOUR, slotOf, WINDOW_DAYS, type GasSample } from '@/core/chain/gasStats';
import type { Network, NetworkId } from '@/core/chain/networks';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';
import { getClient } from './chainState';
import { publicOpinions } from './opinions';

/**
 * The gas price of the last 30 days for the fee sheet's meter (core/chain/gasStats.ts): one block an hour, read from
 * the network itself (its base fee, and the median tip paid in it from eth_feeHistory), kept on the phone per network
 * and topped up as time goes on. Nothing from outside services. On a built-in network each block is read through a
 * second, public RPC as well, and kept only when the two agree (audit A2-L52): while the second answers, one RPC cannot
 * make up the month. Only while it does not answer at all are the usual RPC's reads kept on their own, as before.
 *
 * Read a little at a time (BATCH blocks every STEP_MS, newest hours first) so that a public RPC is not hammered, and
 * only while something on screen wants it (useGasHistory) and the app has allowed it (startGasHistory; the app does
 * at its root, tests do not).
 */

/** Blocks read per step, and the pause between steps. */
const BATCH = 10;
const STEP_MS = 2_000;
/** While the history is whole, how often a new hour is looked for. */
const TOP_UP_MS = 10 * 60_000;
/** After a failed step: waited longer each time, and given up (until wanted again) after a few. */
const RETRY_MS = 30_000;
const MAX_FAILS = 3;
/** An hour whose block could not be placed in it is tried this often at most (in one run). */
const MAX_TRIES = 2;
/** What is kept: a day beyond the window. */
const KEEP_DAYS = WINDOW_DAYS + 1;
/** Prices beyond this (10,000,000 gwei) are not taken as real. */
const MAX_WEI = 1e16;
/**
 * The second RPC's reads (audit A2-L52) go to it in JSON-RPC batches of this many at most: a step's 20 in 7 requests,
 * which Android (5 requests at once to one host) sends in two rounds, not four (its newest block goes before them, in a
 * request of its own). dRPC's free endpoints (rpcs[1] of Ethereum) refuse a batch of more than 3, and every block of a
 * refused batch would go unconfirmed.
 */
const CHECK_BATCH = 3;

type Stored = {
  /** The chain the samples are of (a network removed and added again with another chain is read anew). */
  chain: number;
  samples: GasSample[];
  /** The chain has no blocks before this time (it is younger than 30 days, like a local chain). */
  start?: number;
};

const okNumber = (v: unknown, maxValue: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= maxValue;

/**
 * Reads what was kept, taking only well-formed samples (anything in the phone's database may have been changed):
 * finite, not negative, not absurd, within the kept days, one per hour. Another chain's history is dropped.
 */
export function parseGasHistory(raw: string | null, chain: number, now: number): Stored {
  const empty: Stored = { chain, samples: [] };
  let v: unknown;
  try {
    v = raw ? JSON.parse(raw) : null;
  } catch {
    return empty;
  }
  if (!v || typeof v !== 'object') return empty;
  const o = v as { chain?: unknown; samples?: unknown; start?: unknown };
  if (o.chain !== chain || !Array.isArray(o.samples)) return empty;
  const from = now - KEEP_DAYS * DAY;
  const seen = new Set<number>();
  const samples: GasSample[] = [];
  for (const s of o.samples.slice(0, 2000)) {
    if (!s || typeof s !== 'object') continue;
    const { t, n, base, tip } = s as Record<string, unknown>;
    if (!okNumber(t, now + DAY) || t < from || !okNumber(n, Number.MAX_SAFE_INTEGER) || !okNumber(base, MAX_WEI)) continue;
    if (tip !== null && !okNumber(tip, MAX_WEI)) continue;
    if (!Number.isInteger(t) || !Number.isInteger(n) || seen.has(slotOf(t))) continue;
    seen.add(slotOf(t));
    samples.push({ t, n, base, tip: tip as number | null });
  }
  samples.sort((a, b) => a.t - b.t);
  return { chain, samples, ...(okNumber(o.start, now + DAY) ? { start: o.start } : null) };
}

const stores = new Map<string, JsonStore<Stored>>();

function storeFor(network: Network): JsonStore<Stored> {
  const key = `${network.id}|${network.chain.id}`;
  let s = stores.get(key);
  if (!s) {
    s = createJsonStore(appDriver(), `gasHistory.v1.${network.id}`, (raw) => parseGasHistory(raw, network.chain.id, Math.floor(Date.now() / 1000)));
    stores.set(key, s);
  }
  return s;
}

/** A block whose number and time are known: estimates of where an hour's block is are drawn from these. */
type Anchor = { n: number; t: number };

/**
 * The block number that was current at time `t`, from the known blocks around it (between two: in proportion; past
 * the oldest or newest: at the pace of the two nearest). Never below 0.
 */
export function blockAt(t: number, anchors: readonly Anchor[]): number {
  const list = [...anchors].sort((a, b) => a.t - b.t);
  if (list.length === 1) return list[0].n;
  let i = list.findIndex((a) => a.t >= t);
  if (i <= 0) i = i === 0 ? 1 : list.length - 1;
  const a = list[i - 1];
  const b = list[i];
  const pace = b.t > a.t ? (b.n - a.n) / (b.t - a.t) : 0;
  return Math.max(0, Math.round(a.n + (t - a.t) * pace));
}

/** The hours (by their middle time) still missing in the window, newest first. */
export function missingHours(stored: Stored, now: number, tried: ReadonlyMap<number, number>): number[] {
  const have = new Set(stored.samples.map((s) => slotOf(s.t)));
  const last = slotOf(now) - 1;
  const first = slotOf(now - WINDOW_DAYS * DAY) + 1;
  const out: number[] = [];
  for (let h = last; h >= first; h--) {
    const mid = h * HOUR + HOUR / 2;
    if (stored.start !== undefined && mid < stored.start) break;
    if (!have.has(h) && (tried.get(h) ?? 0) < MAX_TRIES) out.push(mid);
  }
  return out;
}

/** Reads one block's sample: its time, base fee, and the median tip paid in it (null when the RPC would not say). */
async function sampleAt(client: ChainClient, n: number): Promise<GasSample | null> {
  const [block, history] = await Promise.all([
    client.getBlock({ blockNumber: BigInt(n) }),
    client.getFeeHistory({ blockCount: 1, blockNumber: BigInt(n), rewardPercentiles: [50] }).catch(() => null),
  ]);
  if (block.baseFeePerGas === null || block.baseFeePerGas === undefined) return null;
  const tip = history?.reward?.[0]?.[0];
  const base = Number(block.baseFeePerGas);
  const paid = typeof tip === 'bigint' ? Number(tip) : null;
  if (!okNumber(base, MAX_WEI) || (paid !== null && !okNumber(paid, MAX_WEI))) return null;
  return { t: Number(block.timestamp), n: Number(block.number), base, tip: paid };
}

/**
 * What is kept of one block (audit A2-L52): the usual client's look `mine`, when the second RPC's look `theirs` at the
 * same block gives the same number, time and base fee (the chain's own data, alike from every honest RPC). Nothing when
 * they differ, and nothing when the second gave no such block (not found, no base fee, an error) while it answers this
 * step (`up`): the usual RPC picks which blocks it is asked for, and could pick ones it has not got, past the real head
 * or before London (review of c8d8a25). `mine` as it is only while the second does not answer at all. The tip is each
 * RPC's own reckoning from the block's transactions (eth_feeHistory), so two honest ones may differ: the lower is kept,
 * as for fees (feeGuard), and the block is never dropped for a difference. A block the second gave no tip for is not
 * kept while it gave tips for others in the step (`tips`); the usual tip stands alone only when it gave none.
 */
function agreed(mine: GasSample | null, theirs: GasSample | null, up: boolean, tips: boolean): GasSample | null {
  if (!mine) return null;
  if (!theirs) return up ? null : mine;
  if (theirs.n !== mine.n || theirs.t !== mine.t || theirs.base !== mine.base) return null;
  if (mine.tip === null) return mine;
  if (theirs.tip === null) return tips ? null : mine;
  return { ...mine, tip: Math.min(mine.tip, theirs.tip) };
}

/**
 * One step: the newest hours still missing (up to BATCH), each read from the block estimated to be in it. Returns
 * whether hours are still missing. A block that lands in an hour already held is dropped; its hour is tried again
 * (MAX_TRIES), from better anchors. With `check`, each block is read through it too, side by side, and kept only when
 * the two agree (audit A2-L52, agreed): one they disagree on, or one `check` does not give while it answers this step,
 * is dropped the same way. `check` is waited for in full, however soon `client` answers (its own client gives up after
 * 8 s). Only when it does not answer at all, not even with its newest block, is a block kept on `client`'s word.
 */
export async function fillStep(network: Network, client: ChainClient, tried: Map<number, number>, check: ChainClient | null = null): Promise<boolean> {
  const store = storeFor(network);
  // Whether `check` answers at all this step: its own newest block, asked as the step starts, beside the usual client's
  // and before any block is asked of it (so in a request of its own). The usual RPC picks the blocks asked of `check`
  // below, from its newest block and its anchors, but not this (review of c8d8a25).
  const up = check ? check.getBlockNumber({ cacheTime: 0 }).then(() => true, () => false) : Promise.resolve(false);
  const latest = await client.getBlock({ blockTag: 'latest' });
  const now = Number(latest.timestamp);
  const head: Anchor = { n: Number(latest.number), t: now };
  let stored = store.get();
  const wanted = missingHours(stored, now, tried).slice(0, BATCH);
  if (!wanted.length) return false;
  const anchors: Anchor[] = [head, ...stored.samples.map((s) => ({ n: s.n, t: s.t }))];
  if (anchors.length < 2) {
    // A first look: a block well back gives the pace of the chain.
    const back = await client.getBlock({ blockNumber: BigInt(Math.max(0, head.n - 50_000)) });
    anchors.push({ n: Number(back.number), t: Number(back.timestamp) });
  }
  const genesis = anchors.reduce((a, b) => (a.n <= b.n ? a : b));
  const targets: { mid: number; n: number }[] = [];
  let start = stored.start;
  for (const mid of wanted) {
    const n = blockAt(mid, anchors);
    tried.set(slotOf(mid), (tried.get(slotOf(mid)) ?? 0) + 1);
    // Before the first block: the chain is younger than this hour (block 0's time, when it is one of the anchors).
    if (n <= 0 || (genesis.n === 0 && mid < genesis.t)) {
      start = Math.max(start ?? 0, genesis.n === 0 ? genesis.t : mid + HOUR / 2);
      continue;
    }
    targets.push({ mid, n: Math.min(n, head.n) });
  }
  // The second look starts with the first, so a step takes as long as the slower of the two (audit A2-L52). It is not
  // cut short once the first is in: an RPC that makes its blocks up can answer at once, and the second, slower (on
  // Android its requests go 5 at a time), would then leave them unchecked.
  const theirs = check ? targets.map((x) => sampleAt(check, x.n).catch(() => null)) : [];
  const got = await Promise.all(targets.map((x) => sampleAt(client, x.n).catch(() => null)));
  const seen = await Promise.all(theirs);
  const answers = await up;
  // Whether `check`'s eth_feeHistory works this step: it gave a tip for some block.
  const tips = seen.some((s) => s !== null && s.tip !== null);
  stored = store.get();
  const have = new Set(stored.samples.map((s) => slotOf(s.t)));
  const add: GasSample[] = [];
  for (const s of got.map((mine, i) => agreed(mine, seen[i] ?? null, answers, tips))) {
    if (!s || have.has(slotOf(s.t)) || s.t > now) continue;
    have.add(slotOf(s.t));
    add.push(s);
  }
  if (!add.length && targets.length && got.every((s) => s === null)) throw new Error('No block could be read.');
  const keep = stored.samples.filter((s) => s.t > now - KEEP_DAYS * DAY);
  // Forgotten while this step was reading (the network removed, forgetGasHistory): not written back.
  if (stores.get(`${network.id}|${network.chain.id}`) !== store) return false;
  store.update(() => ({ chain: network.chain.id, samples: [...keep, ...add].sort((a, b) => a.t - b.t), ...(start !== undefined ? { start } : null) }));
  return missingHours(store.get(), now, tried).length > 0;
}

type Run = { users: number; timer: ReturnType<typeof setTimeout> | null; busy: boolean; fails: number; tried: Map<number, number> };
const runs = new Map<NetworkId, Run>();
const networks = new Map<NetworkId, Network>();
let allowed = false;

/** Lets the history be read (the app does at its root); `stopGasHistory` stops every read. */
export function startGasHistory(): void {
  allowed = true;
  for (const [id, run] of runs) if (run.users > 0) schedule(id, 0);
}

export function stopGasHistory(): void {
  allowed = false;
  for (const run of runs.values()) {
    if (run.timer) clearTimeout(run.timer);
    run.timer = null;
  }
}

function schedule(id: NetworkId, ms: number): void {
  const run = runs.get(id);
  if (!run || !allowed || run.users <= 0 || run.timer || run.busy) return;
  run.timer = setTimeout(() => {
    run.timer = null;
    void step(id);
  }, ms);
  // (Node's timers in tests: nothing is kept alive for this.)
  (run.timer as { unref?: () => void }).unref?.();
}

async function step(id: NetworkId): Promise<void> {
  const run = runs.get(id);
  const network = networks.get(id);
  if (!run || !network || !allowed || run.users <= 0 || run.busy) return;
  run.busy = true;
  let next: number | null;
  try {
    // Each block checked through a public RPC independent of the usual client (audit A2-L52, A2-L3), in batches of
    // CHECK_BATCH; none for a network the owner added (its one RPC is theirs).
    const more = await fillStep(network, getClient(id), run.tried, publicOpinions(network, CHECK_BATCH)[0] ?? null);
    run.fails = 0;
    next = more ? STEP_MS : TOP_UP_MS;
  } catch {
    run.fails += 1;
    next = run.fails >= MAX_FAILS ? null : RETRY_MS * run.fails;
  } finally {
    run.busy = false;
  }
  if (next !== null) schedule(id, next);
}

function want(network: Network): () => void {
  networks.set(network.id, network);
  let run = runs.get(network.id);
  if (!run) {
    run = { users: 0, timer: null, busy: false, fails: 0, tried: new Map() };
    runs.set(network.id, run);
  }
  run.users += 1;
  // Wanted again: tried afresh.
  if (run.users === 1) {
    run.fails = 0;
    run.tried.clear();
  }
  schedule(network.id, 0);
  const mine = run;
  return () => {
    mine.users -= 1;
    if (mine.users <= 0 && mine.timer) {
      clearTimeout(mine.timer);
      mine.timer = null;
    }
  };
}

const NONE: Stored = { chain: 0, samples: [] };
const noStore = { get: () => NONE, subscribe: () => () => {} };

export type GasHistory = {
  samples: GasSample[];
  /** The chain is younger than the window: there will never be 30 days to compare with. */
  short: boolean;
};

/**
 * The network's gas history, read and topped up while this is on screen. `network` null: nothing. Test networks
 * are read too (a local chain soon turns out to be short).
 */
export function useGasHistory(network: Network | null): GasHistory {
  const store = network ? storeFor(network) : noStore;
  const stored = useSyncExternalStore(store.subscribe, store.get, store.get);
  const id = network?.id;
  useEffect(() => {
    if (!network) return;
    return want(network);
    // `id` (and the chain behind it) stands for the network.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, network?.chain.id]);
  // Short: the chain's first block is less than the window before the newest hour read.
  const newest = stored.samples.length ? stored.samples[stored.samples.length - 1].t : stored.start;
  return { samples: stored.samples, short: stored.start !== undefined && newest !== undefined && newest - stored.start < (WINDOW_DAYS - 1) * DAY };
}

/**
 * Forgets a network's history, read and kept (audit A2-L52): for an added network the owner removes, so the same chain
 * id added again (perhaps with another RPC) is read anew. A step still reading for it does not write it back.
 */
export function forgetGasHistory(id: NetworkId): void {
  const run = runs.get(id);
  if (run?.timer) clearTimeout(run.timer);
  runs.delete(id);
  networks.delete(id);
  for (const key of [...stores.keys()]) if (key.startsWith(`${id}|`)) stores.delete(key);
  appDriver().delete(`gasHistory.v1.${id}`);
}

/** For tests: forget the stores and runs. */
export function resetGasHistory(): void {
  stopGasHistory();
  stores.clear();
  runs.clear();
  networks.clear();
}
