import { getAddress, isAddress, isAddressEqual, zeroAddress, type Address, type Hex } from 'viem';

import { hasHiddenInName, hasSomethingToSee } from '@/core/extensions/recipe';

import { isSponsoredChain } from './calibur';
import { MAX_CLEANUP, type Cleanup, type Order } from './payment';

/**
 * The two QR codes of a payment whose fee the shop pays (docs/EIP7702.md §2, §8). EthPay's own forms: no other wallet
 * reads them, which is why the register can switch to the ordinary QR (EIP-681).
 *
 *   ethpay:sponsor?v=1&c=<chain>&t=<token>&a=<amount>&s=<shop>[&m=<name>]
 *     the register's: pay `a` of token `t` to `s`; `s` also sends the transaction and pays its fee. `m`: the
 *     register's name, UTF-8 in lowercase hex (2026-12-16, the owner: the customer's screen shows it large). The shop
 *     chose it itself: nothing about it is checked but its shape, and the customer is told so the first time.
 *   ethpay:signed?v=1&c=<chain>&f=<from>&n=<nonce>&d=<deadline>&g=<signature>[&k=<keyHash>,…][&z=<spender>,…][&e=1]
 *                 [&ai=<nonce>&ay=<0|1>&ar=<r>&as=<s>]
 *     the customer's answer: the payment signature, what 「消して払う」 removes before the payment (k, z, e), and the
 *     delegation to Calibur v1.0.0 when the account does not have it yet (ai…as: its chain and address are fixed, so
 *     only its number and signature are carried).
 *
 * Reading is strict, as for the contract shops' QR (payload.ts): one version, every field in its exact shape, nothing
 * twice, nothing else. The chain is Ethereum's mainnet, and nothing else.
 */
export const SPONSOR_VERSION = 1;

/** `name`: the register's name, as the shop wrote it (at most SPONSOR_NAME_MAX characters). */
export type SponsorRequest = Order & { name?: string };

/** The longest name a register can have (SHOP_LIMITS.name). */
export const SPONSOR_NAME_MAX = 40;

/**
 * A register's name as the QR may carry it: trimmed, 1 to SPONSOR_NAME_MAX characters, on one line, with no character
 * that is not seen but changes what is seen (a name could otherwise show another one's letters, or none at all; the
 * joiner inside an emoji stays: audit A4-I131). The
 * same as the register's settings take (shop.ts, audit A4-I85): a QR with another name was made by hand. Null otherwise.
 */
export function sponsorName(v: string | undefined): string | null {
  if (v === undefined) return null;
  const name = v.trim();
  const n = [...name].length;
  if (!n || n > SPONSOR_NAME_MAX || name.includes('\n') || hasHiddenInName(name) || !hasSomethingToSee(name)) return null;
  return name;
}

const toHex = (text: string) => Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('');
function fromHex(hex: string): string | null {
  if (!/^(?:[0-9a-f]{2}){1,160}$/.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export type SignedAuthorizationParts = { nonce: number; yParity: 0 | 1; r: Hex; s: Hex };

export type SponsoredAnswer = {
  chainId: number;
  from: Address;
  /** Calibur's nonce (line 0): the sequence number. */
  nonce: bigint;
  deadline: bigint;
  signature: Hex;
  cleanup: Cleanup;
  /** The delegation, for the answer's chain and CALIBUR.address: only when the account did not have it. */
  authorization?: SignedAuthorizationParts;
};

const DEC = /^(?:0|[1-9]\d{0,77})$/;
const H32 = /^[0-9a-f]{64}$/;

/** secp256k1's group order, and its half: EIP-7702 skips an authorization whose s is above the half. */
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/**
 * Whether an authorization's signature is one the chain takes (EIP-7702: 0 < r < n, 0 < s <= n/2). The other half
 * still recovers the same signer, but the chain skips it without a word, and the call then reaches an account with
 * no code: the register would pay for nothing (review of 2026-12-13).
 */
export function validAuthorizationSignature(r: Hex, s: Hex, yParity: number): boolean {
  const R = BigInt(r);
  const S = BigInt(s);
  return (yParity === 0 || yParity === 1) && R > 0n && R < SECP256K1_N && S > 0n && S <= SECP256K1_N / 2n;
}
const SIG = /^[0-9a-f]{130}$/;

const addr = (v: string | undefined): Address | null => (v && /^0x[0-9a-fA-F]{40}$/.test(v) && isAddress(v, { strict: false }) ? getAddress(v) : null);
const dec = (v: string | undefined, max: bigint): bigint | null => {
  if (!v || !DEC.test(v)) return null;
  const n = BigInt(v);
  return n <= max ? n : null;
};

function fields(query: string, allowed: readonly string[]): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const part of query.split('&')) {
    const at = part.indexOf('=');
    if (at <= 0) return null;
    const k = part.slice(0, at);
    const v = part.slice(at + 1);
    if (!allowed.includes(k) || out.has(k) || !/^[0-9A-Za-z,]+$/.test(v)) return null;
    out.set(k, v);
  }
  return out;
}

export function encodeSponsorRequest(r: SponsorRequest): string {
  // A name that could not be read back is left out, not sent broken.
  const name = sponsorName(r.name);
  return `ethpay:sponsor?v=${SPONSOR_VERSION}&c=${r.chainId}&t=${getAddress(r.token)}&a=${r.amount.toString()}&s=${getAddress(r.shop)}${name ? `&m=${toHex(name)}` : ''}`;
}

/** Whether a text is one of these forms at all (so that the scanner can say why it was not read). */
export const looksLikeSponsorRequest = (text: string) => /^ethpay:sponsor\?/.test(text.trim());
export const looksLikeSponsoredAnswer = (text: string) => /^ethpay:signed\?/.test(text.trim());

const U256 = 2n ** 256n - 1n;

/** The chain a QR names: one of sponsoredChains() (mainnet; Sepolia too in a development build), written plainly. */
function chainOf(text: string | undefined): number | null {
  if (!text || !/^[1-9][0-9]{0,9}$/.test(text)) return null;
  const id = Number(text);
  return isSponsoredChain(id) ? id : null;
}

export function parseSponsorRequest(text: string): SponsorRequest | null {
  const m = /^ethpay:sponsor\?([\x21-\x7e]{1,640})$/.exec(text.trim());
  if (!m) return null;
  const f = fields(m[1], ['v', 'c', 't', 'a', 's', 'm']);
  const chainId = f && f.get('v') === String(SPONSOR_VERSION) ? chainOf(f.get('c')) : null;
  if (!f || chainId === null) return null;
  const token = addr(f.get('t'));
  const shop = addr(f.get('s'));
  const amount = dec(f.get('a'), U256);
  if (!token || !shop || !amount || isAddressEqual(token, zeroAddress) || isAddressEqual(shop, zeroAddress) || isAddressEqual(token, shop)) return null;
  const hex = f.get('m');
  if (hex === undefined) return { chainId, token, amount, shop };
  // Read strictly as the rest: written exactly as encodeSponsorRequest writes it, or the QR is not read.
  const raw = fromHex(hex);
  const name = raw === null ? null : sponsorName(raw);
  if (name === null || name !== raw || toHex(name) !== hex) return null;
  return { chainId, token, amount, shop, name };
}

export function encodeSponsoredAnswer(a: SponsoredAnswer): string {
  const parts = [
    `v=${SPONSOR_VERSION}`,
    `c=${a.chainId}`,
    `f=${getAddress(a.from)}`,
    `n=${a.nonce.toString()}`,
    `d=${a.deadline.toString()}`,
    `g=${a.signature.slice(2).toLowerCase()}`,
    ...(a.cleanup.keys.length ? [`k=${a.cleanup.keys.map((h) => h.slice(2).toLowerCase()).join(',')}`] : []),
    ...(a.cleanup.spenders.length ? [`z=${a.cleanup.spenders.map((s) => getAddress(s)).join(',')}`] : []),
    ...(a.cleanup.resetEntryPoint ? ['e=1'] : []),
    ...(a.authorization
      ? [`ai=${a.authorization.nonce}`, `ay=${a.authorization.yParity}`, `ar=${a.authorization.r.slice(2).toLowerCase().padStart(64, '0')}`, `as=${a.authorization.s.slice(2).toLowerCase().padStart(64, '0')}`]
      : []),
  ];
  return `ethpay:signed?${parts.join('&')}`;
}

export function parseSponsoredAnswer(text: string): SponsoredAnswer | null {
  const m = /^ethpay:signed\?([\x21-\x7e]{1,2000})$/.exec(text.trim());
  if (!m) return null;
  const f = fields(m[1], ['v', 'c', 'f', 'n', 'd', 'g', 'k', 'z', 'e', 'ai', 'ay', 'ar', 'as']);
  const chainId = f && f.get('v') === String(SPONSOR_VERSION) ? chainOf(f.get('c')) : null;
  if (!f || chainId === null) return null;
  const from = addr(f.get('f'));
  const nonce = dec(f.get('n'), 2n ** 64n - 1n);
  const deadline = dec(f.get('d'), 2n ** 40n);
  const sig = f.get('g');
  if (!from || isAddressEqual(from, zeroAddress) || nonce === null || !deadline || !sig || !SIG.test(sig)) return null;

  const keysText = f.get('k');
  const keys = keysText === undefined ? [] : keysText.split(',');
  if (keys.some((h) => !H32.test(h)) || new Set(keys).size !== keys.length || keys.length > MAX_CLEANUP) return null;
  const spText = f.get('z');
  const spendersRaw = spText === undefined ? [] : spText.split(',');
  const spenders = spendersRaw.map((s) => addr(s));
  if (spenders.some((s) => !s) || new Set(spenders.map((s) => s!.toLowerCase())).size !== spenders.length || spenders.length > MAX_CLEANUP) return null;
  const e = f.get('e');
  if (e !== undefined && e !== '1') return null;

  const authFields = ['ai', 'ay', 'ar', 'as'].map((k) => f.get(k));
  let authorization: SignedAuthorizationParts | undefined;
  if (authFields.some((x) => x !== undefined)) {
    const [ai, ay, ar, as] = authFields;
    const n = dec(ai, 2n ** 64n - 2n);
    if (n === null || (ay !== '0' && ay !== '1') || !ar || !H32.test(ar) || !as || !H32.test(as)) return null;
    authorization = { nonce: Number(n), yParity: ay === '1' ? 1 : 0, r: `0x${ar}`, s: `0x${as}` };
    if (!Number.isSafeInteger(authorization.nonce)) return null;
    if (!validAuthorizationSignature(authorization.r, authorization.s, authorization.yParity)) return null;
  }
  return {
    chainId,
    from,
    nonce,
    deadline,
    signature: `0x${sig}`,
    cleanup: { keys: keys.map((h) => `0x${h}` as Hex), spenders: spenders as Address[], resetEntryPoint: e === '1' },
    ...(authorization ? { authorization } : null),
  };
}
