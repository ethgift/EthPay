// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { encodeFunctionData, erc20Abi, size, stringToHex, type Address, type Hex } from 'viem';

import type { TxRequest } from '@/core/chain/fees';

import { shopAbi, shopFactoryAbi } from './abi';
import { factoryFor, type Rule } from './chain';
import { NATIVE, ticketArgs, type Ticket } from './ticket';

/**
 * The transactions of a contract shop (docs/SHOP_CONTRACT.md), as plain
 * requests: who sends, to which contract, with what. Nothing here signs or
 * sends. Each is one call to the shop's contract, to its factory, or (for
 * an allowance of exactly the amount) to the token.
 */

const call = (from: Address, to: Address, data: Hex, value = 0n): TxRequest => ({ from, to, value, data });

export type ShopInit = { name: string; payout: Address; tokens: (Address | null)[]; till: number; tillSigner: Address };

/** Making a shop: a clone of the factory's template, set up in the same transaction. */
export function createShopTx(from: Address, chainId: number, init: ShopInit, salt: Hex): TxRequest {
  const factory = factoryFor(chainId);
  if (!factory) throw new Error('No factory on this chain.');
  const args = { name: init.name, payout: init.payout, tokens: init.tokens.map((t) => t ?? NATIVE), till: init.till, tillSigner: init.tillSigner };
  return call(from, factory, encodeFunctionData({ abi: shopFactoryAbi, functionName: 'create', args: [args, salt] }));
}

/** Paying a ticket. With the chain's own coin the amount goes with the call; with a token the shop must already be allowed to move it. */
export function payTx(from: Address, shop: Address, t: Ticket, signature: Hex): TxRequest {
  const data = encodeFunctionData({ abi: shopAbi, functionName: 'pay', args: [ticketArgs(t), signature] });
  return call(from, shop, data, t.token === NATIVE ? t.amount : 0n);
}

/** Paying a ticket in a token whose allowance comes from the payer's own signature (EIP-2612). */
export function payWithPermitTx(from: Address, shop: Address, t: Ticket, signature: Hex, permit: { deadline: bigint; v: number; r: Hex; s: Hex }): TxRequest {
  if (t.token === NATIVE) throw new RangeError('The chain coin needs no allowance.');
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'payWithPermit', args: [ticketArgs(t), signature, permit.deadline, permit.v, permit.r, permit.s] }));
}

/** Allowing the shop to move exactly this much of a token. Never more: an unlimited allowance is not made. */
export function allowTx(from: Address, token: Address, shop: Address, amount: bigint): TxRequest {
  return call(from, token, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [shop, amount] }));
}

/** Handing coupons of a transferable kind to someone else. */
export function handOverTx(from: Address, shop: Address, to: Address, kind: number, amount: bigint): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'safeTransferFrom', args: [from, to, BigInt(kind), amount, '0x'] }));
}

// ---- the owner's settings ----

/** Takes back a payout address that was asked for and is waiting (audit L17). */
export function cancelPayoutTx(from: Address, shop: Address): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'cancelPayout' }));
}

/** Takes back an offer of the shop to another owner that is waiting (audit L17). */
export function cancelOwnerOfferTx(from: Address, shop: Address): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'transferOwnership', args: [NATIVE] }));
}

export function setTillTx(from: Address, shop: Address, till: number, signer: Address | null): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'setTill', args: [till, signer ?? NATIVE] }));
}

export function addKindTx(from: Address, shop: Address, kind: { name: string; transferable: boolean; expiresAt: number }): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'addKind', args: [kind.name, kind.transferable, BigInt(kind.expiresAt)] }));
}

export function stopKindTx(from: Address, shop: Address, kind: number, stopped: boolean): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'stopKind', args: [BigInt(kind), stopped] }));
}

export function setRulesTx(from: Address, shop: Address, token: Address | null, rules: Rule[]): TxRequest {
  const args = rules.map((r) => ({ kind: BigInt(r.kind), min: r.min, per: r.per, fixedAmount: r.fixedAmount, each: r.each, cap: r.cap }));
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'setRules', args: [token ?? NATIVE, args] }));
}

export function giveTx(from: Address, shop: Address, to: Address, kind: number, amount: bigint): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'give', args: [to, BigInt(kind), amount] }));
}

export function publishMenuTx(from: Address, shop: Address, data: Hex): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'publishMenu', args: [data] }));
}

export function setClosedTx(from: Address, shop: Address, closed: boolean): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'setClosed', args: [closed] }));
}

export function setNameTx(from: Address, shop: Address, name: string): TxRequest {
  return call(from, shop, encodeFunctionData({ abi: shopAbi, functionName: 'setName', args: [name] }));
}

/**
 * Whether a text can be a shop's or a coupon's name in the contract: 1 to
 * 120 bytes, with no quotation mark, backslash or control character (the
 * contract's `_checkText`).
 */
export function contractText(text: string): boolean {
  const bytes = size(stringToHex(text));
  if (bytes === 0 || bytes > 120) return false;
  // Every byte of a character above U+007F is 0x80 or more, so looking at the characters is looking at the bytes.
  return !/[\u0000-\u001f"\\\u007f]/.test(text);
}

/** A rule the contract would take: it names a kind, starts above nothing, and can give something. */
export function validRule(r: Rule, kindCount: number): boolean {
  const u64 = 2n ** 64n;
  if (!Number.isInteger(r.kind) || r.kind < 1 || r.kind > kindCount) return false;
  if (r.min <= 0n || r.min >= 2n ** 256n || r.per < 0n || r.per >= 2n ** 256n) return false;
  if (r.fixedAmount < 0n || r.fixedAmount >= u64 || r.each < 0n || r.each >= u64 || r.cap < 0n || r.cap >= u64) return false;
  return r.fixedAmount > 0n || (r.per > 0n && r.each > 0n);
}
