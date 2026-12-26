import { http } from 'viem';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { isBuiltin, type Network } from '@/core/chain/networks';
import { rpcCompany } from '@/core/chain/rpcHosts';
import { RPC_FETCH_OPTIONS } from '@/core/chain/rpcUrl';

import { rpcUrlFor } from './rpcKeys';

const clients = new Map<string, ChainClient[]>();

/** `urls` without those of the company that runs `own`. */
const othersThan = (own: string, urls: string[]) => urls.filter((u) => rpcCompany(u) !== rpcCompany(own));

/**
 * Up to three clients, each held to one RPC of the network (the owner's
 * own first, when there is one): each is an opinion of its own. The
 * wallet's ordinary client moves from one RPC to the next by itself, so
 * two answers from it can be one server's, and an answer and the question
 * after it can go to different servers. A standard endpoint of the own one's company (eth.drpc.org beside a dRPC key's
 * lb.drpc.org) is left out, and the next standard one comes in: one company's word is one opinion (audit A4-L77; with
 * two, it alone could have a register say 「受け取りました」).
 */
export function opinions(network: Network): ChainClient[] {
  const own = rpcUrlFor(network.id);
  const urls = (own ? [own, ...othersThan(own, network.rpcs)] : [...new Set(network.rpcs)]).slice(0, 3);
  const key = `${network.id}|${urls.join('|')}`;
  let list = clients.get(key);
  if (!list) {
    list = urls.map((url) => createChainClient(network, [], http(url, { timeout: 8_000, retryCount: 0, fetchOptions: RPC_FETCH_OPTIONS })));
    clients.set(key, list);
  }
  return list;
}

/**
 * Up to two opinions from the network's public RPCs after the first: rpcs[1] and rpcs[2] (audit H3,
 * auth-gates-rpc.md §3). The owner's own is left out, and so is rpcs[0] (audit A2-L3): the wallet's usual client
 * answers from it whenever no own endpoint is set or the own one fails, so asking it again would let one server's
 * answer count twice. (One gap is left: when rpcs[0] fails too, the usual client answers from rpcs[1] (from rpcs[2]
 * when rpcs[1] errors too; on Base it serves receipts), which is asked here again; that takes rpcs[0] failing just as
 * rpcs[1] or rpcs[2] answers wrongly.) A test network keeps rpcs[0], as before A2-L3: rpcs[0] and rpcs[1] (review of
 * the merged fixes). No real money is on it, and Sepolia's rpcs[1] was sepolia.drpc.org, which refuses free use
 * (probed 2026-12-12 and 2026-12-13): asked alone, it left no public RPC answering there, so a transaction turned back
 * in its block never ended (the watcher looks at it again while none answers, and the account's later site
 * transactions wait behind it). rpcs[0] is the usual client's own server there, so its word counts twice, as before.
 * (Since D130, 2026-12-13, Sepolia's rpcs[1] is Tenderly's public gateway, which answered when checked read-only
 * that day; rpcs[0] is kept all the same, so one of the two failing still lets a transaction end.) A built-in
 * network with one RPC (the local chain) keeps it. None for a network the owner added: its one RPC is theirs. With
 * `batchSize`, clients of their own that send what is asked of them at once in JSON-RPC batches of that many at most
 * (audit A2-L52, the gas history's check); without it, one request a call.
 */
export function publicOpinions(network: Network, batchSize?: number): ChainClient[] {
  if (!isBuiltin(network.id)) return [];
  // The own endpoint's company is left out as well (audit A4-L77): one of rpcs[1] and rpcs[2] can be the own one itself
  // (a host EthPay does not know, kept from before D80; review of A2-L3), or its company's under another URL. Nothing
  // comes in its place: rpcs[0] is what the usual client answers from when the own one fails (A2-L3).
  const own = rpcUrlFor(network.id);
  const picked = network.testnet ? network.rpcs.slice(0, 2) : network.rpcs.length > 1 ? network.rpcs.slice(1, 3) : network.rpcs.slice(0, 1);
  const urls = own ? othersThan(own, picked) : picked;
  const key = `public|${network.id}|${urls.join('|')}${batchSize ? `|batch ${batchSize}` : ''}`;
  let list = clients.get(key);
  if (!list) {
    list = urls.map((url) => createChainClient(network, [], http(url, { timeout: 8_000, retryCount: 0, fetchOptions: RPC_FETCH_OPTIONS, batch: batchSize ? { batchSize } : false })));
    clients.set(key, list);
  }
  return list;
}
