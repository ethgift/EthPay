import { currentNetwork } from '@/core/chain/networks';
import { RPC_FETCH_OPTIONS } from '@/core/chain/rpcUrl';
import { getSettingsStore } from '@/store/settings';

import { rpcUrlFor } from './rpcKeys';

/** How long an answer is waited for, in ms. */
const WAIT_MS = 6000;

/**
 * Whether the phone reaches the internet just now: whether any endpoint of the network in use, which the wallet asks all
 * the time anyway, gives an answer of any kind. Not what the phone itself says (wallet/online): an iPhone counts any
 * Wi-Fi it has joined as the internet, also one that finds no name (found on the owner's iPhone, 2026-12-24, on a
 * Wi-Fi shared by a Mac whose DNS did not answer). Asks for the chain's number only: no address, no cookies. Never
 * throws.
 */
export async function phoneOnline(): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), WAIT_MS);
  try {
    const network = currentNetwork(getSettingsStore().get('network'));
    const own = rpcUrlFor(network.id);
    const urls = [...(own ? [own] : []), ...network.rpcs].slice(0, 3);
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      signal: ctl.signal,
      ...RPC_FETCH_OPTIONS,
    } as const;
    // The first answer settles it, whatever it says; without one, all of them have to have failed.
    return await new Promise<boolean>((resolve) => {
      let left = urls.length;
      if (!left) resolve(false);
      for (const url of urls) {
        fetch(url, init).then(
          () => resolve(true),
          () => {
            if (--left === 0) resolve(false);
          },
        );
      }
    });
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    // The slower ones are of no use any more.
    ctl.abort();
  }
}
