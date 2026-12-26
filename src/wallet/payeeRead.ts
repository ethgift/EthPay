import { getAddress, isAddressEqual, parseAbi, zeroAddress, type Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { Network } from '@/core/chain/networks';
import type { PayeeCheck } from '@/core/decode/payee';
import { failedRead } from '@/core/tokens/readFailure';

import { opinions } from './opinions';
import { POSITION_READ_MS } from './positionRead';

const ABI = parseAbi([
  'function asset() view returns (address)',
  'function positionManager() view returns (address)',
  'function token() view returns (address)',
  'function underlying() view returns (address)',
  'function treasury() view returns (address)',
  'function nonfungiblePositionManager() view returns (address)',
  'function SUSHI() view returns (address)',
  'function STAKED_TOKEN() view returns (address)',
  'function delegator() view returns (address)',
  'function limitIncreaser() view returns (address)',
  'function accountant() view returns (address)',
  'function lp_token() view returns (address)',
  'function stakeToken() view returns (address)',
  'function mevEscrow() view returns (address)',
  'function pot() view returns (address)',
  'function vat() view returns (address)',
]);

/** Whether one RPC says the contract answers `is` with an address: not one without it, or with a bad answer. null when the RPC said nothing. */
async function answers(c: ChainClient, to: Address, is: PayeeCheck['is']): Promise<boolean | null> {
  try {
    return !isAddressEqual(getAddress(await c.readContract({ address: to, abi: ABI, functionName: is })), zeroAddress);
  } catch (e) {
    return failedRead(e) === 'not reached' ? null : false;
  }
}

/**
 * Whom a site's call pays, of those it may (payeesToCheck): those whose question the contract answers, together, asked
 * of every RPC of the network (opinions) side by side. A yes from any one of them is enough, at once when nobody else
 * could be added: one RPC cannot hide a vault while another answers. null when the contract answers none of them: the
 * call then stays as it was read (audit A4-L46). 'unknown' when no RPC said anything of one of them by `ms`: slow, or
 * over a limit, they said nothing of a vault either, and all that is in it would have gone on a blue sheet (A4-J174).
 * `open` with a yes, when that one would pay somebody else besides (audit A4-J233). Never throws, and never waits longer
 * than `ms`, as long as for a position (the swipe waits for the fee as well).
 */
export function paidPayee(network: Network, to: Address, checks: readonly PayeeCheck[], ms = POSITION_READ_MS): Promise<PayeeCheck | 'unknown' | null> {
  return new Promise((resolve) => {
    const yes = new Set<PayeeCheck>();
    const said = new Set<PayeeCheck>();
    const paid = (list: Iterable<PayeeCheck>) => [...new Set([...list].flatMap((x) => [x.payee, ...(x.more ?? [])]))];
    const end = () => {
      clearTimeout(timer);
      const [first] = yes;
      if (!first) return resolve(said.size < checks.length ? 'unknown' : null);
      const [payee, ...more] = paid(yes);
      const open = paid(checks.filter((x) => !said.has(x))).some((a) => a !== payee && !more.includes(a));
      resolve(yes.size > 1 || open ? { ...first, payee, ...(more.length ? { more } : null), ...(open ? { open: true as const } : null) } : first);
    };
    const timer = setTimeout(end, ms);
    const all = paid(checks).length;
    let clients: ChainClient[] = [];
    try {
      clients = opinions(network);
    } catch {
      // No RPC to ask: no word.
    }
    let left = clients.length * checks.length;
    if (!left) return end();
    for (const c of clients) {
      for (const check of checks) {
        void answers(c, to, check.is).then((ok) => {
          left -= 1;
          if (ok !== null) said.add(check);
          if (ok) yes.add(check);
          if (!left || paid(yes).length === all) end();
        });
      }
    }
  });
}
