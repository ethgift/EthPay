/**
 * Calls that move something the ordinary sheet does not think of (the security review of 2026-12-23): what the account
 * holds on another network, and the stake of a validator. Both were 「中身をすべては読み解けない操作です」 in blue.
 *
 * A4-M14: a network built on this one also takes its transactions from here. The call to its gateway carries one, {to,
 * value, data}, and the network runs it as the caller's own: from the same address, with all that address holds there,
 * and with no signature there. One call on Ethereum could send away all the owner had on Base, and the sheet said
 * "Ethereum" and no more. (Each gateway's verified source, read on 2026-12-23: it changes the sender only when that is
 * a contract. Arbitrum's networks, Robinhood Chain among them, change every sender: theirs moves nothing of the owner's.)
 *
 * A4-L132: a contract of Ethereum's own (EIP-7251) moves a validator's whole stake into another validator when the
 * address its withdrawals go to asks for it; whose the other one is, it does not ask.
 */
import { decodeFunctionData, parseAbi, toFunctionSelector, type Hex } from 'viem';

/**
 * The transaction a gateway's call carries: `makes` a contract there; `brought`: the coin it brings along from here,
 * null when that is another coin or not said; `refund`: who gets back what is not used of it, for a gateway that asks.
 */
export interface Carried {
  to: string;
  value: bigint;
  data: Hex;
  makes: boolean;
  brought: bigint | null;
  refund: string | null;
}

const GATEWAY_ABI = parseAbi([
  // The OP Stack's portal: Base, OP Mainnet and every other network made with it.
  'function depositTransaction(address to, uint256 value, uint64 gas, bool makes, bytes data)',
  // The same portal's, on a network that pays its fees in a token.
  'function depositERC20Transaction(address to, uint256 mint, uint256 value, uint64 gas, bool makes, bytes data)',
  // Mantle's, whose own coin comes beside ETH.
  'function depositTransaction(uint256 ethValue, uint256 mint, address to, uint256 value, uint64 gas, bool makes, bytes data)',
  // ZKsync's: for any of its networks through their hub, and ZKsync Era's own, the older way.
  'struct Direct { uint256 chainId; uint256 mint; address to; uint256 value; bytes data; uint256 gas; uint256 perByte; bytes[] code; address refund; }',
  'function requestL2TransactionDirect(Direct request)',
  'function requestL2Transaction(address to, uint256 value, bytes data, uint256 gas, uint256 perByte, bytes[] code, address refund)',
  // Scroll's.
  'function sendTransaction(address to, uint256 value, uint256 gas, bytes data)',
]);
const GATEWAY_CALLS = new Set<string>(GATEWAY_ABI.map((f) => toFunctionSelector(f)));
/** Scroll's is told by its address too: many a contract may have a `sendTransaction` that means something else. */
const PLAIN = toFunctionSelector('function sendTransaction(address,uint256,uint256,bytes)');
const SCROLL = '0x72cacbcfde2d1e19122f8a36a4d6676cd39d7a5d';

/** The networks of this app behind a gateway, by the gateway's address on Ethereum. */
const BEHIND: Readonly<Record<string, 'base'>> = { '0x49048044d57e1c92a77f79988d21fa8faf74e97e': 'base' };
/** Which of the app's networks a gateway leads to; null for one that the app cannot name. */
export const networkBehind = (gateway: string): 'base' | null => BEHIND[gateway.toLowerCase()] ?? null;

/** What a call to a gateway carries, `coin` being sent along: null when it cannot be read, undefined for any other call. */
export function carriedBy(to: string, data: string, coin: bigint): Carried | null | undefined {
  const selector = data.slice(0, 10).toLowerCase();
  if (!GATEWAY_CALLS.has(selector) || (selector === PLAIN && to.toLowerCase() !== SCROLL)) return undefined;
  try {
    // (viem minds the case of the first four bytes; the contract does not.)
    const { functionName, args } = decodeFunctionData({ abi: GATEWAY_ABI, data: `${selector}${data.slice(10)}` as Hex });
    if (functionName === 'requestL2TransactionDirect') {
      const [r] = args;
      return { to: r.to, value: r.value, data: r.data, makes: false, brought: r.mint === coin ? coin : null, refund: r.refund };
    }
    if (functionName === 'requestL2Transaction') return { to: args[0], value: args[1], data: args[2], makes: false, brought: coin, refund: args[6] };
    if (functionName === 'sendTransaction') return { to: args[0], value: args[1], data: args[3], makes: false, brought: 0n, refund: null };
    if (functionName === 'depositERC20Transaction') return { to: args[0], value: args[2], data: args[5], makes: args[4], brought: null, refund: null };
    if (args.length === 7) return { to: args[2], value: args[3], data: args[6], makes: args[5], brought: null, refund: null };
    return { to: args[0], value: args[1], data: args[4], makes: args[3], brought: coin, refund: null };
  } catch {
    return null;
  }
}

const STAKE_MOVES = '0x0000bbddc7ce488642fb579f8b00f3a590007251';
/** The validator (its public key) that a call moves another one's stake into; null for any other call, and for a validator named twice, which only changes how it is paid out. */
export function stakeMovedTo(to: string, data: string): Hex | null {
  // Two public keys of 48 bytes, and no function's first four bytes: the contract takes no other length.
  if (to.toLowerCase() !== STAKE_MOVES || data.length !== 2 + 2 * 96) return null;
  const [from, into] = [data.slice(2, 98).toLowerCase(), data.slice(98).toLowerCase()];
  return from === into ? null : `0x${into}`;
}
