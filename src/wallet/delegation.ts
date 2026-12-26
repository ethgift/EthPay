import { useEffect, useState } from 'react';
import type { Address, Hex } from 'viem';

import { getClient, useNetwork } from './chainState';

/** EIP-7702's mark in an account's code: 0xef0100 and the delegate's 20 bytes. */
export function isDelegation(code: Hex | undefined | null): boolean {
  return typeof code === 'string' && /^0xef0100[0-9a-f]{40}$/i.test(code);
}

/**
 * Whether `address` is delegated (EIP-7702) on the network in use, as the RPC the app reads balances from says: shown
 * on the account's screen as a plain status line, not as a notice (the owner's decision D97 of 2026-12-13, with
 * docs/EIP7702.md's decision 9 and pre-release condition 5). Only that RPC is asked, which already knows the
 * addresses: a site's call to the account itself is weighed by codeRead.codeAt, which asks every RPC. False while
 * asking, when it cannot say, and for null.
 */
export function useDelegated(address: Address | null): boolean {
  const [network] = useNetwork();
  const key = address ? `${network.id}:${address.toLowerCase()}` : null;
  const [said, setSaid] = useState<{ key: string; delegated: boolean } | null>(null);
  useEffect(() => {
    if (!key || !address) return;
    let live = true;
    Promise.resolve()
      .then(() => getClient(network.id).getCode({ address }))
      .then(
        (code) => live && setSaid({ key, delegated: isDelegation(code) }),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [key, address, network.id]);
  return !!key && said?.key === key && said.delegated;
}
