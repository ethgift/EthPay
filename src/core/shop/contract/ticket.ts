// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { getAddress, hashTypedData, isAddress, recoverTypedDataAddress, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';

/**
 * 会計の票 (docs/SHOP_CONTRACT.md): what a till signs for one order, and
 * what the shop's contract checks before it takes the payment. The shapes
 * and the numbers here are the contract's own (contracts/src/Shop.sol);
 * the fixed values in __tests__/ticket.test.ts are the ones the contract's
 * tests hold it to.
 */

/** The contract's name for the chain's own coin. */
export const NATIVE: Address = '0x0000000000000000000000000000000000000000';

export const TICKET_LIMITS = {
  /** Kinds of coupon handed in with one payment (the contract's MAX_USES). */
  uses: 8,
  /** The contract keeps an order's amount in 128 bits. */
  amount: 2n ** 128n - 1n,
  till: 2 ** 32 - 1,
  /** Coupon kinds are numbered from 1 (the contract's MAX_KINDS). */
  kind: 255,
  /** How long a ticket can be paid, in seconds. A cancelled order cannot be paid later than this. */
  ttl: 600,
  /** A ticket that claims to last longer than this is not one of ours. The contract refuses it too (its MAX_TTL, audit L21). */
  maxTtl: 3600,
} as const;

/** Coupons of one kind handed in (burned) with the payment. */
export type Use = { kind: number; amount: bigint };

export type Ticket = {
  /** Chosen at random by the till. Can be paid once. */
  id: bigint;
  till: number;
  /** `NATIVE` for the chain's own coin. */
  token: Address;
  amount: bigint;
  uses: Use[];
  /** Last second (chain time) the ticket can be paid. */
  deadline: number;
  /**
   * Who alone may pay it (audit L19): a till names the customer for an order that gives or takes coupons,
   * so that nobody who sees the QR or the transaction can pay it first and take them. Left out: anyone.
   */
  payer?: Address;
};

export const TICKET_TYPES = {
  Ticket: [
    { name: 'id', type: 'uint256' },
    { name: 'till', type: 'uint32' },
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'useKinds', type: 'uint256[]' },
    { name: 'useAmounts', type: 'uint256[]' },
    { name: 'deadline', type: 'uint64' },
    { name: 'payer', type: 'address' },
  ],
} as const;

/** The ticket as the contract's `Ticket` struct. */
export function ticketArgs(t: Ticket) {
  return {
    id: t.id,
    till: t.till,
    token: t.token,
    amount: t.amount,
    useKinds: t.uses.map((u) => BigInt(u.kind)),
    useAmounts: t.uses.map((u) => u.amount),
    deadline: BigInt(t.deadline),
    payer: t.payer ?? NATIVE,
  };
}

function typed(chainId: number, shop: Address, t: Ticket) {
  return {
    domain: { name: 'EthPay Shop', version: '1', chainId, verifyingContract: shop },
    types: TICKET_TYPES,
    primaryType: 'Ticket' as const,
    message: ticketArgs(t),
  };
}

/** Whether a ticket is one the contract could take at all. The same kind twice is refused: the contract would burn both, which no till means. */
export function validTicket(t: Ticket): boolean {
  if (t.id <= 0n || t.id >= 2n ** 256n) return false;
  if (!Number.isInteger(t.till) || t.till < 0 || t.till > TICKET_LIMITS.till) return false;
  if (t.amount < 0n || t.amount > TICKET_LIMITS.amount) return false;
  if (!Number.isSafeInteger(t.deadline) || t.deadline <= 0) return false;
  if (t.uses.length > TICKET_LIMITS.uses) return false;
  // Nobody in particular is said by leaving it out, never by the zero address: one way to write each ticket.
  if (t.payer !== undefined && (!isAddress(t.payer, { strict: false }) || t.payer === NATIVE)) return false;
  const seen = new Set<number>();
  for (const u of t.uses) {
    if (!Number.isInteger(u.kind) || u.kind < 1 || u.kind > TICKET_LIMITS.kind || seen.has(u.kind)) return false;
    if (u.amount <= 0n || u.amount >= 2n ** 64n) return false;
    seen.add(u.kind);
  }
  return true;
}

/** The chain's clock is far ahead of the phone's: one of the two is wrong (or the RPC says what is not so). */
export class ClocksApart extends RangeError {}

/**
 * The second a ticket's ten minutes start from, at a till (audit L21): the phone's clock, but never
 * behind the chain's and never so far ahead of it that the ticket would claim more than `maxTtl` of
 * chain time. A phone whose clock was set years ahead cannot make a ticket that lasts for years; a
 * chain clock far ahead of the phone's (an RPC that says the year is another) makes no ticket.
 * Without the chain's clock there is no ticket: the register cannot see a payment then anyway.
 */
export function ticketStart(chainNow: number, phoneNow: number): number {
  if (!Number.isFinite(chainNow) || chainNow <= 0) throw new RangeError('No chain time.');
  const phone = Number.isFinite(phoneNow) ? Math.floor(phoneNow) : 0;
  const chain = Math.floor(chainNow);
  if (chain - phone > TICKET_LIMITS.maxTtl) throw new ClocksApart('The chain clock is far ahead of the phone.');
  return Math.min(Math.max(chain, phone), chain + TICKET_LIMITS.maxTtl - TICKET_LIMITS.ttl);
}

/** A new ticket for one order. `now` is in seconds (ticketStart). `payer`: the one customer who may pay it. */
export function newTicket(p: { till: number; token: Address | null; amount: bigint; uses?: Use[]; now: number; payer?: Address | null }): Ticket {
  const t: Ticket = {
    id: BigInt(`0x${bytesToHex(randomBytes(16))}`) || 1n,
    till: p.till,
    token: p.token ? getAddress(p.token) : NATIVE,
    amount: p.amount,
    uses: [...(p.uses ?? [])].sort((a, b) => a.kind - b.kind),
    deadline: Math.floor(p.now) + TICKET_LIMITS.ttl,
    ...(p.payer ? { payer: getAddress(p.payer) } : null),
  };
  if (!validTicket(t)) throw new RangeError('Not a ticket.');
  return t;
}

/** The hash the till signs: the same value as the contract's `ticketDigest`. */
export function ticketDigest(chainId: number, shop: Address, t: Ticket): Hex {
  return hashTypedData(typed(chainId, shop, t));
}

/**
 * Signs a ticket with the till's signing-only key. The key holds no money
 * and signs nothing else: this is the only place it is used.
 */
export async function signTicket(tillKey: Hex, chainId: number, shop: Address, t: Ticket): Promise<Hex> {
  if (!validTicket(t)) throw new RangeError('Not a ticket.');
  return privateKeyToAccount(tillKey).signTypedData(typed(chainId, shop, t));
}

/** Who signed a ticket, or null when the signature is not one. */
export async function ticketSigner(chainId: number, shop: Address, t: Ticket, signature: Hex): Promise<Address | null> {
  // The contract takes 65-byte signatures with a low s only; nothing else is worth a look.
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return null;
  try {
    return getAddress(await recoverTypedDataAddress({ ...typed(chainId, shop, t), signature }));
  } catch {
    return null;
  }
}

/** The address a till's key signs as: what the owner registers in the contract. */
export function tillAddress(tillKey: Hex): Address {
  return privateKeyToAccount(tillKey).address;
}
