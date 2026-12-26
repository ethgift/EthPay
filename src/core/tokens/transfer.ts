import { encodeFunctionData, erc20Abi, getAddress, isAddress, keccak256, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { ChainClient } from '@/core/chain/client';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { CALIBUR } from '@/core/sponsored/calibur';
import { checkCleanupData } from '@/core/sponsored/cleanup';
import { signDelegation, signRemoval } from '@/core/sponsored/sign';

import { ZERO_ADDRESS, type Token } from './registry';

export type RecipientCheck =
  | { ok: true; address: Address }
  | { ok: false; reason: 'format' | 'checksum' | 'zero' | 'token-contract' | 'self' };

/**
 * Checks a typed or pasted recipient (docs/SCREENS.md 2-3 ①): the format,
 * the checksum when mixed case is used, and never the zero address or the
 * token contract itself (a common way to lose tokens).
 */
export function checkRecipient(input: string, tokens: Token[], self?: Address): RecipientCheck {
  const s = input.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return { ok: false, reason: 'format' };
  const mixed = s.slice(2) !== s.slice(2).toLowerCase() && s.slice(2) !== s.slice(2).toUpperCase();
  if (mixed && !isAddress(s, { strict: true })) return { ok: false, reason: 'checksum' };
  const address = getAddress(s);
  if (address === ZERO_ADDRESS) return { ok: false, reason: 'zero' };
  if (tokens.some((t) => t.address && getAddress(t.address) === address)) return { ok: false, reason: 'token-contract' };
  if (self && getAddress(self) === address) return { ok: false, reason: 'self' };
  return { ok: true, address };
}

/** The transaction for sending `amount` of `token` (smallest unit) to `to`. */
export function buildTransfer(token: Token, from: Address, to: Address, amount: bigint): TxRequest {
  if (amount <= 0n) throw new RangeError('Amount must be positive.');
  if (!token.address) return { from, to, value: amount };
  return {
    from,
    to: token.address,
    value: 0n,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }),
  };
}

/**
 * Most that can be sent. For the network's own currency the fee comes out
 * of the same balance, so the worst-case fee is kept back.
 */
export function maxSendable(token: Token, balance: bigint, maxFee: bigint | null): bigint {
  if (token.address) return balance;
  const left = balance - (maxFee ?? 0n);
  return left > 0n ? left : 0n;
}

/**
 * Signs without sending, with a transaction number (nonce) the caller
 * chose: the bytes, and the hash the transaction will have. Bytes signed
 * for one number can be sent any number of times, and so can other bytes
 * signed for that same number: at most one transaction ever comes of them.
 * Used where a step may have to be sent again without it running twice.
 * The app never sends any other way: the number comes from the allocator
 * (src/wallet/nonces.ts) and the bytes are written down before they go
 * (src/wallet/txActivity.ts, sendNow). `expectedChainId` is the chain the
 * transaction is for: a client of any other chain is refused, so nothing
 * is signed for a chain it was not approved on (audit A2-M6).
 */
export async function signWithNonce(client: ChainClient, privateKey: Hex, tx: TxRequest, fee: FeeQuote, nonce: number, expectedChainId: number): Promise<{ raw: Hex; hash: Hex }> {
  const account = privateKeyToAccount(privateKey);
  if (getAddress(account.address) !== getAddress(tx.from)) throw new Error('Key does not match the sender.');
  const chainId = client.chain?.id;
  if (!chainId) throw new Error('Client has no chain.');
  if (chainId !== expectedChainId) throw new Error('Wrong chain.');
  const common = { chainId, nonce, to: tx.to, value: tx.value, data: tx.data, gas: fee.gas, maxFeePerGas: fee.maxFeePerGas, maxPriorityFeePerGas: fee.maxPriorityFeePerGas };
  // A customer's delegation that a register sends with the customer's payment (src/core/sponsored): type 4. Only for
  // the chain the delegation was signed for.
  let auths = tx.authorizationList;
  if (auths?.length && auths.some((a) => a.chainId !== chainId)) throw new Error('Wrong chain.');
  // 「委任を取り消す」: a send of nothing to itself, the removal signed for the number after this one (the sender's own
  // number goes up before the authorization is looked at).
  if (tx.removeDelegation) {
    if (auths?.length || getAddress(tx.to) !== getAddress(tx.from) || tx.value !== 0n || (tx.data && tx.data !== '0x')) throw new Error('Not a removal.');
    auths = [await signRemoval(privateKey, chainId, nonce + 1)];
  }
  // 「残った鍵を消す」 (D153): to itself, nothing sent, only removals (checkCleanupData), and the delegation to Calibur
  // v1.0.0 signed for the number after this one, so that only this very transaction can use it.
  if (tx.cleanLeftovers) {
    if (auths?.length || tx.removeDelegation || getAddress(tx.to) !== getAddress(tx.from) || tx.value !== 0n || !tx.data) throw new Error('Not a cleanup.');
    checkCleanupData(getAddress(tx.from), tx.data);
    const d = await signDelegation(privateKey, chainId, nonce + 1);
    auths = [{ address: CALIBUR.address, chainId, nonce: d.nonce, r: d.r, s: d.s, yParity: d.yParity }];
  }
  const raw = auths?.length ? await account.signTransaction({ ...common, type: 'eip7702', authorizationList: auths }) : await account.signTransaction({ ...common, type: 'eip1559' });
  return { raw, hash: keccak256(raw) };
}

export type SendOutcome = 'confirmed' | 'failed' | 'pending';

/**
 * Waits for the receipt. 'pending' when it is not mined within `timeoutMs` (it may still land).
 *
 * When another transaction with the same number got in instead, the wait ends with that one's receipt. Only one
 * signed again with a higher fee for the same call (viem's 'repriced') speaks for this one; any other (a cancel to
 * oneself, or another call) means this one never ran, and its receipt says nothing of it: 'pending' then, and the
 * activity list, which knows of the cancel, ends the row (txActivity finish). Before, a cancel that got in was taken
 * as this send gone through, and the home list said 送りました for money that never left.
 */
export async function waitForOutcome(client: ChainClient, hash: Hex, timeoutMs = 120_000): Promise<SendOutcome> {
  try {
    let repriced = false;
    const r = await client.waitForTransactionReceipt({
      hash,
      timeout: timeoutMs,
      pollingInterval: 2_000,
      onReplaced: (x) => {
        repriced = x.reason === 'repriced';
      },
    });
    if (r.transactionHash.toLowerCase() !== hash.toLowerCase() && !repriced) return 'pending';
    return r.status === 'success' ? 'confirmed' : 'failed';
  } catch {
    return 'pending';
  }
}

export function isAddressLike(s: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(s.trim());
}
