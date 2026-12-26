import { getAddress, isAddressEqual, zeroAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { CALIBUR, isSponsoredChain } from './calibur';
import { batchDigest, batchTypedData, checkBatch, checkDomain, type CaliburDomain, type Cleanup, type Order, type SignedBatch } from './payment';
import type { SignedAuthorizationParts } from './qr';

/**
 * Every EIP-7702 signature the wallet makes is made here, and nowhere else (release condition 3; a test reads the code
 * for any other use of signAuthorization). There are two:
 *
 * - the delegation to Calibur v1.0.0: its address is fixed here and cannot be passed in, and its chain is one of
 *   sponsoredChains() (mainnet; Sepolia too in a development build), never 0. The caller has
 *   read the code at that address and found the pinned hash (account.delegateCodeHolds) first. Made only for the
 *   payment screen of a register's 「手数料はお店」 QR, with the payment signature, in one swipe;
 * - its removal (a delegation to the zero address), when the owner chooses 「委任を取り消す」 in the address's settings.
 */

/** Signs the delegation to Calibur v1.0.0 on `chainId` (one of sponsoredChains), for the account's transaction number `nonce`. */
export async function signDelegation(key: Hex, chainId: number, nonce: number): Promise<SignedAuthorizationParts> {
  if (!isSponsoredChain(chainId)) throw new RangeError('Not a chain the shop can pay the fee on.');
  if (!Number.isSafeInteger(nonce) || nonce < 0) throw new RangeError('Not a transaction number.');
  const a = privateKeyToAccount(key);
  const s = await a.signAuthorization({ chainId, address: CALIBUR.address, nonce });
  return { nonce, yParity: s.yParity === 1 ? 1 : 0, r: s.r, s: s.s };
}

/**
 * Signs the removal of the account's delegation (to the zero address) for `chainId`, for transaction number `nonce`:
 * sent by the account itself, the number is the one after its own transaction's.
 */
export async function signRemoval(key: Hex, chainId: number, nonce: number) {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new RangeError('No chain.');
  if (!Number.isSafeInteger(nonce) || nonce < 0) throw new RangeError('Not a transaction number.');
  return privateKeyToAccount(key).signAuthorization({ chainId, address: zeroAddress, nonce });
}

/**
 * Signs one payment (and, when the account is not on Calibur v1.0.0 yet, the delegation with it). The batch is checked
 * again here (release condition 4), against what was read from the chain, before the key signs anything.
 */
export async function signPayment(
  key: Hex,
  p: { account: Address; order: Order; domain: CaliburDomain; batch: SignedBatch; read: Cleanup; delegateNonce: number | null },
): Promise<{ signature: Hex; digest: Hex; authorization?: SignedAuthorizationParts }> {
  const a = privateKeyToAccount(key);
  if (!isAddressEqual(a.address, p.account)) throw new Error('Key does not match the account.');
  const domain = checkDomain(p.domain, getAddress(p.account), p.order.chainId);
  checkBatch(p.batch, { account: p.account, order: p.order, read: p.read });
  const authorization = p.delegateNonce === null ? undefined : await signDelegation(key, p.order.chainId, p.delegateNonce);
  const signature = await a.signTypedData(batchTypedData(domain, p.batch));
  return { signature, digest: batchDigest(domain, p.batch), ...(authorization ? { authorization } : null) };
}
