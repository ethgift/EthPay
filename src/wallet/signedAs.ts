import { isAddressEqual, keccak256, parseTransaction, recoverTransactionAddress, type Hex } from 'viem';

import { carriesOwnAuthorization, type TxRequest } from '@/core/chain/fees';

type Signed = Parameters<typeof recoverTransactionAddress>[0]['serializedTransaction'];

/**
 * What the signed bytes `raw` themselves say of a transaction kept in the database, whose rows are not signed (audit
 * A4-I70): its number and its fees. Null unless they are the bytes of `hash`, signed by the account for this chain, and
 * do what `tx` does (a cleanup of left-over keys may remove others than now). Type 4 as well.
 */
export async function signedAs(raw: Hex, hash: Hex, chainId: number, tx: TxRequest): Promise<{ nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | null> {
  try {
    if (keccak256(raw).toLowerCase() !== hash.toLowerCase()) return null;
    const t = parseTransaction(raw as Signed);
    if (t.chainId !== chainId || !t.to || !isAddressEqual(t.to, tx.to) || (t.value ?? 0n) !== tx.value) return null;
    if (!tx.cleanLeftovers && (t.data ?? '0x').toLowerCase() !== (tx.data ?? '0x').toLowerCase()) return null;
    // The account's own authorization is signed with the transaction; one handed in is the same one.
    const auths = ('authorizationList' in t && t.authorizationList) || [];
    const given = tx.authorizationList ?? [];
    if (carriesOwnAuthorization(tx) ? auths.length !== 1 : auths.length !== given.length || auths.some((a, i) => a.r !== given[i].r || a.s !== given[i].s || a.nonce !== given[i].nonce)) return null;
    if (typeof t.maxFeePerGas !== 'bigint') return null;
    if (!isAddressEqual(await recoverTransactionAddress({ serializedTransaction: raw as Signed }), tx.from)) return null;
    // Left out of the bytes when 0.
    return { nonce: t.nonce ?? 0, maxFeePerGas: t.maxFeePerGas, maxPriorityFeePerGas: t.maxPriorityFeePerGas ?? 0n };
  } catch {
    return null;
  }
}
