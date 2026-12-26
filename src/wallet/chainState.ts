import { fetch as expoFetch } from 'expo/fetch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { maxUint256, shouldThrow, type Address } from 'viem';

import { cappedRpcFetch, isAnswerTooLarge, type StreamingFetch } from '@/core/chain/cappedFetch';
import { createChainClient, type ChainClient } from '@/core/chain/client';
import { currentNetwork, getNetwork, isBuiltin, type Network, type NetworkId } from '@/core/chain/networks';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { chainFee, fetchBalances, type Balances } from '@/core/tokens/balances';
import type { Token } from '@/core/tokens/registry';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';
import { useSetting } from '@/store/settings';

import { appDriver, driverPersists } from './appDriver';
import { openSignedHistoryStore, type HistoryStore } from './protectedStores';
import { useDevLoopback } from './devLoopback';
import { rpcUrlFor } from './rpcKeys';
import { shownTokens, useTokenPrefs } from './tokenState';

/** Cached read clients, each with the chain and RPC URLs it was made from. */
const clients = new Map<NetworkId, { made: string; client: ChainClient }>();

/**
 * One read client per network; the owner's own RPC (7-6) goes first when set.
 * The cached client is used only while the network's chain and RPC URLs are
 * the ones it was made with: an own RPC set or removed, or an added network
 * removed and added again (same chainId, another RPC), builds a new one, so an
 * old RPC is never asked again.
 */
export function getClient(id: NetworkId): ChainClient {
  const network = getNetwork(id);
  const own = rpcUrlFor(id);
  const extra = own ? [own] : [];
  const made = JSON.stringify([network.chain.id, ...extra, ...network.rpcs]);
  const cached = clients.get(id);
  if (cached && cached.made === made) return cached.client;
  const client = createChainClient(network, extra);
  clients.set(id, { made, client });
  return client;
}

const pageClients = new Map<NetworkId, { made: string; client: ChainClient }>();

/**
 * For sites' reads (audit M13, auth-gates-rpc.md §6, D81): on a built-in network the standard public endpoints
 * only, never the owner's own (its key's quota is not for any page to spend). A network the owner added has one
 * endpoint, theirs: that one. The wallet's own reads and sends keep the owner's endpoint first (getClient). Each
 * answer a site reads is at most PAGE_READ_MAX_BYTES (core/chain/cappedFetch, D117).
 */
export function getPageClient(id: NetworkId): ChainClient {
  const network = getNetwork(id);
  // A network the owner added: its one endpoint, theirs (as getClient), with the cap too.
  const own = isBuiltin(id) ? null : rpcUrlFor(id);
  const extra = own ? [own] : [];
  const made = JSON.stringify([network.chain.id, ...extra, ...network.rpcs]);
  const cached = pageClients.get(id);
  if (cached && cached.made === made) return cached.client;
  // Each answer is read with a size cap as it arrives (D117, audit A2-L27): expo/fetch hands it over piece by piece.
  // One over the cap is final: no other endpoint is asked the same (and cappedRpcFetch does not fetch it again).
  const client = createChainClient(
    network,
    extra,
    undefined,
    { fetchFn: cappedRpcFetch(expoFetch as unknown as StreamingFetch), maxResponseBodySize: false },
    { shouldThrow: (e) => isAnswerTooLarge(e) || shouldThrow(e) },
  );
  pageClients.set(id, { made, client });
  return client;
}

/** Drops the cached client so the next read builds a new one. */
export function resetClient(id: NetworkId): void {
  clients.delete(id);
}

export function useNetwork(): [Network, (id: NetworkId) => void] {
  const [id, setId] = useSetting('network');
  // The 'local' chain only while it may be used (audit L36); the switch for it is looked at as it changes.
  useDevLoopback();
  return [currentNetwork(id), setId];
}

/** Tokens shown on Home and offered for sending, on the current network. */
export function useTokens(): Token[] {
  const [network] = useNetwork();
  const prefs = useTokenPrefs();
  return shownTokens(network.id, prefs);
}

let history: HistoryStore | null = null;
/**
 * The send history. Signed where the database is kept (D134, audit A2-L43): opened only once the integrity key is
 * loaded (it throws before, and nothing is written unsigned). Without the database nothing outlives the start, so
 * there is nothing to change outside the app: a plain list in memory, as before.
 */
export function getHistoryStore(): HistoryStore {
  if (!history) history = driverPersists() ? openSignedHistoryStore() : createJsonStore(appDriver(), 'history.v1', parseHistory);
  return history;
}

type CachedBalances = Record<string, { at: number; values: Record<string, string> }>;

/** Only what reads as saved balances: Home is drawn from them, and one entry of another kind kept it from being drawn at every start (audit A4-J249). */
function parseCache(raw: string | null): CachedBalances {
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    return Object.fromEntries(
      Object.entries(v as Record<string, { at?: unknown; values?: unknown } | null>).flatMap(([key, c]) =>
        typeof c?.at === 'number' && c.values && typeof c.values === 'object' ? [[key, { at: c.at, values: Object.fromEntries(Object.entries(c.values).filter(([, n]) => typeof n === 'string')) }]] : [],
      ),
    );
  } catch {
    return {};
  }
}

let cache: JsonStore<CachedBalances> | null = null;
function getCache(): JsonStore<CachedBalances> {
  if (!cache) cache = createJsonStore(appDriver(), 'balances.v1', parseCache);
  return cache;
}

function fromCache(key: string): { balances: Balances; at: number } | null {
  const c = getCache().get()[key];
  if (!c) return null;
  const balances: Balances = {};
  // A saved number no chain can hold (one an RPC gave before readCoinBalance turned such answers away) is left out,
  // as one that is not a number is (audit A2-L18). A uint256 has 78 digits at most.
  for (const [id, v] of Object.entries(c.values)) if (/^\d{1,78}$/.test(v) && BigInt(v) <= maxUint256) balances[id] = BigInt(v);
  return { balances, at: c.at };
}

export type BalanceState = {
  /** A token that is not here has not been read yet, or could not be and has no number from before (balanceUnread says which). */
  balances: Balances | null;
  /** Whose they are: the address and the network, as one string. It changes with them, at once. */
  of: string;
  /** 'stale': showing the last saved numbers because the network did not answer. */
  status: 'loading' | 'ok' | 'stale' | 'error';
  /**
   * The tokens the last read got no answer for while others were read (audit A4-L38): the number in `balances` for one
   * of them, if any, is the one from before. Absent: none.
   */
  unread?: readonly string[];
  updatedAt: number | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
};

/**
 * Balances of one address on the current network. Shows the last saved
 * numbers at once, then fetches; when fetching fails the saved numbers stay,
 * marked stale (docs/SCREENS.md 2-1 エラー). When only some of them could be
 * read, the others keep theirs, on the screen and saved, and are named in
 * `unread` (audit A4-L38: they were drawn as 0, and the saved ones lost).
 */
export function useBalances(address: Address | undefined): BalanceState {
  const [network] = useNetwork();
  const key = address ? `${network.id}:${address.toLowerCase()}` : '';
  // Adding or hiding a token reads the balances again.
  const tokensKey = shownTokens(network.id, useTokenPrefs())
    .map((x) => x.id)
    .join(',');
  const [state, setState] = useState<Omit<BalanceState, 'refresh'>>(() => {
    const c = key ? fromCache(key) : null;
    return { of: key, balances: c?.balances ?? null, status: 'loading', updatedAt: c?.at ?? null, refreshing: false };
  });
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    if (!address) return;
    const mine = ++seq.current;
    // An answer that comes after the address or network changed is kept, but never shown as the new one's.
    const show = (next: (s: Omit<BalanceState, 'refresh'>) => Omit<BalanceState, 'refresh'>) => setState((s) => (s.of === key ? next(s) : s));
    show((s) => ({ ...s, refreshing: true }));
    try {
      const tokens = shownTokens(network.id);
      const read = await fetchBalances(getClient(network.id), address, tokens);
      if (mine !== seq.current) return;
      const at = Date.now();
      // Those not read keep the number from before; only the tokens on the list now are kept at all.
      const unread = tokens.filter((x) => read[x.id] === undefined).map((x) => x.id);
      const before = unread.length ? fromCache(key)?.balances : undefined;
      const balances: Balances = { ...read };
      for (const id of unread) if (before?.[id] !== undefined) balances[id] = before[id];
      try {
        getCache().update((c) => ({
          ...c,
          [key]: { at, values: Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, v.toString()])) },
        }));
      } catch {
        // Not kept for the next start (the phone is full): what was read is shown all the same (audit A4 C258).
      }
      show(() => ({ of: key, balances, status: 'ok', unread, updatedAt: at, refreshing: false }));
    } catch {
      if (mine !== seq.current) return;
      show((s) => ({ ...s, status: s.balances ? 'stale' : 'error', refreshing: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tokensKey stands for the token list
  }, [address, key, network.id, tokensKey]);

  // Switching address or network starts from that pair's saved numbers.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    const c = key ? fromCache(key) : null;
    setState({ of: key, balances: c?.balances ?? null, status: 'loading', updatedAt: c?.at ?? null, refreshing: false });
  }

  useEffect(() => {
    // Next tick, so the saved numbers paint first.
    const id = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(id);
  }, [refresh]);

  // A send or payment of this address that has just come to its end (in a block, failed) reads the balances again at
  // once: the screen showing them does not wait for the next visit to Home (question 5 of the 2026-12-14 emulator
  // check: after paying a register, Home showed the old balance for a few seconds). Its own transactions and the
  // payments the register sent for it (「手数料はお店」) are both in the send history.
  useEffect(() => {
    if (!address) return;
    let store: HistoryStore;
    try {
      store = getHistoryStore();
    } catch {
      // The history is not open yet (before the integrity key is loaded): nothing of it can end meanwhile.
      return;
    }
    const ended = () => endedSends(store.get(), network.id, address);
    let seen = ended();
    const later = new Set<ReturnType<typeof setTimeout>>();
    const off = store.subscribe(() => {
      const now = ended();
      if (now === seen) return;
      seen = now;
      void refresh();
      // A public RPC behind a load balancer may answer from a server a few blocks behind, with the balance from
      // before the send, which would then stay on screen as the new one: read again a little later, twice (review
      // 2026-12-15). The last read to come back is the one shown.
      for (const ms of READ_AGAIN_AFTER_SEND_MS) {
        const id = setTimeout(() => {
          later.delete(id);
          void refresh();
        }, ms);
        later.add(id);
      }
    });
    return () => {
      off();
      later.forEach(clearTimeout);
    };
  }, [address, network.id, refresh]);

  return { ...state, refresh };
}

/** After a send of the address comes to its end, the balances are read at once and again after these many ms. */
export const READ_AGAIN_AFTER_SEND_MS = [5_000, 15_000] as const;

/** How many sends of an address on a network have come to an end, with their hashes: it changes when one more does. */
function endedSends(list: readonly SendRecord[], networkId: NetworkId, address: Address): string {
  const mine = address.toLowerCase();
  return list
    .filter((r) => r.network === networkId && r.from.toLowerCase() === mine && r.status !== 'pending')
    .map((r) => `${r.hash}:${r.status}`)
    .join(',');
}

/**
 * Current gas price on the network, or null until known. Read once per screen visit. A price no chain can charge is a
 * read that failed (chainFee, audit A2-L18).
 */
export function useGasPrice(): bigint | null {
  const [network] = useNetwork();
  const [price, setPrice] = useState<{ id: NetworkId; value: bigint } | null>(null);
  useEffect(() => {
    let live = true;
    getClient(network.id)
      .getGasPrice()
      .then((value) => live && setPrice({ id: network.id, value: chainFee(value) }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [network.id]);
  return price?.id === network.id ? price.value : null;
}

/**
 * Gas for one token transfer with room to spare: below this much, a send cannot pay its fee. For Home's 「手数料」 hint,
 * which knows no recipient, and for the amount screen while the real estimate (feeQuote.tokenSendGas) is not there.
 * After Glamsterdam a transfer of JPYC to someone who holds none needs 155,087 (audit A4-M10), signed with 186,104
 * (audit A4, C297; it was 100,000).
 */
export const FEE_GAS_RESERVE = 190_000n;

/**
 * EIP-1559 max fee per gas on the network, or null until known. For "keep the fee back" maths. A fee no chain can
 * charge (below 0, above a uint256, or a max fee under its tip: a base fee below 0) is a read that failed (chainFee,
 * audit A2-L18). Read on arrival, and again each time the screen comes back into view (`inView`, audit A4 J28); the
 * number from before stands meanwhile.
 */
export function useMaxFeePerGas(inView = true): bigint | null {
  const [network] = useNetwork();
  const [fee, setFee] = useState<{ id: NetworkId; value: bigint } | null>(null);
  useEffect(() => {
    if (!inView) return;
    let live = true;
    getClient(network.id)
      .estimateFeesPerGas()
      .then((f) => live && setFee({ id: network.id, value: chainFee(f.maxFeePerGas, chainFee(f.maxPriorityFeePerGas)) }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [inView, network.id]);
  return fee?.id === network.id ? fee.value : null;
}

/**
 * Gas a plain ETH send to an existing address without code uses (one to code, or to a new account where the chain
 * charges for making one, EIP-8037, is estimated: audit A2-L5); a token send is estimated too, with FEE_GAS_RESERVE
 * until the estimate is there (audit A4-M10).
 */
export const NATIVE_SEND_GAS = 21_000n;
