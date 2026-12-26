import { getAddress, isAddress, type Address } from 'viem';

/**
 * EIP-681 payment requests, as shown in the receive QR and read by the
 * scanner (docs/SCREENS.md 2-2, 7-3):
 *   ETH:    ethereum:<to>@<chainId>?value=<wei>
 *   ERC-20: ethereum:<token>@<chainId>/transfer?address=<to>&uint256=<units>
 * A bare address (with or without "ethereum:") is a request with no amount.
 */

export type PaymentRequest = {
  to: Address;
  chainId?: number;
  /** null for the network's own currency. */
  token: Address | null;
  /** Smallest unit; undefined when no amount was asked for. */
  amount?: bigint;
};

export function encodePaymentRequest(r: PaymentRequest): string {
  const chain = r.chainId ? `@${r.chainId}` : '';
  if (r.token) {
    const params = [`address=${getAddress(r.to)}`];
    if (r.amount !== undefined) params.push(`uint256=${r.amount.toString()}`);
    return `ethereum:${getAddress(r.token)}${chain}/transfer?${params.join('&')}`;
  }
  const value = r.amount !== undefined ? `?value=${r.amount.toString()}` : '';
  return `ethereum:${getAddress(r.to)}${chain}${value}`;
}

/** Number in a URI: plain integer or scientific ("1.5e18"); must come out whole and non-negative. */
function parseUriNumber(s: string): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?(?:[eE](\d{1,3}))?$/.exec(s);
  if (!m) return null;
  const [, whole, frac = '', exp = '0'] = m;
  const n = BigInt(whole + frac);
  const shift = Number(exp) - frac.length;
  if (shift >= 0) return n * 10n ** BigInt(shift);
  const d = 10n ** BigInt(-shift);
  return n % d === 0n ? n / d : null;
}

/**
 * An address as written in the request. All lower or all upper case carries no
 * checksum and is taken as is; mixed case must match its EIP-55 checksum, the
 * same rule as a typed recipient (checkRecipient), so a one-letter change is
 * refused rather than silently corrected by getAddress.
 */
function toAddress(s: string | null | undefined): Address | null {
  if (!s || !/^0x[0-9a-fA-F]{40}$/.test(s)) return null;
  const body = s.slice(2);
  const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
  if (mixed && !isAddress(s, { strict: true })) return null;
  return getAddress(s);
}

/** Reads a scanned or pasted text. Returns null when it is not a payment request we understand. */
export function parsePaymentRequest(text: string): PaymentRequest | null {
  const s = text.trim();
  const bare = toAddress(s);
  if (bare) return { to: bare, token: null };

  const m = /^ethereum:(?:pay-)?(0x[0-9a-fA-F]{40})(?:@(\d+))?(?:\/([A-Za-z0-9_]+))?(?:\?(.*))?$/.exec(s);
  if (!m) return null;
  const [, target, chain, fn, query = ''] = m;
  const params = new Map<string, string>();
  for (const part of query.split('&').filter(Boolean)) {
    const [k, v = ''] = part.split('=');
    try {
      params.set(decodeURIComponent(k), decodeURIComponent(v));
    } catch {
      return null;
    }
  }
  const chainId = chain ? Number(chain) : undefined;
  if (chainId !== undefined && (!Number.isSafeInteger(chainId) || chainId <= 0)) return null;
  const targetAddr = toAddress(target);
  if (!targetAddr) return null;

  if (!fn) {
    const raw = params.get('value');
    const amount = raw !== undefined ? parseUriNumber(raw) : undefined;
    if (amount === null) return null;
    return { to: targetAddr, chainId, token: null, amount };
  }
  if (fn !== 'transfer') return null;
  const to = toAddress(params.get('address'));
  if (!to) return null;
  const raw = params.get('uint256');
  const amount = raw !== undefined ? parseUriNumber(raw) : undefined;
  if (amount === null) return null;
  return { to, chainId, token: targetAddr, amount };
}
