import type { Address } from 'viem';

import type { Network } from '@/core/chain/networks';
import type { Decoded } from '@/core/decode/decode';
import { factoryFor, ownsFactoryShop } from '@/core/shop/contract/chain';

import { getClient } from './chainState';
import { SHOP_CONTRACT } from './features';

/** How long a site's transaction waits for the chain's answer before its sheet is shown without it. */
export const OWN_SHOP_READ_MS = 1500;

/**
 * Whether the chain is to be asked about a site's transaction (callsUnlistedOwnShop): only for a plain call that is
 * not red already, on a chain that has a shop factory, and only in a build with contract shops. A release build
 * makes no call.
 */
export function ownShopReadWanted(network: Network, d: Decoded): d is Extract<Decoded, { kind: 'contract-call' }> {
  return SHOP_CONTRACT && d.kind === 'contract-call' && !d.redFlag && !d.tokenShaped && !!factoryFor(network.chain.id);
}

/**
 * Whether a site's transaction is a call to a shop the signing account owns, though this phone's list of shops does
 * not name it (audit L17): a shop made on another phone, or one this phone no longer lists. Such a call is red and
 * always asks, as one to a listed shop does (decode's 'own-shop').
 *
 * Asked of the chain (the factory made it, and its owner() is the signer) before the request is put in line, so that
 * what its sheet shows never changes once it is up. A read that fails, or takes longer than `ms`, leaves the request
 * as it was read.
 */
export async function callsUnlistedOwnShop(network: Network, d: Decoded, signer: Address, ms = OWN_SHOP_READ_MS): Promise<boolean> {
  if (!ownShopReadWanted(network, d)) return false;
  const shop = d.to;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    const read = Promise.resolve()
      .then(() => ownsFactoryShop(getClient(network.id), network.chain.id, shop, signer))
      .catch(() => false);
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
