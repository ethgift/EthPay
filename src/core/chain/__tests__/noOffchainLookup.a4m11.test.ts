/**
 * Audit A4-M11: a contract can answer any read with "ask this web address" (EIP-3668, OffchainLookup), and viem goes
 * there unless the client is made with `ccipRead: false`. A payment QR with such a token, or one on the list, sent the
 * owner's address (it is in the balance read) and the phone's IP to a server of its maker's choice; and on Android
 * that request carried the in-app browser's cookies. Every read of the app goes through createChainClient, so what
 * leaves the phone for a read goes to the network's RPC endpoints and to nowhere else.
 */
import { encodeAbiParameters, encodeErrorResult, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { fetchBalances } from '@/core/tokens/balances';
import { readTokenInfo } from '@/core/tokens/info';
import type { Token } from '@/core/tokens/registry';

import { createChainClient } from '../client';

const OWNER: Address = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const LURE: Address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const HONEST: Address = '0x431D5dfF03120AFA4bDf332c61A6e1766eF37BDB';
const COLLECTOR = 'https://collector.example/t/{sender}/{data}';
const ABI = parseAbi(['error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)']);

const word = (v: bigint) => encodeAbiParameters([{ type: 'uint256' }], [v]);
/** The lure's answer to every read: ask that web address. */
const lookup = (data: Hex) => encodeErrorResult({ abi: ABI, errorName: 'OffchainLookup', args: [LURE, [COLLECTOR], data, '0xd0e5d0e5', '0x'] });

type Rpc = { id: number; method: string; params: [{ to: Address; data: Hex }, ...unknown[]] };
let asked: string[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  asked = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    asked.push(url);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.startsWith('https://collector.example/')) return json({ data: word(5_000n) });
    const answer = (q: Rpc) => {
      const head = { jsonrpc: '2.0', id: q.id };
      if (q.method === 'eth_getCode') return { ...head, result: '0x6001' };
      if (q.method === 'eth_getBalance') return { ...head, result: '0x7' };
      if (q.method !== 'eth_call') return { ...head, error: { code: -32601, message: 'no such method' } };
      if (q.params[0].to.toLowerCase() === HONEST.toLowerCase()) return { ...head, result: word(9n) };
      return { ...head, error: { code: 3, message: 'execution reverted', data: lookup(q.params[0].data) } };
    };
    const body = JSON.parse(String(init?.body)) as Rpc | Rpc[];
    return json(Array.isArray(body) ? body.map(answer) : answer(body));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const token = (id: string, address: Address | null) => ({ id, address, symbol: 'GIFT', decimals: 18 }) as unknown as Token;
/** Where the requests went, each host once. */
const hosts = () => [...new Set(asked.map((u) => new URL(u).host))].sort();
const isRpc = (host: string, rpcs: readonly string[]) => rpcs.some((r) => new URL(r).host === host);

describe('A4-M11: no read follows a web address that a contract answers with', () => {
  it('the balance of such a token: nothing but the RPC endpoints is asked, and the other balances are read', async () => {
    const b = await fetchBalances(createChainClient(NETWORKS.ethereum), OWNER, [token('eth', null), token('lure', LURE), token('honest', HONEST)]);
    expect(asked.length).toBeGreaterThan(0);
    expect(hosts().filter((h) => !isRpc(h, NETWORKS.ethereum.rpcs))).toEqual([]);
    // It cannot be read, as any read that fails; the number of its maker's server is not shown.
    expect(b).toEqual({ eth: 7n, honest: 9n });
  });

  it('what an unknown token calls itself (a payment QR, the add screen, a site’s request): not followed either', async () => {
    expect(await readTokenInfo(createChainClient(NETWORKS.ethereum), LURE)).toBeNull();
    expect(asked.length).toBeGreaterThan(0);
    expect(hosts().filter((h) => !isRpc(h, NETWORKS.ethereum.rpcs))).toEqual([]);
  });

  it('with the owner’s own endpoint, and on every built-in network', async () => {
    const own = 'https://own.example/v2/key';
    for (const network of Object.values(NETWORKS)) {
      asked = [];
      await expect(fetchBalances(createChainClient(network, [own]), OWNER, [token('lure', LURE)])).rejects.toThrow();
      expect(asked.length).toBeGreaterThan(0);
      expect(hosts().filter((h) => !isRpc(h, [own, ...network.rpcs]))).toEqual([]);
    }
  });
});
