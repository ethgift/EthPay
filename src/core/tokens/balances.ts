import { erc20Abi, maxUint256, type Address, type GetBalanceParameters } from 'viem';

import type { ChainClient } from '@/core/chain/client';

import type { Token } from './registry';

/** Balances by token id. A token whose read failed is left out. */
export type Balances = Record<string, bigint>;

/**
 * Whether the last read got no answer for a token's balance: nothing could be read ('stale', 'error'), or its own read
 * failed while others came back (`unread`, wallet/chainState useBalances). The number shown for it, if there is one, is
 * then the one from before: drawn grey, with 「更新できませんでした」, and never taken for what is held now (the fee
 * said to be short). With no number from before it is 「—」, never 0 (audit A4-L38).
 */
export function balanceUnread(read: { status?: string; unread?: readonly string[] }, id: string): boolean {
  return read.status === 'stale' || read.status === 'error' || !!read.unread?.includes(id);
}

/**
 * The network's own coin held at an address, as the RPC says. viem's getBalance takes whatever the node answers
 * (`BigInt(balance)`, no bound): a hex of a million digits, a decimal string, a negative one. No chain can hold a
 * balance below 0 or above a uint256, so such an answer is a failed read, as if the read had thrown (audit A2-L18):
 * no balance after it (the card, the slider, the sums) has more than 78 digits, and a legitimate user never sees it.
 * A token's balanceOf needs no such check: it is read as one uint256 word.
 */
export async function readCoinBalance(client: Pick<ChainClient, 'getBalance'>, args: GetBalanceParameters): Promise<bigint> {
  const value = await client.getBalance(args);
  if (value < 0n || value > maxUint256) throw new Error('No chain can hold this balance.');
  return value;
}

/**
 * A fee or gas price as the RPC gave it (a gas price, a base fee, a tip, a max fee per gas), or the gas a fee is priced
 * on. viem takes whatever the node answers for these too (`BigInt(…)`, no bound, no sign check): a base fee of '-' and
 * 40,000 nines gave a max fee per gas below 0, and the send screen's slider a max of 40,005 digits. No chain charges
 * below 0 or above a uint256, so such a number throws, as a read that throws does (audit A2-L18), and a legitimate user
 * never sees it. `atLeast` raises the floor: a max fee per gas is never under its own tip (viem adds the tip to 1.2 ×
 * the base fee, so a max fee under the tip was made from a base fee below 0).
 */
export function chainFee(value: bigint, atLeast = 0n): bigint {
  if (typeof value !== 'bigint' || value < atLeast || value > maxUint256) throw new Error('No chain can charge this fee.');
  return value;
}

/**
 * Reads every balance in one round of requests. Throws only when nothing
 * could be read (the network is down); one bad token does not hide the rest:
 * it is left out, which says that it was not read, not that nothing is held.
 */
export async function fetchBalances(client: ChainClient, owner: Address, tokens: Token[]): Promise<Balances> {
  const results = await Promise.allSettled(
    tokens.map((t) =>
      t.address
        ? client.readContract({ address: t.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] })
        : readCoinBalance(client, { address: owner }),
    ),
  );
  const out: Balances = {};
  let ok = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      out[tokens[i].id] = r.value;
      ok++;
    }
  });
  if (ok === 0 && tokens.length) {
    const first = results.find((r) => r.status === 'rejected');
    throw first && first.status === 'rejected' ? first.reason : new Error('No balances.');
  }
  return out;
}
