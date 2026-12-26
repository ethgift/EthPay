import { isBuiltin, getNetwork, type NetworkId } from '@/core/chain/networks';
import { checkRpcHost, type KnownProvider } from '@/core/chain/rpcHosts';

import { useRpcUrl } from './rpcKeys';
import { useRpcDisagreed } from './rpcTrust';

/** Who answers for a network: the standard public endpoints, or one the owner put in (auth-gates-rpc.md §4). */
export type RpcSource =
  | { kind: 'public' }
  | { kind: 'own'; host: string; provider: KnownProvider | null; disagreed: boolean; custom: boolean };

function hostOf(url: string): string {
  const v = checkRpcHost(url);
  if (v.ok) return v.host;
  return /^[a-z]+:\/\/([^/?#@]*@)?([^/?#:]*)/i.exec(url)?.[2] ?? '';
}

export function useRpcSource(id: NetworkId): RpcSource {
  const own = useRpcUrl(id);
  const disagreed = useRpcDisagreed(id);
  const custom = !isBuiltin(id);
  const url = custom ? getNetwork(id).rpcs[0] : own;
  if (!url) return { kind: 'public' };
  const v = checkRpcHost(url);
  return { kind: 'own', host: hostOf(url), provider: v.ok ? v.known : null, disagreed, custom };
}
