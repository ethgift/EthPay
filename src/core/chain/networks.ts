import { defineChain } from 'viem';
import { base, foundry, mainnet, polygon, sepolia, type Chain } from 'viem/chains';

import { withoutHidden } from '@/core/tokens/lookalike';
import { t } from '@/i18n';

export type BuiltinNetworkId = 'ethereum' | 'polygon' | 'base' | 'sepolia' | 'local';
/** A built-in id, or `custom:<chainId>` for a network the owner added (7-7). */
export type NetworkId = BuiltinNetworkId | `custom:${number}`;

export type Network = {
  id: NetworkId;
  /** Shown on the network pill and the networks screen. */
  name: string;
  /** Letter on the networks screen and one-line note under the name (Networks mockup). */
  mark: string;
  note: string;
  chain: Chain;
  /**
   * Public RPC endpoints, tried in order; the next one takes over when one fails. Those after the first are also
   * asked apart, to check the usual one's answers (wallet/opinions). Ethereum's and Polygon's third and Sepolia's
   * second are Tenderly's public gateway (D130, 2026-12-13, audit A2-L25): cloudflare-eth.com, polygon-rpc.com and
   * sepolia.drpc.org, there before, no longer answered (read-only checks, 2026-12-12 and 2026-12-13).
   */
  rpcs: string[];
  /** Block explorer base URL, for "見る" links after a send. */
  explorer: string | null;
  /** Test networks: no real money. Only offered in development builds for now. */
  testnet?: boolean;
};

/**
 * Built-in networks. Base and Polygon are defined so tokens can name them,
 * but whether to offer them from the start is decided in M4-1
 * (docs/PLAN.md). Sepolia and the local anvil chain are for development.
 */
export const NETWORKS: Record<BuiltinNetworkId, Network> = {
  ethereum: {
    id: 'ethereum',
    mark: 'Ξ',
    get note() {
      return t('標準');
    },
    name: 'Ethereum',
    chain: mainnet,
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'],
    explorer: 'https://etherscan.io',
  },
  polygon: {
    id: 'polygon',
    mark: 'P',
    get note() {
      return t('手数料が安い');
    },
    name: 'Polygon',
    chain: polygon,
    rpcs: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org', 'https://polygon.gateway.tenderly.co'],
    explorer: 'https://polygonscan.com',
  },
  base: {
    id: 'base',
    mark: 'B',
    get note() {
      return t('手数料が安い');
    },
    name: 'Base',
    chain: base,
    rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org', 'https://base.drpc.org'],
    explorer: 'https://basescan.org',
  },
  sepolia: {
    id: 'sepolia',
    mark: 'S',
    get note() {
      return t('テスト用。本物のお金ではありません');
    },
    get name() {
      return t('Sepolia（テスト）');
    },
    chain: sepolia,
    rpcs: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co'],
    explorer: 'https://sepolia.etherscan.io',
    testnet: true,
  },
  local: {
    id: 'local',
    mark: 'L',
    get note() {
      return t('この Mac の anvil');
    },
    get name() {
      return t('ローカル（開発用）');
    },
    chain: foundry,
    // `anvil` on the Mac; the emulator reaches it through `adb reverse tcp:8545 tcp:8545`.
    rpcs: ['http://127.0.0.1:8545'],
    explorer: null,
    testnet: true,
  },
};

let custom: Network[] = [];
const customListeners = new Set<() => void>();

/** Networks the owner added, kept in the app database (src/wallet/networkState.ts). */
export function setCustomNetworks(list: Network[]): void {
  custom = list;
  customListeners.forEach((l) => l());
}

/** The added networks that can be used now: another list each time they are registered. They are only once their endpoints are read. */
export const customNetworks = (): readonly Network[] => custom;

/** Told each time they are registered again. Returns how to stop. */
export function onCustomNetworks(listener: () => void): () => void {
  customListeners.add(listener);
  return () => void customListeners.delete(listener);
}

export function isBuiltin(id: string): id is BuiltinNetworkId {
  // Its own keys only: a name every object has ('toString', 'constructor'), as in a database edited by hand, is no
  // network (review of A2-M6).
  return Object.prototype.hasOwnProperty.call(NETWORKS, id);
}

export function isNetworkId(v: unknown): v is NetworkId {
  // Sixteen digits: every number probeChainId takes (Number.MAX_SAFE_INTEGER has sixteen, and there are chains with as
  // many: DCHAIN is 2716446429837000). At fifteen, such a network could be added and not chosen (audit A4-I38).
  return typeof v === 'string' && (isBuiltin(v) || /^custom:\d{1,16}$/.test(v));
}

/** Any network by id; an id that no longer exists (a removed custom one) falls back to Ethereum. */
export function getNetwork(id: NetworkId): Network {
  if (isBuiltin(id)) return NETWORKS[id];
  return custom.find((n) => n.id === id) ?? NETWORKS.ethereum;
}

/**
 * A network by id, or null when there is none (an added one removed, or not registered yet): never Ethereum in its
 * place. What prices, numbers, signs, sends or watches a transaction looks its network up with this or txNetwork, so a
 * transaction approved for one chain never goes out on another (audit A2-M6).
 */
export function findNetwork(id: NetworkId): Network | null {
  if (isBuiltin(id)) return NETWORKS[id];
  return custom.find((n) => n.id === id) ?? null;
}

/** The network a transaction is for; throws when it no longer exists (see findNetwork, audit A2-M6). */
export function txNetwork(id: NetworkId): Network {
  const network = findNetwork(id);
  if (!network) throw new Error('Unknown network.');
  return network;
}

/** Whether a chain's number is that of a network the app knows: built in (a test one too) or added by the owner. */
export function knownChainId(chainId: number): boolean {
  return Object.values(NETWORKS).some((n) => n.chain.id === chainId) || custom.some((n) => n.chain.id === chainId);
}

let loopbackChain: () => boolean = () => false;

/**
 * How development builds tell whether the 'local' chain may be used now
 * (src/wallet/devLoopback.ts): it lives on the phone's own loopback
 * (127.0.0.1:8545), which on a real phone any app can listen on (audit
 * L36). Until told, it may not.
 */
export function provideLoopbackChain(allowed: () => boolean): void {
  loopbackChain = allowed;
}

/** The network the wallet is on, from the saved choice: the 'local' chain only while it may be used, Ethereum otherwise (audit L36). */
export function currentNetwork(id: NetworkId): Network {
  return id === 'local' && !loopbackChain() ? NETWORKS.ethereum : getNetwork(id);
}

/** Networks the user can pick. Test networks only in development builds; the 'local' chain only while it may be used (audit L36). */
export function selectableNetworks(dev: boolean): Network[] {
  return [...Object.values(NETWORKS).filter((n) => (dev || !n.testnet) && (n.id !== 'local' || loopbackChain())), ...custom];
}

/**
 * The network that already has this chain id, for 7-7's add screen, which takes no second one: a built-in one (a test
 * network too, in every build: networkState's BUILT_IN_CHAIN_IDS) or one the owner added. `listed`: whether this
 * build shows it in the list. A test network is in no list of a release build, so the screen must not say it is
 * 「もう入っています」 there (found 2026-12-17); it says the network cannot be used in this app.
 */
export function networkWithChainId(chainId: number, dev: boolean): { network: Network; listed: boolean } | null {
  const network = selectableNetworks(true).find((n) => n.chain.id === chainId);
  return network ? { network, listed: selectableNetworks(dev).some((n) => n.id === network.id) } : null;
}

export function explorerTxUrl(network: Network, hash: string): string | null {
  return network.explorer ? `${network.explorer}/tx/${hash}` : null;
}

/** The explorer's page of an address: all that went out of it and all that came in, which this app keeps no list of. */
export function explorerAddressUrl(network: Network, address: string): string | null {
  return network.explorer ? `${network.explorer}/address/${address}` : null;
}

/**
 * Where a transaction of the list is seen on the explorer: its page; for one of the earlier iPhone's that may have gone
 * out under a hash this list does not have (oldPhone, audit C308), the account's page.
 */
export function explorerRecordUrl(network: Network, r: { hashes: readonly string[]; mined?: string; from: string; oldPhone?: true }): string | null {
  if (r.oldPhone) return explorerAddressUrl(network, r.from);
  const hash = r.mined ?? r.hashes[r.hashes.length - 1];
  return hash ? explorerTxUrl(network, hash) : null;
}

export type CustomNetworkInput = { chainId: number; name: string; rpc: string; symbol: string; explorer?: string | null };

/** Builds a Network for one the owner added. Only https RPCs and explorers. */
export function customNetwork(c: CustomNetworkInput): Network {
  // Without the characters drawn as nothing, such as a right-to-left override (audit A3-L16, A3-L17).
  const symbol = withoutHidden(c.symbol).trim().slice(0, 8) || 'ETH';
  const name = withoutHidden(c.name).trim().slice(0, 24) || t('チェーン {id}', { id: c.chainId });
  const explorer = c.explorer && /^https:\/\/[^\s]+$/.test(c.explorer) ? c.explorer.replace(/\/$/, '') : null;
  return {
    id: `custom:${c.chainId}`,
    name,
    mark: name.slice(0, 1).toUpperCase(),
    get note() {
      return t('あなたが追加');
    },
    chain: defineChain({
      id: c.chainId,
      name,
      nativeCurrency: { name: symbol, symbol, decimals: 18 },
      rpcUrls: { default: { http: [c.rpc] } },
      blockExplorers: explorer ? { default: { name, url: explorer } } : undefined,
    }),
    rpcs: [c.rpc],
    explorer,
  };
}
