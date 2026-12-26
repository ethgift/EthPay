/**
 * A token's or a collection's own other ways to give what its caller holds to someone else (the security review of
 * 2026-12-23, A4-M19). One call, with no allowance before it, sends all of it, and the sheet was the blue one of a call
 * that is not read. USDT on Polygon and Arbitrum sends to several at once; Lido's stETH is sent in shares; AMPL sends
 * all there is. Found in the real calls of a week, and then by going through every function of the 537 tokens the app
 * lists, as far as their sources are published (forms from those, and from the standards).
 *
 * Told by the function, at any contract: a list of such contracts would never be whole. The forms laid out as transfer,
 * transferFrom or an ERC-1155 move are read as those are (decode.ts); so are a collection's moves of several NFTs. These
 * are the rest: red, 「受け取り先があなたではありません」, unless it is the owner who receives.
 */
import { decodeFunctionData, getAddress, parseAbi, toFunctionSelector, type Address, type Hex } from 'viem';

import { addressWord, word, type Payout } from './decode';

/**
 * The words of who receives and of how much, of the contract called; no `amount`: the call does not say it in tokens.
 * `id`: which of its NFTs, or of its several tokens. `price`: they pay for it, when it is not 0. `coin`: what they get is
 * the coin sent along.
 */
type Way = { to: number; amount?: number; id?: number; price?: number; coin?: true };
const ONE = new Map<string, Way>(
  (
    [
      // In shares, whose worth in tokens is on chain: Lido's stETH, ether.fi's eETH, Backed's stocks.
      ['transferShares(address to, uint256 shares)', { to: 0 }],
      ['transferSharesFrom(address from, address to, uint256 shares)', { to: 1 }],
      // All there is: AMPL.
      ['transferAll(address to)', { to: 0 }],
      ['transferAllFrom(address from, address to)', { to: 1 }],
      // And of a lending vault's shares, at Euler: with no allowance when they are the caller's own (audit A4-J146).
      ['transferFromMax(address from, address to)', { to: 1 }],
      // Unwrapped for someone else, or wrapped for them: Arbitrum's WETH, and tokens made with OpenZeppelin's wrapper.
      ['withdrawTo(address to, uint256 amount)', { to: 0, amount: 1 }],
      ['depositTo(address to)', { to: 0, coin: true }],
      // Burnt, and paid out on another network or in what is behind it: Anyswap's tokens, Superfluid's.
      ['Swapout(uint256 amount, address to)', { to: 1, amount: 0 }],
      ['downgradeTo(address to, uint256 amount)', { to: 0, amount: 1 }],
      // Taken apart into what is behind it: Reserve's eUSD, ETH+ and its baskets (audit A4-J153).
      ['redeemTo(address to, uint256 amount)', { to: 0, amount: 1 }],
      ['redeemCustom(address to, uint256 amount, uint48[] nonces, uint192[] shares, address[] tokens, uint256[] least)', { to: 0, amount: 1 }],
      ['redeem(uint256 shares, address to, address[] tokens, uint256[] least)', { to: 1, amount: 0 }],
      // ERC-6909, several tokens in one contract; and ERC-3525, an amount out of an NFT.
      ['transfer(address to, uint256 id, uint256 amount)', { to: 0, id: 1, amount: 2 }],
      ['transferFrom(uint256 id, address to, uint256 amount)', { to: 1 }],
      // CryptoPunks, which came before the standards: a send, and an offer that only one address may take (for nothing, if it says so).
      ['transferPunk(address to, uint256 id)', { to: 0, id: 1 }],
      ['offerPunkForSaleToAddress(uint256 id, uint256 price, address to)', { to: 2, id: 0, price: 1 }],
      // Land, by its place: The Sandbox's, and Decentraland's with its estates.
      ['transferQuad(address from, address to, uint256 size, uint256 x, uint256 y, bytes data)', { to: 1 }],
      ['batchTransferQuad(address from, address to, uint256[] sizes, uint256[] xs, uint256[] ys, bytes data)', { to: 1 }],
      ['transferLand(int256 x, int256 y, address to)', { to: 2 }],
      ['transferManyLand(int256[] x, int256[] y, address to)', { to: 2 }],
      ['transferLand(uint256 estate, uint256 land, address to)', { to: 2 }],
      ['transferManyLands(uint256 estate, uint256[] lands, address to)', { to: 2 }],
    ] as [string, Way][]
  ).map(([f, at]) => [toFunctionSelector(`function ${f}`), at]),
);
/** CryptoPunks' own offers that anyone may take, and the taking of a bid: orders of the owner's, put up by a call. */
const PUT_UP = new Set<string>(['function offerPunkForSale(uint256 id, uint256 price)', 'function acceptBidForPunk(uint256 id, uint256 least)'].map((f) => toFunctionSelector(f)));

/** To several at once: USDT on Polygon and Arbitrum, EIGEN, BOMB, LRC, SPA, LGO, 88mph's and Parsiq's tokens, MOD, KEX. */
const SEVERAL = parseAbi([
  'function multiTransfer(address[] to, uint256[] amounts)',
  'function batchTransfer(address[] to, uint256[] amounts)',
  'function bulkTransfer(address[] to, uint256[] amounts)',
  'function transferMany(address[] to, uint256[] amounts)',
  'function transferBatched(address[] to, uint256[] amounts)',
  'function multisend(address[] to, uint256[] amounts)',
  'function multiTransfer(address[] to, uint256 each)',
]);
const SEVERAL_FN = new Set<string>(SEVERAL.map((f) => toFunctionSelector(f)));
/** Several NFTs of the caller's to one, at collections that have it. */
const TO_ONE = parseAbi(['function batchTransfer(address to, uint256[] ids)']);
const TO_ONE_FN = toFunctionSelector(TO_ONE[0]) as string;

/** Everyone who is not `self` that such a call sends something of `self`'s to; null for any other call. Throws when it cannot be read. */
export function ownWaysPayees(to: string, data: Hex, self: string, value: bigint): Payout[] | null {
  const token = getAddress(to);
  const mine = (a: string) => a.toLowerCase() === self.toLowerCase();
  const sel = data.slice(0, 10).toLowerCase();
  // (viem knows a function by its number in small letters only.)
  const read = `${sel}${data.slice(10)}` as Hex;
  if (SEVERAL_FN.has(sel)) {
    const [list, amounts] = decodeFunctionData({ abi: SEVERAL, data: read }).args as readonly [readonly Address[], readonly bigint[] | bigint];
    // With coin along it is the coin that is shared out: no token's own form takes any (audit A4-J90).
    return list.flatMap((payee, i) => (mine(payee) ? [] : [{ payee, takes: value > 0n ? [] : [{ token, amount: typeof amounts === 'bigint' ? amounts : (amounts[i] ?? 0n) }] }]));
  }
  if (sel === TO_ONE_FN) {
    const [payee, ids] = decodeFunctionData({ abi: TO_ONE, data: read }).args;
    return mine(payee) ? [] : [{ payee, nfts: ids.map((id) => ({ token, id, amount: 1n })) }];
  }
  const at = ONE.get(sel);
  if (!at) return null;
  const payee = addressWord(data, at.to);
  if (mine(payee) || (at.coin && value === 0n)) return [];
  if (at.coin) return [{ payee, takes: [] }];
  const amount = at.amount === undefined ? null : word(data, at.amount);
  if (at.id !== undefined) return [{ payee, nfts: [{ token, id: word(data, at.id), amount: amount ?? 1n }], ...(at.price !== undefined && word(data, at.price) > 0n ? { sold: [] } : null) }];
  return [{ payee, ...(amount !== null ? { takes: [{ token, amount }] } : null) }];
}

/** Whether a call puts up a punk of the caller's for anyone, or takes a bid for it (CryptoPunks' market is the collection itself). */
export const putsUpPunk = (data: Hex): boolean => PUT_UP.has(data.slice(0, 10).toLowerCase());
