import { parseAbi, type Address, type Hex } from 'viem';

import type { NetworkId } from '@/core/chain/networks';
import { chainFee, readCoinBalance } from '@/core/tokens/balances';

import { getClient } from './chainState';

/** Base's GasPriceOracle, an address fixed by the OP Stack. */
const L1_ORACLE = '0x420000000000000000000000000000000000000F' as const;
const l1Abi = parseAbi(['function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)']);
/** More bytes than a transaction has without its data and its signature (about 70). */
const TX_BYTES = 120;

/**
 * What a transaction pays at most beside its gas (audit A4, C296): on Base the fee for the data it puts on Ethereum is
 * taken from the balance too, and is in no gas estimate, so an 「all there is」 that kept back the gas alone was turned
 * away nearly every time. 0 on the other networks, and when it cannot be read (it is about 0.000000001 ETH).
 */
export async function l1FeeMax(networkId: NetworkId, data?: Hex): Promise<bigint> {
  if (networkId !== 'base') return 0n;
  try {
    const size = BigInt(TX_BYTES + (data ? (data.length - 2) / 2 : 0));
    return chainFee(await getClient(networkId).readContract({ address: L1_ORACLE, abi: l1Abi, functionName: 'getL1FeeUpperBound', args: [size] }));
  } catch {
    return 0n;
  }
}

/** What `from` holds of the network's own currency now, and l1FeeMax; null when the balance cannot be read. */
export async function sendFunds(networkId: NetworkId, tx: { from: Address; data?: Hex }): Promise<{ held: bigint; l1: bigint } | null> {
  try {
    const [held, l1] = await Promise.all([readCoinBalance(getClient(networkId), { address: tx.from }), l1FeeMax(networkId, tx.data)]);
    return { held, l1 };
  } catch {
    return null;
  }
}
