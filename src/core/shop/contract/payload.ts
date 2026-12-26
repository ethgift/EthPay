// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { getAddress, isAddress, type Address, type Hex } from 'viem';

import { NATIVE, TICKET_LIMITS, validTicket, type Ticket, type Use } from './ticket';

/**
 * What the QR codes of a contract shop carry (docs/SHOP_CONTRACT.md). The
 * form is EthPay's own: other wallets' forms cannot carry a till's
 * signature. Three kinds:
 *
 *   ethpay:pay?v=1&c=<chain>&s=<shop>&i=<id>&n=<till>&t=<token>&a=<amount>&u=<kind>x<n>,…&d=<deadline>&p=<payer>&g=<signature>
 *     an order to pay: the ticket and the till's signature (`p`, the one customer who may pay it, only when named)
 *   ethpay:till?v=1&a=<address>&k=<challenge>
 *     a staff phone's signing address, shown to the owner, with a new random value each time
 *   ethpay:join?v=1&c=<chain>&s=<shop>&n=<till>&k=<challenge>
 *     the shop and the till number, shown by the owner to that phone, with the value that phone showed: a phone
 *     joins only by the answer to its own QR (audit L23)
 *
 * Reading is strict: one version, every field in its exact shape, nothing
 * twice. Anything else is not read at all.
 */
export const PAYLOAD_VERSION = 1;

export type PayPayload = { kind: 'pay'; chainId: number; shop: Address; ticket: Ticket; signature: Hex };
export type TillPayload = { kind: 'till'; signer: Address; challenge: string };
export type JoinPayload = { kind: 'join'; chainId: number; shop: Address; till: number; challenge: string };
export type ShopPayload = PayPayload | TillPayload | JoinPayload;

const DEC = /^(?:0|[1-9]\d{0,38})$/;
const HEX_ID = /^[0-9a-f]{1,64}$/;
const SIG = /^[0-9a-f]{130}$/;
/** The random value a staff phone shows with its address, and gets back in the shop's QR (audit L23). */
export const CHALLENGE = /^[0-9a-f]{16}$/;

const address = (v: string | undefined): Address | null => (v && /^0x[0-9a-fA-F]{40}$/.test(v) && isAddress(v, { strict: false }) ? getAddress(v) : null);
const chain = (v: string | undefined): number | null => {
  if (!v || !/^[1-9]\d{0,14}$/.test(v)) return null;
  return Number(v);
};
const tillNumber = (v: string | undefined): number | null => {
  if (!v || !/^(?:0|[1-9]\d{0,9})$/.test(v)) return null;
  const n = Number(v);
  return n <= TICKET_LIMITS.till ? n : null;
};

export function encodePay(p: Omit<PayPayload, 'kind'>): string {
  const t = p.ticket;
  const parts = [
    `v=${PAYLOAD_VERSION}`,
    `c=${p.chainId}`,
    `s=${getAddress(p.shop)}`,
    `i=${t.id.toString(16)}`,
    `n=${t.till}`,
    `t=${t.token === NATIVE ? '0' : getAddress(t.token)}`,
    `a=${t.amount.toString()}`,
    ...(t.uses.length ? [`u=${t.uses.map((u) => `${u.kind}x${u.amount.toString()}`).join(',')}`] : []),
    `d=${t.deadline}`,
    ...(t.payer ? [`p=${getAddress(t.payer)}`] : []),
    `g=${p.signature.slice(2).toLowerCase()}`,
  ];
  return `ethpay:pay?${parts.join('&')}`;
}

export function encodeTill(signer: Address, challenge: string): string {
  if (!CHALLENGE.test(challenge)) throw new RangeError('Not a challenge.');
  return `ethpay:till?v=${PAYLOAD_VERSION}&a=${getAddress(signer)}&k=${challenge}`;
}

export function encodeJoin(p: Omit<JoinPayload, 'kind'>): string {
  if (!CHALLENGE.test(p.challenge)) throw new RangeError('Not a challenge.');
  return `ethpay:join?v=${PAYLOAD_VERSION}&c=${p.chainId}&s=${getAddress(p.shop)}&n=${p.till}&k=${p.challenge}`;
}

/** Whether a text is meant for this reader at all (so that the scanner can say why it was not read). */
export function looksLikeShopPayload(text: string): boolean {
  return /^ethpay:(?:pay|till|join)\?/.test(text.trim());
}

function fields(query: string, allowed: readonly string[]): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const part of query.split('&')) {
    const at = part.indexOf('=');
    if (at <= 0) return null;
    const k = part.slice(0, at);
    const v = part.slice(at + 1);
    // No escapes: every value is digits, hex or an address.
    if (!allowed.includes(k) || out.has(k) || !/^[0-9A-Za-z,]+$/.test(v)) return null;
    out.set(k, v);
  }
  return out;
}

function uses(v: string | undefined): Use[] | null {
  if (v === undefined) return [];
  const out: Use[] = [];
  for (const part of v.split(',')) {
    const m = /^([1-9]\d{0,2})x([1-9]\d{0,19})$/.exec(part);
    if (!m) return null;
    out.push({ kind: Number(m[1]), amount: BigInt(m[2]) });
  }
  // The till writes them in order; anything else is not a ticket it made.
  for (let i = 1; i < out.length; i++) if (out[i].kind <= out[i - 1].kind) return null;
  return out;
}

/** Reads a scanned or pasted text. Null when it is not one of the three, or not exactly in shape. */
export function parseShopPayload(text: string): ShopPayload | null {
  const m = /^ethpay:(pay|till|join)\?([\x21-\x7e]{1,700})$/.exec(text.trim());
  if (!m) return null;
  const [, kind, query] = m;

  if (kind === 'till') {
    const f = fields(query, ['v', 'a', 'k']);
    const signer = address(f?.get('a'));
    const challenge = f?.get('k');
    if (!f || f.get('v') !== String(PAYLOAD_VERSION) || !signer || signer === NATIVE || !challenge || !CHALLENGE.test(challenge)) return null;
    return { kind: 'till', signer, challenge };
  }

  if (kind === 'join') {
    const f = fields(query, ['v', 'c', 's', 'n', 'k']);
    const chainId = chain(f?.get('c'));
    const shop = address(f?.get('s'));
    const till = tillNumber(f?.get('n'));
    const challenge = f?.get('k');
    if (!f || f.get('v') !== String(PAYLOAD_VERSION) || !chainId || !shop || shop === NATIVE || till === null || !challenge || !CHALLENGE.test(challenge)) return null;
    return { kind: 'join', chainId, shop, till, challenge };
  }

  const f = fields(query, ['v', 'c', 's', 'i', 'n', 't', 'a', 'u', 'd', 'p', 'g']);
  if (!f || f.get('v') !== String(PAYLOAD_VERSION)) return null;
  const chainId = chain(f.get('c'));
  const shop = address(f.get('s'));
  const till = tillNumber(f.get('n'));
  const id = f.get('i');
  const tokenText = f.get('t');
  const token = tokenText === '0' ? NATIVE : address(tokenText);
  const amount = f.get('a');
  const deadline = f.get('d');
  const sig = f.get('g');
  const used = uses(f.get('u'));
  const payerText = f.get('p');
  const payer = payerText === undefined ? undefined : address(payerText);
  if (payer === null || payer === NATIVE) return null;
  if (!chainId || !shop || shop === NATIVE || till === null || !id || !HEX_ID.test(id) || !token || (tokenText !== '0' && token === NATIVE)) return null;
  if (!amount || !DEC.test(amount) || !deadline || !/^[1-9]\d{0,11}$/.test(deadline) || !sig || !SIG.test(sig) || !used) return null;
  const ticket: Ticket = { id: BigInt(`0x${id}`), till, token, amount: BigInt(amount), uses: used, deadline: Number(deadline), ...(payer ? { payer } : null) };
  if (!validTicket(ticket)) return null;
  return { kind: 'pay', chainId, shop, ticket, signature: `0x${sig}` };
}
