import { erc20Abi, getAddress, type Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';

import { cleanTokenText } from './lookalike';
import { failedRead } from './readFailure';

export type TokenInfo = { address: Address; name: string; symbol: string; decimals: number };

/** As it reads: NFKC, nothing hidden (audit L11). */
const clean = (s: string, max: number) => cleanTokenText(s, max);

/**
 * Reads name, symbol and decimals from a contract (7-8). Returns null when it
 * is not a usable ERC-20: no code, the calls are turned back, or the values are
 * nonsense. Fails (rejects) when the endpoints could not be asked: that is no
 * word on the address (audit A4-I80).
 *
 * `unreadable` is given back instead of null where the contract did answer, but not as a token does: the call turned
 * back, an answer of another shape, or nonsense. No code and an empty answer stay null (audit A4-L69).
 */
export async function readTokenInfo<T = null>(client: ChainClient, address: string, unreadable: T = null as T): Promise<TokenInfo | null | T> {
  const a = getAddress(address);
  const code = await client.getCode({ address: a });
  if (!code || code === '0x') return null;
  try {
    const [name, symbol, decimals] = await Promise.all([
      client.readContract({ address: a, abi: erc20Abi, functionName: 'name' }).catch(() => ''),
      client.readContract({ address: a, abi: erc20Abi, functionName: 'symbol' }),
      client.readContract({ address: a, abi: erc20Abi, functionName: 'decimals' }),
    ]);
    const s = clean(String(symbol), 12);
    const d = Number(decimals);
    if (!s || !Number.isInteger(d) || d < 0 || d > 36) return unreadable;
    return { address: a, name: clean(String(name), 40) || s, symbol: s, decimals: d };
  } catch (e) {
    const how = failedRead(e);
    if (how === 'not reached') throw e;
    return how === 'no word' ? null : unreadable;
  }
}
