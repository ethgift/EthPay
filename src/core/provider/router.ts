import { getAddress, isAddress, isHex, numberToHex, type Address } from 'viem';

import { knownChainId } from '@/core/chain/networks';
import { allowanceWithCoin, txChainId, txValue, typedChainIdForRoute, typedSaltChain, type TxParams } from '@/core/decode/decode';
import { accountWideTypedData, domainOutOfShape, isSelfCall, messageOutOfShape, primaryTypeOutOfShape } from '@/core/sponsored/refuse';

/**
 * EIP-1193 request routing for the in-app browser (docs/PLAN.md M3-2).
 * Decides, without side effects, what a site's request needs: an answer
 * now, a pass-through read to the node, or the owner's decision (connect,
 * switch network, sign). eth_sign is always refused (docs/SCREENS.md 3-1).
 */

export const ERR = {
  rejected: { code: 4001, message: 'User rejected the request.' },
  unauthorized: { code: 4100, message: 'The site is not connected to this wallet.' },
  unsupported: { code: 4200, message: 'This method is not supported by EthPay.' },
  unknownChain: { code: 4902, message: 'Unrecognized chain ID.' },
  invalid: { code: -32602, message: 'Invalid parameters.' },
  chainMismatch: { code: -32602, message: 'The chainId of the request does not match the current network.' },
  coinWithAllowance: { code: -32602, message: 'EthPay does not send an allowance with coin attached.' },
  notAllowed: { code: 4100, message: 'The owner has not allowed this site to notify.' },
  phoneOff: { code: 4100, message: 'Notifications are turned off for EthPay in the phone settings.' },
  tooMany: { code: -32005, message: 'Too many timers.' },
  /** One of the forms that could move everything the account holds under an EIP-7702 delegate (core/sponsored/refuse). */
  accountWide: { code: 4200, message: 'EthPay does not sign or send this for a site: it could act as the whole account.' },
} as const;

export type ProviderError = { code: number; message: string };

/**
 * The longest personal_sign message taken, far beyond any sign-in or notice (audit A2-L18): 64 KiB of bytes when it
 * comes as hex (as wagmi, viem and ethers send it), else 64 Ki characters. Every one is read before its sheet is up.
 */
export const MAX_SIGN_TEXT = 64 * 1024;

export type SignRequest =
  | { method: 'personal_sign'; data: string }
  | { method: 'eth_signTypedData_v4'; data: string }
  /** `value`: the coin it carries, read once (txValue): the sheet, the fee and the signature take this (audit A4-H1). */
  | { method: 'eth_sendTransaction'; tx: TxParams & { value: bigint } };

export type Route =
  | { type: 'result'; value: unknown }
  | { type: 'error'; error: ProviderError }
  | { type: 'rpc' }
  | { type: 'connect' }
  | { type: 'switch-chain'; chainId: number }
  | { type: 'sign'; request: SignRequest }
  /** Notifications at set times and notices on the app's screen (core/provider/siteNotify): not Ethereum's, EthPay's own. */
  | { type: 'site-notify'; call: SiteNotifyCall; param: unknown };

/** `ethpay_*`: what a site can ask about notifying. Whether it may is decided by the app, per site. */
export type SiteNotifyCall = 'state' | 'ask' | 'set-timers' | 'clear-timers' | 'get-timers' | 'notice';

const SITE_NOTIFY = new Map<string, SiteNotifyCall>([
  ['ethpay_notifications', 'state'],
  ['ethpay_requestNotifications', 'ask'],
  ['ethpay_setTimers', 'set-timers'],
  ['ethpay_clearTimers', 'clear-timers'],
  ['ethpay_getTimers', 'get-timers'],
  ['ethpay_notify', 'notice'],
]);

export type RouteContext = {
  chainId: number;
  /** The address this site may see, or null when it is not connected. */
  connected: Address | null;
};

/** Read-only calls passed straight to the node. Nothing here can move funds. */
const READ_ONLY = new Set([
  'eth_blockNumber',
  'eth_call',
  'eth_estimateGas',
  'eth_feeHistory',
  'eth_gasPrice',
  'eth_getBalance',
  'eth_getBlockByHash',
  'eth_getBlockByNumber',
  'eth_getCode',
  'eth_getLogs',
  'eth_getStorageAt',
  'eth_getTransactionByHash',
  'eth_getTransactionCount',
  'eth_getTransactionReceipt',
  'eth_maxPriorityFeePerGas',
  'eth_syncing',
]);

/** Whether a typed data's salt names a network the app knows other than `chainId` (D112 ①). */
export function saltNamesOther(json: string, chainId: number): boolean {
  try {
    const salt = typedSaltChain(json);
    return salt !== null && salt !== chainId && knownChainId(salt);
  } catch {
    return false;
  }
}

/** Whether what a site names is this address. Only text is one: isAddress throws on an object without a text (audit A4-J251). */
const same = (a: unknown, b: string) => typeof a === 'string' && isAddress(a, { strict: false }) && getAddress(a) === getAddress(b);
/** A personal_sign message's size: its bytes when it is hex (as it is signed then), else its characters. */
const signSize = (s: string) => (isHex(s) ? (s.length - 2) / 2 : s.length);
/**
 * 0x, then hex in whole bytes (none or more): transaction data the sheet reads as it is signed (audit A2-L31). The
 * length is checked on its own and the hex by a loop one character wide: a regex that repeats a two-character group
 * may keep a step per byte to go back to in a backtracking engine such as Hermes (not measured), and long data could
 * then overrun its stack.
 */
const wholeBytes = (v: unknown) => isHex(v, { even: true });

/**
 * A transaction's call data, which a site writes as `data` or as `input` (audit A4-I115): the one given, undefined for
 * none (null and '' are none), or 'two' when it gives both and they are not the same bytes.
 */
function callData(data: unknown, input: unknown): unknown {
  const none = (v: unknown) => v === undefined || v === null || v === '';
  if (none(input)) return none(data) ? undefined : data;
  if (none(data)) return input;
  return typeof data === 'string' && typeof input === 'string' && data.toLowerCase() === input.toLowerCase() ? data : 'two';
}

export function route(method: string, params: unknown, ctx: RouteContext): Route {
  const p = Array.isArray(params) ? params : [];
  switch (method) {
    case 'eth_chainId':
      return { type: 'result', value: numberToHex(ctx.chainId) };
    case 'net_version':
      return { type: 'result', value: String(ctx.chainId) };
    case 'eth_accounts':
      return { type: 'result', value: ctx.connected ? [ctx.connected] : [] };
    case 'eth_requestAccounts':
      return ctx.connected ? { type: 'result', value: [ctx.connected] } : { type: 'connect' };
    case 'wallet_requestPermissions':
      return ctx.connected ? { type: 'result', value: [{ parentCapability: 'eth_accounts' }] } : { type: 'connect' };
    case 'wallet_getPermissions':
      return { type: 'result', value: ctx.connected ? [{ parentCapability: 'eth_accounts' }] : [] };
    case 'wallet_switchEthereumChain': {
      // Number throws on an object without a text, and the page was never told anything (audit A4-J251, as A4-I17).
      const asked = (p[0] as { chainId?: unknown } | undefined)?.chainId;
      const id = typeof asked === 'string' || typeof asked === 'number' ? Number(asked) : NaN;
      if (!Number.isSafeInteger(id) || id <= 0) return { type: 'error', error: ERR.invalid };
      if (id === ctx.chainId) return { type: 'result', value: null };
      return { type: 'switch-chain', chainId: id };
    }
    case 'eth_sign':
      // Signs an opaque hash: the classic drainer. Never.
      return { type: 'error', error: ERR.unsupported };
    case 'personal_sign': {
      if (!ctx.connected) return { type: 'error', error: ERR.unauthorized };
      const [data, addr] = p as [unknown, unknown];
      if (typeof data !== 'string' || typeof addr !== 'string') return { type: 'error', error: ERR.invalid };
      // Refused before anything reads it, in either order: a long text took minutes to read (audit A2-L18).
      if (signSize(data) > MAX_SIGN_TEXT || signSize(addr) > MAX_SIGN_TEXT) return { type: 'error', error: ERR.invalid };
      // Some sites send (address, data); accept either order.
      if (same(data, ctx.connected) && !same(addr, ctx.connected)) return { type: 'sign', request: { method: 'personal_sign', data: addr } };
      if (!same(addr, ctx.connected)) return { type: 'error', error: ERR.unauthorized };
      return { type: 'sign', request: { method: 'personal_sign', data } };
    }
    case 'eth_signTypedData_v4': {
      if (!ctx.connected) return { type: 'error', error: ERR.unauthorized };
      const [addr, data] = p as [unknown, unknown];
      if (typeof addr !== 'string' || !same(addr, ctx.connected)) return { type: 'error', error: ERR.unauthorized };
      const json = typeof data === 'string' ? data : data && typeof data === 'object' ? JSON.stringify(data) : null;
      if (!json) return { type: 'error', error: ERR.invalid };
      // A signature for another network is refused before anything is shown (audit H1): it could be used there. So is
      // a deadline written longer than a uint256, as a transaction's value is (audit A2-L18).
      const chain = (() => {
        try {
          return typedChainIdForRoute(json);
        } catch {
          return 'bad' as const;
        }
      })();
      if (chain === 'bad') return { type: 'error', error: ERR.invalid };
      if (chain !== 'none' && chain !== ctx.chainId) return { type: 'error', error: ERR.chainMismatch };
      // So is one whose domain names another network by its salt (Polygon's bridged tokens), when the app knows that
      // network's number (audit A2-L47, D112 ①). A salt that is no network's number is left as it is.
      if (saltNamesOther(json, ctx.chainId)) return { type: 'error', error: ERR.chainMismatch };
      // A domain name, version, verifyingContract or salt that is there but not a string: the checks below read
      // strings, and viem would sign such a value's bytes as the string they spell (audit A3B-L1).
      if (domainOutOfShape(json)) return { type: 'error', error: ERR.invalid };
      // So is the name of what is signed, when it is not text (audit A4-I118).
      if (primaryTypeOutOfShape(json)) return { type: 'error', error: ERR.invalid };
      // And a text or bytes in what is signed that is no string: other words would be signed than the sheet shows (audit A4-J104).
      if (messageOutOfShape(json)) return { type: 'error', error: ERR.invalid };
      // An operation for an EntryPoint, typed data for the account itself, or a TypedDataSign: refused whatever the
      // account's code is (docs/EIP7702.md §5, release condition 2).
      if (accountWideTypedData(json, ctx.connected)) return { type: 'error', error: ERR.accountWide };
      return { type: 'sign', request: { method: 'eth_signTypedData_v4', data: json } };
    }
    case 'eth_sendTransaction': {
      if (!ctx.connected) return { type: 'error', error: ERR.unauthorized };
      const tx = p[0] as (TxParams & { from?: unknown; chainId?: unknown; input?: unknown }) | undefined;
      if (!tx || typeof tx !== 'object') return { type: 'error', error: ERR.invalid };
      if (tx.from && !same(tx.from, ctx.connected)) return { type: 'error', error: ERR.unauthorized };
      // One for another network is refused before anything is shown, as a signature is: it was signed for the network in
      // use, and JPYC has the same address on several (audit A4-L44). One that names none goes on; the sheet says where.
      const chain = txChainId(tx.chainId);
      if (chain === 'bad') return { type: 'error', error: ERR.invalid };
      if (chain !== 'none' && chain !== ctx.chainId) return { type: 'error', error: ERR.chainMismatch };
      // A transaction to the account itself is a call into its delegate, if it has one: refused (release condition 2).
      if (isSelfCall(tx.to, ctx.connected)) return { type: 'error', error: ERR.accountWide };
      // A `to` that is there but is no address is refused: the decoder threw on it, and the page was never answered
      // (audit A4-I17). None, null and '' go on as before: the screen refuses to make a contract.
      if (tx.to !== undefined && tx.to !== null && (tx.to as string) !== '' && !(typeof tx.to === 'string' && isAddress(tx.to, { strict: false }))) return { type: 'error', error: ERR.invalid };
      // What it calls, under either of its two names (`input` is the specification's): dropped, a deposit written so was
      // shown and signed as a plain send of its coin (audit A4-I115). From here on there is one. Two that differ, a 0x
      // beside a call too, are refused: which one is meant is not the app's to guess.
      const asked = callData(tx.data, tx.input);
      if (asked === 'two') return { type: 'error', error: ERR.invalid };
      // The sheet, the fee and the signature must read the same bytes: a signature puts a 0 in front of hex of odd
      // length, so what the sheet read one digit off was signed as another call (audit A2-L31). Data that is not whole
      // bytes of 0x-hex is refused; none, null, '' and '0x' are a plain send, as before.
      if (asked !== undefined && !wholeBytes(asked)) return { type: 'error', error: ERR.invalid };
      // The coin it carries is read here and nowhere else (audit A4-H1). One below 0, or that is no whole number of wei
      // a uint256 can hold, is refused before anything is shown (the owner's decision of 2026-12-23).
      const value = txValue(tx.value);
      if (value === null) return { type: 'error', error: ERR.invalid };
      // Small letters from here on: a reader that minds the case took 0xBA087652 for a call it does not know (audit A4-M3).
      // The address in its right form: the fee and the signature refuse one whose capitals are off (audit A4-I23).
      const read = { to: tx.to ? getAddress(tx.to) : null, value, data: typeof asked === 'string' ? asked.toLowerCase() : undefined };
      // An allowance with coin besides has no proper use: refused, not shown (D42).
      if (allowanceWithCoin(read)) return { type: 'error', error: ERR.coinWithAllowance };
      return { type: 'sign', request: { method: 'eth_sendTransaction', tx: read } };
    }
    default: {
      const call = SITE_NOTIFY.get(method);
      if (call) return { type: 'site-notify', call, param: p[0] };
      return READ_ONLY.has(method) ? { type: 'rpc' } : { type: 'error', error: ERR.unsupported };
    }
  }
}
