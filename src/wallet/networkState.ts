import { addedNetworkName, addedNetworkSymbol, knownTokenSymbol, nameOfBuiltinNetwork } from '@/core/chain/networkAdd';
import { customNetwork, findNetwork, NETWORKS, setCustomNetworks, type CustomNetworkInput } from '@/core/chain/networks';
import { checkRpcHost } from '@/core/chain/rpcHosts';
import { withoutHidden } from '@/core/tokens/lookalike';
import { t } from '@/i18n';
import { createJsonStore, useJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver, driverPersists } from './appDriver';
import { consume } from './authGate';
import { forgetGasHistory } from './gasHistory';
import { openSignedNetworkStore, type KeptNetwork } from './protectedStores';
import { customRpcFor, customRpcIds, customRpcsLoaded, customRpcUnread, dropCustomRpc, onRpcKeys, putCustomRpc } from './rpcKeys';
import { noteDroppedRpc } from './rpcTrust';
import { networkRemoved } from './txActivity';

/**
 * Chain ids the add screen never takes (it says the network is already in): a row with one was not written by the
 * app (audit A2-L43). The local chain's is left out: the screen takes it wherever that chain may not be used.
 * Written out by hand, not taken from NETWORKS: only ids the screen has refused since it was first made (7a3a26b)
 * belong here. A network made built-in later must not be added, as owners may already have it as an added network:
 * its row would be dropped without a word, and gone from the database at the next save of the list.
 */
const BUILT_IN_CHAIN_IDS: ReadonlySet<number> = new Set([NETWORKS.ethereum, NETWORKS.polygon, NETWORKS.base, NETWORKS.sepolia].map((n) => n.chain.id));

function parseRaw(raw: string | null): KeptNetwork[] {
  try {
    return parseNetworks(raw ? JSON.parse(raw) : []);
  } catch {
    return [];
  }
}

/** The added networks of a parsed value, in the forms the app writes only (`blocked` kept, D134). */
function parseNetworks(v: unknown): KeptNetwork[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    if (!(x && Number.isSafeInteger(x.chainId) && x.chainId > 0 && typeof x.name === 'string' && typeof x.symbol === 'string')) return [];
    // The endpoint is in the Keychain now (D134, §7); a row may still carry one from before, until it is moved.
    if (x.rpc !== undefined && typeof x.rpc !== 'string') return [];
    // An endpoint of a form never taken (a local address, an IP, a user name, an odd port, look-alike letters) is
    // not loaded; the owner is told once (audit H3, R2-L2).
    if (typeof x.rpc === 'string' && !checkRpcHost(x.rpc).ok) {
      noteDroppedRpc();
      return [];
    }
    // A built-in network's chain id: dropped without a word. Checked after the host, so an endpoint of a refused
    // form is still told once as before (audit A2-L43).
    if (BUILT_IN_CHAIN_IDS.has(x.chainId)) return [];
    // No explorer: the add screen never writes one, so one found here was put in from outside (audit A2-L43).
    return [
      {
        chainId: x.chainId,
        // Without the characters drawn as nothing, such as a right-to-left override, kept before they were taken out
        // (audit A3-L16, A3-L17); otherwise as kept.
        name: withoutHidden(x.name),
        ...(typeof x.rpc === 'string' ? { rpc: x.rpc } : null),
        symbol: withoutHidden(x.symbol),
        explorer: null,
        ...(x.blocked === true || x.blocked === 'moved' ? { blocked: x.blocked as true | 'moved' } : null),
      },
    ];
  });
}

let store: JsonStore<KeptNetwork[]> | null = null;

/** The list was found changed outside the app at this start, and Home has not said so yet (D166). */
let homeNotice = false;

/**
 * The endpoint an added network is used with: the Keychain's (D134, §7), or the row's in a list from before that is
 * not moved yet, or in the list kept in memory without a database. None before loadRpcKeys(): no client is made
 * from the database alone.
 */
export function endpointOf(n: KeptNetwork): string | undefined {
  if (!driverPersists()) return n.rpc;
  if (!customRpcsLoaded()) return undefined;
  return customRpcFor(n.chainId) ?? n.rpc;
}

/** Whether an added network can be used: not blocked (D134), and its endpoint known. */
export const usable = (n: KeptNetwork) => !n.blocked && endpointOf(n) !== undefined;

/**
 * Whether it goes in the settings' red box (blocked, or its endpoint gone): not one whose endpoint the Keychain could
 * not read at this start, which is only not used until a start that reads it (review of D134).
 */
export const listedAsUnusable = (n: KeptNetwork) => !!n.blocked || (!usable(n) && !customRpcUnread(n.chainId));

/** Only networks that can be used are registered: any other is no network to read, sign or send on (D134). */
const register = (list: KeptNetwork[]) =>
  setCustomNetworks(list.filter(usable).map((n) => customNetwork({ ...n, rpc: endpointOf(n)! })));

/**
 * Signed where the database is kept (D134, audit A2-L43), so opened only once the integrity key is loaded (it throws
 * before; WalletProvider opens it right after). Without the database: a plain list in memory, as before.
 */
function networkStoreRW(): JsonStore<KeptNetwork[]> {
  if (!store) {
    const signed = driverPersists() ? openSignedNetworkStore(parseNetworks) : null;
    const s = signed ?? createJsonStore(appDriver(), 'networks.v1', parseRaw);
    store = s;
    register(s.get());
    s.subscribe(() => register(s.get()));
    // The endpoints loaded, set or erased.
    onRpcKeys(() => register(s.get()));
    if (signed?.foundChanged) {
      // Another iPhone's: Home says it with the other settings that came along (takeMovedNotice, C259).
      homeNotice = !signed.moved;
      blockLost(signed);
    }
  }
  return store;
}

/**
 * The list was found changed outside the app at this start (D134): a network whose row was removed with it, or not
 * found in what was put there instead, is no less blocked than one found edited (audit A3-L4). For each endpoint the
 * Keychain keeps (rpc.custom.<chainId>) that is not in the list, a blocked network is put in, its name not known: the
 * settings say in red that the list was changed, and it can be removed, its endpoint (an API key in it, perhaps)
 * with it. Done once, when the endpoints are known.
 */
function blockLost(s: JsonStore<KeptNetwork[]>): void {
  let done = false;
  const once = () => {
    if (done || !customRpcsLoaded()) return;
    done = true;
    const have = new Set(s.get().map((n) => n.chainId));
    const lost = customRpcIds().filter((id) => !have.has(id) && !BUILT_IN_CHAIN_IDS.has(id));
    if (lost.length) s.update((l) => [...l, ...lost.map((chainId) => ({ chainId, name: '', symbol: '', explorer: null, blocked: true as const }))]);
  };
  once();
  if (!done) {
    const stop = onRpcKeys(() => {
      once();
      if (done) stop();
    });
  }
}

/** The name an added network is listed with: one whose name was lost with its row (audit A3-L4) by its chain id. */
export const keptName = (n: KeptNetwork): string => n.name || t('チェーン {id}', { id: n.chainId });

/**
 * The first start after the endpoints went to the Keychain (D134, §7): an endpoint still in a row is put there and
 * taken out of the row. One of a form never taken was dropped with its row when it was read. One whose Keychain
 * write fails stays in the row, used from there, and is tried again at the next start. Call after loadRpcKeys().
 */
export async function moveRpcUrls(): Promise<void> {
  if (!driverPersists()) return;
  const s = networkStoreRW();
  const moved = new Set<number>();
  for (const n of s.get()) {
    if (n.rpc === undefined) continue;
    try {
      await putCustomRpc(n.chainId, n.rpc);
      moved.add(n.chainId);
    } catch {
      // Kept in the row for now.
    }
  }
  if (moved.size) s.update((l) => l.map(({ rpc, ...n }) => (rpc !== undefined && !moved.has(n.chainId) ? { ...n, rpc } : n)));
}

/**
 * Whether Home is to say, once, that the list of added networks was changed outside the app (D166, audit A3-L4): true
 * the first time it is asked after the list was found so at this start (an edit, a row removed, unreadable or put in
 * from elsewhere: D134), as the settings' red notice is; then false. Never for the owner's own adds and removals.
 * Kept in memory only: the list is saved again as it is found (its networks blocked), so the next start finds it as
 * the app wrote it; the settings' red notice stays while a blocked network is listed.
 */
export function takeNetworksNotice(): boolean {
  networkStoreRW();
  const was = homeNotice;
  homeNotice = false;
  return was;
}

/** Networks the owner added (7-7), to read. Loading it also registers them for getNetwork(). */
export function getNetworkStore(): Omit<JsonStore<KeptNetwork[]>, 'update'> {
  return networkStoreRW();
}

/**
 * Adds a network (or puts a new one in the place of one with the same chain id). Its RPC answers for every send,
 * balance and number on it: needs authorize(…, 'network.add') (audit H3, L32).
 */
export function addCustomNetwork(n: CustomNetworkInput): Promise<void> {
  // The add screen's rule, here too: no built-in network's name, no currency named as a token the app knows (D138).
  if (nameOfBuiltinNetwork(n.name) || knownTokenSymbol(n.symbol)) throw new Error('Refused (D138).');
  consume('network.add');
  const entry = { chainId: n.chainId, name: addedNetworkName(n.name), symbol: addedNetworkSymbol(n.symbol), explorer: null };
  const put = (l: KeptNetwork[]) => l.filter((x) => x.chainId !== n.chainId);
  // Without a database, in memory with its endpoint, as before.
  if (!driverPersists()) {
    networkStoreRW().update((l) => [...put(l), { ...entry, rpc: n.rpc }]);
    return Promise.resolve();
  }
  // The endpoint to the Keychain first, then the network into the list, without it (D134, §7).
  return putCustomRpc(n.chainId, n.rpc).then(() => {
    networkStoreRW().update((l) => [...put(l), entry]);
  });
}

/**
 * Removes an added network: needs authorize(…, 'network.remove'), so it cannot be put back with another RPC unasked.
 * What waits to go out on it is taken back, and its sites are told no (audit A2-M6, D99); what is already out stays in
 * the list, and is seen again when the network is added again.
 */
export function removeCustomNetwork(chainId: number): void {
  consume('network.remove');
  const rpc = findNetwork(`custom:${chainId}`)?.rpcs[0];
  networkStoreRW().update((l) => l.filter((x) => x.chainId !== chainId));
  // Then its endpoint (D134, §7).
  if (driverPersists()) dropCustomRpc(chainId);
  // Its 30 days of gas prices go with it (audit A2-L52): added again, it is read anew.
  forgetGasHistory(`custom:${chainId}`);
  networkRemoved(`custom:${chainId}`, rpc);
}

/** Every added network, blocked ones too (see BlockedNetworks on 7-7). */
export function useCustomNetworks(): KeptNetwork[] {
  return useJsonStore(networkStoreRW());
}
