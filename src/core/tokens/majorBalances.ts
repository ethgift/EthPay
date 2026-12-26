import { erc20Abi, type Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';

import type { MajorToken } from './majorList';

/** Balances of major tokens by their key (`${network}:${address}`). A token whose read failed is left out. */
export type MajorBalances = Record<string, bigint>;

/**
 * Bytes of calls packed into one eth_call of Multicall3 (viem counts each call's own calldata, 36 bytes for a
 * balanceOf): about 450 reads, so a whole list (at most MAX_MAJOR) is one call. Each of Ethereum's public RPCs took
 * the list this way (checked 2026-12-16: publicnode, dRPC, Tenderly).
 */
export const MAJOR_BATCH_BYTES = 16_384;
/**
 * Multicall3 on the chains whose list a network added by hand takes (majorList BY_CHAIN): such a network's chain names
 * none. The same address on each, checked there by scripts/token-list.mjs.
 */
const MULTICALL3_ON: Readonly<Record<number, Address>> = {
  42161: '0xcA11bde05977b3631167028862bE2a173976CA11',
  4663: '0xcA11bde05977b3631167028862bE2a173976CA11',
};

/** Without Multicall3 (a fresh local chain): this many reads at a time, one request each round. */
const PLAIN_ROUND = 25;

/**
 * Reads what `owner` holds of each major token, in as few requests as the chain allows: through Multicall3 when the
 * chain has it (every network that has a list), each read able to fail alone. The RPC learns the address, as from the
 * wallet's own balance reads, and that the app asks about the list's tokens, which is the same for everyone.
 * Throws only when nothing could be read.
 */
export async function readMajorBalances(
  client: Pick<ChainClient, 'chain' | 'multicall' | 'readContract'>,
  owner: Address,
  tokens: readonly MajorToken[],
): Promise<MajorBalances> {
  if (!tokens.length) return {};
  const out: MajorBalances = {};
  let ok = 0;
  let firstError: unknown;
  const take = (t: MajorToken, value: unknown) => {
    // balanceOf is one uint256 word; anything else is not a balance.
    if (typeof value === 'bigint' && value >= 0n) {
      out[t.key] = value;
      ok++;
    }
  };
  const multicall = client.chain?.contracts?.multicall3?.address ?? (client.chain ? MULTICALL3_ON[client.chain.id] : undefined);
  if (multicall) {
    const results = await client.multicall({
      multicallAddress: multicall,
      allowFailure: true,
      batchSize: MAJOR_BATCH_BYTES,
      contracts: tokens.map((t) => ({
        address: t.address,
        abi: erc20Abi,
        functionName: 'balanceOf' as const,
        args: [owner] as const,
      })),
    });
    results.forEach((r, i) => {
      if (r.status === 'success') take(tokens[i], r.result);
      else firstError ??= r.error;
    });
  } else {
    for (let at = 0; at < tokens.length; at += PLAIN_ROUND) {
      const round = tokens.slice(at, at + PLAIN_ROUND);
      const results = await Promise.allSettled(
        round.map((t) =>
          client.readContract({
            address: t.address,
            abi: erc20Abi,
            functionName: 'balanceOf',
            args: [owner],
          }),
        ),
      );
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') take(round[i], r.value);
        else firstError ??= r.reason;
      });
    }
  }
  if (ok === 0) throw firstError instanceof Error ? firstError : new Error('No balances.');
  return out;
}
