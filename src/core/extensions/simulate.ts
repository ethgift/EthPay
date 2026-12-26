// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { BaseError, decodeAbiParameters, getAddress, type Abi, type Address, type Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { TxRequest } from '@/core/chain/fees';

import type { RecipeFunction } from './recipe';
import type { RunEnv } from './run';

/**
 * Trying a recipe's transactions before the owner confirms them
 * (docs/AI_EXTENSIONS.md: 実行の前にシミュレーションし、「出ていくもの、
 * 入ってくるもの」を確認シートに出す). Nothing here signs or sends.
 */

/** One asset of the owner's that the run changes. `token` is null for the network's own coin. */
export type AssetChange = { token: Address | null; symbol: string | null; decimals: number | null; diff: bigint };

/**
 * `reason`: what a failed call said, as revertReason reads it. `code`: the kind of error, the first four bytes of what
 * it returned (0x08c379a0 when `reason` is the contract's own words, Error(string)); shown alone where the contract's
 * words are not (decision D149).
 */
export type StepOutcome = { status: 'success' | 'failure'; reason?: string; code?: Hex };

export type Simulation =
  /** Every step was run in order on the node (eth_simulateV1): what would go out and come in is known. */
  | { kind: 'full'; steps: StepOutcome[]; changes: AssetChange[] }
  /** The node cannot simulate: only whether the first step would fail is known (eth_call). */
  | { kind: 'first-only'; first: StepOutcome }
  /** Nothing could be tried (no answer from any node). */
  | { kind: 'none' };

/** viem's stand-in address for the network's own coin in asset changes. */
const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

/** The kind of error a reverted call returned: its first four bytes, when there are any. */
export const errorCode = (data: Hex | undefined): Hex | undefined => (data && data.length >= 10 ? (data.slice(0, 10).toLowerCase() as Hex) : undefined);

/** What a failed step comes to: the reason a person can read, and the kind of error. */
const failure = (data: Hex | undefined): StepOutcome => {
  const reason = revertReason(data);
  const code = errorCode(data);
  return { status: 'failure', ...(reason ? { reason } : null), ...(code ? { code } : null) };
};

/** What a reverted call said, if it said anything a person can read. */
export function revertReason(data: Hex | undefined): string | undefined {
  if (!data || data === '0x') return undefined;
  try {
    if (data.startsWith('0x08c379a0')) return String(decodeAbiParameters([{ type: 'string' }], `0x${data.slice(10)}`)[0]).slice(0, 400);
    if (data.startsWith('0x4e487b71')) {
      const code = Number(decodeAbiParameters([{ type: 'uint256' }], `0x${data.slice(10)}`)[0]);
      return code === 0x11 ? 'arithmetic overflow' : code === 0x12 ? 'division by zero' : code === 0x01 ? 'assertion failed' : `panic 0x${code.toString(16)}`;
    }
  } catch {
    // fall through to the selector
  }
  return data.length >= 10 ? `error ${data.slice(0, 10)}` : undefined;
}

export async function simulate(client: ChainClient, account: Address, txs: TxRequest[]): Promise<Simulation> {
  if (!txs.length) return { kind: 'none' };
  try {
    const r = await client.simulateCalls({
      account,
      calls: txs.map((tx) => ({ to: tx.to, data: tx.data, value: tx.value })),
      traceAssetChanges: true,
    });
    const steps: StepOutcome[] = r.results.map((x) => {
      if (x.status === 'success') return { status: 'success' };
      return failure(x.data as Hex | undefined);
    });
    const changes: AssetChange[] = r.assetChanges
      .filter((c) => c.value.diff !== 0n)
      .map((c) => {
        const native = c.token.address.toLowerCase() === NATIVE;
        return {
          token: native ? null : getAddress(c.token.address),
          symbol: native ? null : (c.token.symbol?.slice(0, 12) ?? null),
          decimals: native ? 18 : typeof c.token.decimals === 'number' ? c.token.decimals : null,
          diff: c.value.diff,
        };
      });
    return { kind: 'full', steps, changes };
  } catch {
    // The node has no eth_simulateV1 (or did not answer): try the first step alone.
  }
  const [tx] = txs;
  try {
    await client.call({ account, to: tx.to, data: tx.data, value: tx.value });
    return { kind: 'first-only', first: { status: 'success' } };
  } catch (e) {
    const data = revertData(e);
    if (data === null) return { kind: 'none' };
    return { kind: 'first-only', first: failure(data) };
  }
}

/** The revert data of a failed eth_call; '0x' for a revert that said nothing; null when the failure was not a revert. */
function revertData(e: unknown): Hex | null {
  if (!(e instanceof BaseError)) return null;
  const withData = e.walk((x) => typeof (x as { data?: unknown }).data === 'string' && /^0x[0-9a-fA-F]*$/.test((x as { data: string }).data)) as { data?: Hex } | null;
  if (withData?.data) return withData.data;
  const reverted = e.walk((x) => (x as { name?: string }).name === 'ExecutionRevertedError' || /revert/i.test((x as Error).message ?? ''));
  return reverted ? '0x' : null;
}

/** Whether every step that could be tried would go through. */
export function wouldFail(s: Simulation): StepOutcome | null {
  if (s.kind === 'full') return s.steps.find((x) => x.status === 'failure') ?? null;
  if (s.kind === 'first-only') return s.first.status === 'failure' ? s.first : null;
  return null;
}

/** The runner's reads, made on a node. */
export function chainReader(client: ChainClient): RunEnv['read'] {
  return (call: { to: Address; function: RecipeFunction; args: unknown[] }) =>
    client.readContract({ address: call.to, abi: [call.function] as Abi, functionName: call.function.name, args: call.args });
}
