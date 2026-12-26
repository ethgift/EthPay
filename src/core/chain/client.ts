import { createPublicClient, fallback, http, type FallbackTransportConfig, type HttpTransportConfig, type PublicClient, type Transport } from 'viem';

import type { Network } from './networks';
import { RPC_FETCH_OPTIONS } from './rpcUrl';

export type ChainClient = PublicClient;

/**
 * A read client that tries each public RPC in turn: when one errors or
 * times out, viem's fallback transport moves to the next. A user API key
 * (M4) is put first in `extraRpcs`.
 *
 * `ccipRead: false` (audit A4-M11): without it viem follows a web address that a contract answers a read with
 * (EIP-3668, OffchainLookup). Anyone's token, on the list or only in a payment QR, could then send the owner's address
 * and the phone's IP to a server of its maker's choice, with the in-app browser's cookies on Android. The app uses
 * neither ENS nor anything else that needs it. It has to be given here: set on a client made already, it does nothing.
 */
export function createChainClient(network: Network, extraRpcs: string[] = [], transport?: Transport, httpOptions?: HttpOptions, fallbackOptions?: FallbackOptions): ChainClient {
  const urls = [...extraRpcs, ...network.rpcs];
  return createPublicClient({
    chain: network.chain,
    ccipRead: false,
    transport:
      transport ??
      fallback(
        urls.map((url) => http(url, { timeout: 10_000, retryCount: 0, batch: { wait: 16 }, fetchOptions: RPC_FETCH_OPTIONS, ...httpOptions })),
        { retryCount: 1, ...fallbackOptions },
      ),
  }) as ChainClient;
}

/** What may be given to each endpoint's http transport besides: sites' reads have a fetch with a size cap (D117). */
export type HttpOptions = Pick<HttpTransportConfig, 'fetchFn' | 'maxResponseBodySize'>;
/** What may be given to the fallback besides: for sites' reads, an answer over the cap goes to no other endpoint (D117). */
export type FallbackOptions = Pick<FallbackTransportConfig, 'shouldThrow'>;
