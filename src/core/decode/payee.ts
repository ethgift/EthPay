import {
  decodeAbiParameters,
  encodePacked,
  getAddress,
  getCreate2Address,
  isHex,
  keccak256,
  numberToHex,
  parseAbi,
  parseAbiParameters,
  stringToHex,
  toFunctionSelector,
  type AbiFunction,
  type Address,
  type Hex,
} from 'viem';

import { bitcoinAddress } from './bitcoin';
import { SWAP_ROUTERS_02, addressWord, callsOf, decodeTransaction, isMulticall, payoutsOf, word, type Decoded, type Payout, type SiteFee, type TxParams } from './decode';
import { carriedBy, networkBehind } from './elsewhere';
import { MOST_LETTERS, awayAddress, letters, type Bridge } from './farNetworks';
import { marketPayees, marketTokens, putsUpOrder, type Beside } from './market';
import { ownWaysPayees, putsUpPunk } from './ownWays';
import { sharesData } from './rights';

/**
 * Who a site's call pays, for the calls where the caller names the recipient (the owner's decisions D100 and D101 of
 * 2026-12-13, audit A2-M7 and A2-M8):
 * - Uniswap's routers and liquidity positions: a swap, a sweep, a transfer, a withdrawal from a position (collect) or
 *   a Permit2 transfer whose recipient is not the owner is red, 「受け取り先があなたではありません」, its recipient
 *   shown whole. What is put on the router or the position manager itself (its own placeholder, or its address) must
 *   leave it again in the same call, token by token: swept or unwrapped to the owner, or used up by a later swap the
 *   router pays for. Anything left there can be taken by anyone afterwards: such a call is red as one not read, as is
 *   any call to these contracts the app does not read (review of b81a300). A V2 pair is a recipient only for a swap
 *   step followed at once by a V2 swap from that pair that the step paid for (amountIn 0, ALREADY_PAID). What others
 *   take as a fee is on the sheet whatever it is (siteFeeOf; the owner's decision D22 of 2026-12-25), and red past 1 %
 *   (FEE_SHARE_MAX); past 5 % they are who receives, as anyone else (FEE_SAID_MAX, audit A4-J54). An ordinary swap to
 *   the owner stays as it was (D39).
 *   The exchanges built as Uniswap's V2 and V3 are read by the function, at any contract, and what a call leaves on their
 *   router is followed token by token too (audit A4-J161, A4-J169); aggregators, and the newer routers of other exchanges
 *   that run a list of commands, are not.
 * - A vault's redeem or withdraw (ERC-4626) whose receiver is not the owner: red, the same words. A redeem's shares
 *   are counted toward the 24-hour amount when the vault is a token the wallet lists (requestFlow). A deposit or a mint
 *   whose shares go to someone else too, once the chain says the contract is a vault (audit A4-L46).
 * - Aave's withdrawals, deposits and paying back (audit A4-M1) that name anyone but the owner, and its flash loans that
 *   send the tokens elsewhere and leave the debt: red, the same words. Told by the function, at any contract. The same
 *   at Compound III (by its Bulker too, audit A4-L138) and Morpho, and taking ETH out of Lido (audit A4-M13); a token
 *   sent to another network by a bridge of its own (audit A4-M15); and what is taken out of a liquidity position at the
 *   exchanges made after Uniswap's V3 (audit A4-M16).
 * - NFT markets: what a bulk transfer sends and what an order takes of the owner's (market.ts, audit A4-M17, A4-M18).
 * - A token's or a collection's own other ways to send what the owner holds (ownWays.ts, audit A4-M19).
 * Everyone who receives is named, the owner's own reading of a multicall kept (audit A4-C280). A call already red for
 * something else is left as it was read: its own warning says more.
 */

/** All of what a call moves, in the shares below: a router's own scale. */
export const FEE_ALL = 10n ** 18n;
/**
 * The most a site may take in fees without the sheet being red, all of them together, as a share of FEE_ALL: 1 % (the
 * owner's decision D22 of 2026-12-25; before it none, Claude's decision of 2026-12-13, DECISIONS D39). Uniswap's own
 * interface takes none on its swaps, but services that build theirs with its API do: 0.25 % on most of the swaps read on
 * 2026-12-23 (audit A4-J54). How much it is stands on every sheet, blue or red (siteFeeOf).
 */
export const FEE_SHARE_MAX = FEE_ALL / 100n;
/** Up to here a sheet that is red for the fee says that, and no more; past it, who gets the fee is who receives, like any other (audit A4-J54). */
const FEE_SAID_MAX = FEE_ALL / 20n;
const BIPS = 10n ** 14n;
/** The amount that means "all the contract holds" (Universal Router, V4). */
const CONTRACT_BALANCE = 2n ** 255n;
const MSG_SENDER = '0x0000000000000000000000000000000000000001';
const ADDRESS_THIS = '0x0000000000000000000000000000000000000002';
const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * Universal Router's versions: their command numbers are read with these masks (v1 had NFT commands from 0x10). V2.1 is
 * v2 with a limit for every hop of a swap, which moves the amount of V4's path swaps to another word (V4_PATH_IN); V2.3 is
 * V2.1 with commands of its own, and an amount that stands for one looked up on the way (RESOLVED).
 */
type UrVersion = 'v1' | 'v2' | 'v2.1' | 'v2.3';
const lower = (list: string[]) => new Set(list.map((a) => a.toLowerCase()));
/**
 * From docs.uniswap.org and the universal-router repository's deploy-addresses (read 2026-12-13); for the networks the
 * owner adds and the app has a token list for, Arbitrum One and Robinhood Chain, here and below, from
 * developers.uniswap.org/deployments.json and the same repository, each asked of the chain (2026-12-23, audit A4-L15).
 * V2.1 (Base), V2.2 and V2.3.1 from the same two, their verified sources read against V2.1.2's (2026-12-23, audit
 * A4-L130). Uniswap brings out a new one every few months, and what is not here is a call not read: look at both lists
 * before every release (docs/EAS.md). Other added networks are not read: SCREENS.md says so.
 */
const UR: Record<UrVersion, Set<string>> = {
  v2: lower([
    // Ethereum, Polygon, Base, Sepolia, Arbitrum One
    '0x66a9893cc07d91d95644aedd05d03f95e1dba8af',
    '0x1095692a6237d83c6a72f3f5efedb9a670c49223',
    '0x6ff5693b99212da76ad316178a184ab56d299b43',
    '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b',
    '0xa51afafe0263b40edaef0df8781ea9aa03e381a3',
  ]),
  'v2.1': lower([
    // Ethereum: V2.1.1, V2.1.2, V2.2
    '0x4C82D1fBFe28C977cBB58D8C7FF8FCF9F70a2cCA',
    '0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85',
    '0xab863E752Bf67D8DCDD929EaAe9Be9dc83Fb3BbB',
    // Polygon: V2.1.1, V2.1.2
    '0x8B844f885672f333Bc0042cB669255f93a4C1E6b',
    '0xDc264714F68d84CF29BC605589405E78bDBE7C9f',
    // Base: V2.1, V2.1.1, V2.1.2, V2.2
    '0xF3A4F4094BD2c6C06cA2F61789d8727B8d1e7259',
    '0xFdf682F51FE81Aa4898F0AE2163d8A55c127fbC7',
    '0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40',
    '0xBE2257d1aAfBE6B73F67A9ac971C2F0B344Bb3c5',
    // Sepolia: V2.1.1, V2.1.2, V2.2
    '0x7dfd4f31be6814d2906bde155c3e1b146eac1468',
    '0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3',
    '0x5093f1CDED83d99FfEd6602dA6260672ae16787c',
    // Arbitrum One: V2.1.2 (its V2.1.1 has Polygon's address)
    '0x2d01411773c8C24805306E89A41F7855C3c4Fe65',
    // Robinhood Chain: V2.1.1, V2.1.2
    '0x8876789976decbfcbbbe364623c63652db8c0904',
    '0x204FAca1764B154221e35c0d20aBb3c525710498',
  ]),
  // V2.3.1, since 2026-12-17: one address on every network.
  'v2.3': lower(['0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8']),
  v1: lower([
    // Ethereum only: V1 (on Polygon the same address is UnsupportedProtocol, which only reverts).
    '0xEf1c6E67703c7BD7107eed8303Fbe6EC2554BF6B',
    // V1.2 with V2: Ethereum, Base and Sepolia at the same address.
    '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD',
    // Polygon: V1, V1.2 without and with V2
    '0x4C60051384bd2d3C01bfc845Cf5F4b44bcbE9de5',
    '0x643770E279d5D0733F21d6DC03A8efbABf3255B4',
    '0xec7BE89e9d109e7e3Fec59c222CF297125FEFda2',
    // Base: V1.2 without V2
    '0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4',
    // Arbitrum One: V1.2 with V2 (V1 has Polygon's address, V1.2 without V2 Base's)
    '0x5E325eDA8064b456f4781070C0738d849c824258',
  ]),
};
const URS = Object.keys(UR) as UrVersion[];
/** Which Universal Router stands at an address, if one does. */
const urAt = (to: string): UrVersion | undefined => URS.find((v) => UR[v].has(to.toLowerCase()));
/**
 * Uniswap's SwapProxy (one address each on every network; the second is the one its API has the tokens allowed to): for
 * who signs no Permit2 allowance. It takes the tokens by their own allowance, puts them on the router its caller names,
 * and has that router carry out the commands (audit A4-L130).
 */
const SWAP_PROXIES = lower(['0x0000000085E102724e78eCd2F45DC9cA239Affad', '0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9']);
/** V3's SwapRouter (Ethereum, Polygon, Arbitrum One): its placeholder for itself is 0, and it never pays from its own balance. */
const SWAP_ROUTER_V1 = '0xe592427a0aece92de3edee1f18e0157c05861564';
// SwapRouter02, whose addresses are in decode.ts: 1 is the caller, 2 the router; an amountIn of 0 is what it holds.
/** V3's NonfungiblePositionManager (Ethereum, Polygon, Arbitrum One; Base; Robinhood Chain; Sepolia). */
const POSITIONS_V3 = lower(['0xC36442b4a4522E871399CD717aBDD847Ab11FE88', '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1', '0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3', '0x1238536071E1c677A632429e3655c799b22cDA52']);
/**
 * The one behind each SwapRouter02, and behind PancakeSwap's routers (Ethereum and BNB Chain, Base, Arbitrum One) and its
 * farms there, as each says itself (positionManager(), nonfungiblePositionManager(), asked of each on 2026-12-24): one
 * question less before the swipe (audit A4-J176, A4-J190).
 */
export const POSITIONS_BEHIND: ReadonlyMap<string, Address> = new Map(
  (
    [
      ['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', '0xC36442b4a4522E871399CD717aBDD847Ab11FE88'],
      ['0x2626664c2603336e57b271c5c0b26f421741e481', '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1'],
      ['0xcaf681a66d020601342297493863e78c959e5cb2', '0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3'],
      ['0x3bfa4769fb09eefc5a80d6e87c3b9c650f7ae48e', '0x1238536071E1c677A632429e3655c799b22cDA52'],
      ['0x13f4ea83d0bd40e75c8222255bc855a974568dd4', '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'],
      ['0x678aa4bf4e210cf2166753e054d5b7c31cc7fa86', '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'],
      ['0x32226588378236fd0c7c4053999f88ac0e5cac77', '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'],
      ['0x556b9306565093c855aea9ae92a594704c2cd59e', '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'],
      ['0xc6a2db661d5a5690172d8eb0a7dea2d3008665a3', '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'],
      ['0x5e09acf80c0296740ec5d6f643005a4ef8daa694', '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'],
    ] as const
  ).map(([router, at]) => [router, getAddress(at)]),
);
/** V4's PositionManager (Ethereum, Polygon, Sepolia; Base, checked on developers.uniswap.org by the review; Arbitrum One, Robinhood Chain). */
const POSITIONS_V4 = lower([
  '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e',
  '0x1ec2ebf4f37e7363fdfe3551602425af0b3ceef9',
  '0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4',
  '0x7c5f5a4bbd8fd63184577525326123b519429bdc',
  '0xd88F38F930b7952f2DB2432Cb002E7abbF3dD869',
  '0x58daec3116aae6D93017bAAea7749052E8a04fA7',
]);
/** V2's Router02 (Ethereum, Polygon, Base and Arbitrum One, Sepolia, Robinhood Chain). */
const V2_ROUTERS = lower(['0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D', '0xedf6066a2b290C185783862C7F4776A2C8077AD1', '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24', '0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3', '0x89e5DB8B5aA49aA85AC63f691524311AEB649eba']);
/** V2's factories (Ethereum, Polygon, Base, Sepolia, Arbitrum One, Robinhood Chain) and its pairs' init code hash: a mixed route pays a pair directly. */
const V2_FACTORIES: string[] = ['0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f', '0x9e5A52f57b3038F1B8EeE45F28b3C1967e22799C', '0x8909Dc15e40173Ff4699343b6eB8132c65e18eC6', '0xF62c03E08ada871A0bEb309762E260a7a6a880E6', '0xf1D7CC64Fb4452F05c498126312eBE29f30Fbcf9', '0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f'];
const V2_PAIR_HASH: Hex = '0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f';
/** The wrapped coin these contracts wrap and unwrap: WETH (Ethereum, Base, Sepolia), WPOL (Polygon), WETH (Arbitrum One, Robinhood Chain); WBNB, for PancakeSwap on its home network (audit A4-J86); WAVAX, for Uniswap's V4 on Avalanche (A4-J107). */
const WRAPPED = lower(['0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', '0x4200000000000000000000000000000000000006', '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14', '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7']);

/** Whether `to` is one of Uniswap's routers or position managers that this file reads. */
export function isUniswap(to: string): boolean {
  const a = to.toLowerCase();
  return urAt(a) !== undefined || SWAP_PROXIES.has(a) || a === SWAP_ROUTER_V1 || SWAP_ROUTERS_02.has(a) || POSITIONS_V3.has(a) || POSITIONS_V4.has(a) || V2_ROUTERS.has(a);
}

class Unread extends Error {}
const unread = (): never => {
  throw new Unread();
};
/** Someone other than the owner receives: kept, and the reading goes on, since others may too (audit A4-C280). */
const payout = (st: State, to: string): void => {
  const a = getAddress(to);
  if (!st.payees.includes(a)) st.payees.push(a);
};

/**
 * What the contract called holds for this call, token by token ('eth' for the coin, 'wrapped' for its wrapped form),
 * with the amount where it is known (null: not known); who else than the owner receives; and the fees it pays to others.
 */
type State = {
  self: string;
  to: string;
  held: Map<string, bigint | null>;
  payees: Address[];
  siteFee: SiteFee;
  trade: Trade;
  /** A pool on the way has code of somebody's that may take a part too, and how much does not stand in the call (mayTake). */
  hooked?: true;
  positions: PositionCheck[];
  moves: Moves;
  /** Called through SwapProxy, at this address: the router's caller is that contract, not the owner. */
  proxied?: string;
};

/**
 * A position some of the owner's tokens are added to, to be asked of the chain before the swipe, since its owner can
 * take out what was added: V3's positions contract adds to anyone's (increaseLiquidity; audit A3-M1), V4's to any whose
 * owner has approved the caller, which an attacker does alone (audit A4-M4). What is asked is always the position's
 * owner, never who may add to it. `via`: the contract called, the positions contract itself or SwapRouter02 (whose
 * positionManager() holds the positions).
 *
 * With `sent`, a V3 position whose tokens are taken out and left on the contract called, where anyone may take them:
 * these were sent on from there afterwards (heldKey), as is done when the owner wants the coin and not its wrapped form.
 * Asked then is which two tokens the position has: both have to be among them (audit A4-M16).
 *
 * With `pool`, a plan (V4's, or one made as V4 is) that takes tokens out of positions and puts them into others, or into
 * a new one: with no allowance before it, all of it can go into a pool that somebody made with the same two tokens, at a
 * price or with rules of their own, where it is theirs to take though the position is the owner's (audit A4-M20). Asked
 * then is which pool each of `ids` is in: all of them in one, and in the one of `key`, a new position's pool, when there
 * is one (its words, as the step has them).
 *
 * `soft`: the call's name is so plain that another contract may mean something else by it (addedToLocks). One that names
 * no owner for that number then leaves the call as it was read.
 *
 * With `coin`, no position at all: a token that a swap left on the contract called, which then unwrapped its wrapped coin
 * for the owner. Asked is whether this is that coin, on a network whose own the app does not know (audit A4-J169).
 */
export type PositionCheck = { tokenId: bigint; via: Address; router: boolean; soft?: true; sent?: readonly string[]; pool?: { ids: readonly bigint[]; key?: Hex }; coin?: Address };
type Dest = 'owner' | 'held' | 'other';
/** V4's SWAP_EXACT_IN, whose amount stands behind a limit for every hop from V2.1 on (each version's verified source read, 2026-12-23). */
const V4_PATH = '(address currency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path';
const V4_PATH_IN = { v2: `(address from, ${V4_PATH}, uint128 amountIn, uint128 least) p`, later: `(address from, ${V4_PATH}, uint256[] perHop, uint128 amountIn, uint128 least) p` };
/** A token by the name these contracts hold it under: 'eth' for the coin (address 0), 'wrapped' for its wrapped form. */
export const heldKey = (token: string): string => {
  const a = token.toLowerCase();
  return a === ZERO ? 'eth' : WRAPPED.has(a) ? 'wrapped' : a;
};
function add(st: State, key: string, amount: bigint | null): void {
  const was = st.held.get(key);
  st.held.set(key, was === undefined ? amount : was === null || amount === null ? null : was + amount);
}
/** Used up from what is held: 'all' empties it; a known amount lowers a known holding; an unknown one (null) leaves it. */
function consume(st: State, key: string, amount: bigint | 'all' | null): void {
  const was = st.held.get(key);
  if (was === undefined || amount === null) return;
  if (amount === 'all') st.held.delete(key);
  else if (was !== null) {
    if (was - amount <= 0n) st.held.delete(key);
    else st.held.set(key, was - amount);
  }
}
/**
 * What the owner pays with, what the swaps buy, what fees are taken of, and what goes to the owner of what lies there,
 * token by token. A fee is a share of all that the contract holds of a token at that moment, so it is one of the trade
 * only when nothing but the trade lies there: 1 % of all the owner's USDC, put there beside a swap of 100 and sent back,
 * is more than the swap itself, and "1 %" all the same (ofTheTrade). `round`: it was taken of a token that V4's swaps
 * come round to again, and so of money that the pools may only have lent for it (readV4Actions).
 */
type Trade = Record<'gives' | 'buys' | 'fees' | 'back', Set<string>> & { round: boolean };
/** Its name there (heldKey); the coin and its wrapped form are the same money. */
const moneyOf = (key: string): string => (key === 'wrapped' ? 'eth' : key);
const gives = (st: State, token: string): void => void st.trade.gives.add(moneyOf(heldKey(token)));
const buys = (st: State, token: string): void => void st.trade.buys.add(moneyOf(heldKey(token)));
/**
 * What an exact-in swap buys on its way, from one token of its path to the next: a pool that stops part way leaves some of
 * it, on the router or as a credit, and it is there for the plan's next steps as what any other swap bought. (The coin and
 * its wrapped form are changed into each other: nothing is bought.)
 */
const passes = (st: State, path: readonly string[]): void =>
  path.slice(1, -1).forEach((x, i) => {
    if (moneyOf(heldKey(x)) !== moneyOf(heldKey(path[i]))) buys(st, x);
  });
/** What lies there by this name goes to the owner, or a share of it does. (Also where nothing is known to: a swap that stops part way leaves some.) */
const sentBack = (st: State, key: string): void => void st.trade.back.add(moneyOf(key));
/** Whether the fees' share is one of the trade: nothing that the owner pays with is bought again, and nothing that a fee was taken of comes back to them. */
const ofTheTrade = (t: Trade): boolean => !t.round && ![...t.gives].some((k) => t.buys.has(k) || (t.fees.has(k) && t.back.has(k)));
/** Whether one comes back to a token by these ways, each from one token to the next. */
function comesRound(ways: ReadonlyMap<string, ReadonlySet<string>>, token: string): boolean {
  const seen = new Set<string>();
  const next = [token];
  for (let at = next.pop(); at !== undefined; at = next.pop()) {
    for (const to of ways.get(at) ?? []) {
      if (to === token) return true;
      if (seen.has(to)) continue;
      seen.add(to);
      next.push(to);
    }
  }
  return false;
}
/**
 * What a V4 pool's own code (its hook) may take for itself: a part of a swap, or of what is put in. The last bits of its
 * address say so (Hooks.sol of Uniswap's v4-core, read 2026-12-25). Whoever makes a pool picks the code, a site too.
 */
const HOOK_TAKES = { swap: 0b1100n, adding: 0b0010n };
const mayTake = (st: State, hook: string, of: bigint): void => {
  if (BigInt(hook) & of) st.hooked = true;
};
const noFee = (): SiteFee => ({ share: 0n, to: [], of: [] });
/**
 * One fee more: a share of `token`, to `to`. It is taken of what the others have left, so two of 0.5 % come to a little less
 * than 1 %: Uniswap's SDK, which splits a fee between several, names the later ones by so much more, rounded down; so is
 * each here, or one of exactly 1 % came out a trace above it. (More than all of it nobody can take.)
 */
function addFee(f: SiteFee, token: string, to: string, share: bigint): void {
  if (share === 0n) return;
  f.share += ((FEE_ALL - f.share) * (share < FEE_ALL ? share : FEE_ALL)) / FEE_ALL;
  const [a, of] = [getAddress(to), getAddress(token)];
  if (!f.to.includes(a)) f.to.push(a);
  if (!f.of.includes(of)) f.of.push(of);
}
/** A share of all that the contract holds of `token`, to someone else. */
function fee(st: State, token: string, to: string, share: bigint): void {
  addFee(st.siteFee, token, to, share);
  if (share > 0n) st.trade.fees.add(moneyOf(heldKey(token)));
}
/** A share of all that the contract holds of `token`, sent on: to someone else a fee; to the owner, what lies there comes back to them. */
function shareOut(st: State, dest: Dest, token: string, to: string, share: bigint): void {
  if (dest === 'other') fee(st, token, to, share);
  if (dest === 'owner' && share > 0n) sentBack(st, heldKey(token));
}
/** The wrapped coin held, unwrapped and kept: it is held as the coin now. */
function unwrapKept(st: State): void {
  const w = st.held.get('wrapped');
  st.held.delete('wrapped');
  if (w !== undefined) add(st, 'eth', w);
}

// ---- Reading encoded arguments ----

const MAX_DEPTH = 3;
const MAX_ITEMS = 64;
/** The most positions one call may add to and still be asked about (audit A3-M1; Claude's choice). */
const MAX_POSITIONS = 4;

/**
 * What the plans of one call do with positions: those they take from, those they add to, and the pools of those they make
 * (audit A4-M20); `bins`: the pools in steps of a price that are taken from and put into. Of all the plans together: in a
 * multicall one can leave on the contract what the next one uses (audit A4-J130).
 */
type Moves = { from: Set<bigint>; into: Set<bigint>; pools: Set<Hex>; bins: { from: Set<Hex>; into: Set<Hex> } };
const noMoves = (): Moves => ({ from: new Set(), into: new Set(), pools: new Set(), bins: { from: new Set(), into: new Set() } });
/** The question whether what is taken out of positions stays in the pool it was in (PositionCheck's `pool`); none for a call that only takes out, or only puts in. */
function samePool({ from, into, pools, bins }: Moves, via: string): PositionCheck[] {
  // With these, each step says itself which pool it is.
  if (bins.from.size && bins.into.size && new Set([...bins.from, ...bins.into]).size > 1) unread();
  if (!from.size || !(into.size + pools.size)) return [];
  const ids = [...new Set([...from, ...into])];
  if (pools.size > 1 || ids.length > MAX_POSITIONS) unread();
  const [key] = pools;
  return ids.length > 1 || key ? [{ tokenId: ids[0], via: getAddress(via), router: false, pool: { ids, ...(key ? { key } : null) } }] : [];
}
/**
 * The words that name a pool, of those that begin at `at`: V4's five, or the six of PancakeSwap's Infinity, whose fourth
 * is the contract that keeps the pools (checked there against itself); V4 has a price step in that place, no more than
 * 32,767.
 */
export function poolKey(words: Hex, at = 0): Hex {
  const [from, size] = [10 + at * 64, (word(words, at + 3) < 1n << 24n ? 5 : 6) * 64];
  return `0x${words.slice(from, from + size).padEnd(size, '0').toLowerCase()}`;
}
/** A step's words, or an answer's, as word() reads a call's: with room for a function before them. */
export const asCall = (words: Hex): Hex => `0x00000000${words.slice(2)}`;

function params(types: string, input: Hex): readonly unknown[] {
  try {
    return decodeAbiParameters(parseAbiParameters(types as never) as never, input) as readonly unknown[];
  } catch {
    return unread();
  }
}
const lowerAddr = (v: unknown) => String(v).toLowerCase();

/** A V3 path's first and last token (token, fee, token, …). */
function v3Ends(path: Hex): [string, string] {
  const hex = path.slice(2);
  if (hex.length < 86 || (hex.length - 40) % 46 !== 0) unread();
  return [`0x${hex.slice(0, 40)}`, `0x${hex.slice(-40)}`];
}

/** The tokens of a V3 path, from its first to its last. */
const v3Tokens = (path: Hex): string[] => {
  const ends = v3Ends(path);
  const between = Array.from({ length: (path.length - 42) / 46 - 1 }, (_, i) => `0x${path.slice(48 + i * 46, 88 + i * 46)}`);
  return [ends[0], ...between, ends[1]];
};

/** V2 pairs of two tokens, on each network's factory. */
function pairOf(x: string, y: string): Set<string> {
  const [t0, t1] = x.toLowerCase() < y.toLowerCase() ? [x, y] : [y, x];
  const salt = keccak256(encodePacked(['address', 'address'], [getAddress(t0), getAddress(t1)]));
  return new Set(V2_FACTORIES.map((from) => getCreate2Address({ from: getAddress(from.toLowerCase()), salt, bytecodeHash: V2_PAIR_HASH }).toLowerCase()));
}

/** Calls read by their ABI: the function and its arguments; a call to another function is not read. */
function call(abi: readonly AbiFunction[], data: Hex): { fn: AbiFunction; args: readonly unknown[] } {
  const sel = data.slice(0, 10).toLowerCase();
  const fn = abi.find((f) => toFunctionSelector(f) === sel) ?? unread();
  try {
    return { fn, args: decodeAbiParameters(fn.inputs, `0x${data.slice(10)}`) };
  } catch {
    return unread();
  }
}

// ---- Universal Router: commands, each with its own encoded input. ----

const UR_ABI = parseAbi(['function execute(bytes commands, bytes[] inputs)', 'function execute(bytes commands, bytes[] inputs, uint256 deadline)']);

function plan(data: Hex): { commands: Hex; inputs: readonly Hex[] } {
  const [commands, inputs] = params('bytes, bytes[]', data) as [Hex, readonly Hex[]];
  if (sharesData(inputs, data)) unread();
  return { commands, inputs };
}

/** V2.3's amount that means "what the RESOLVE before this found": how much is not known here. */
const RESOLVED = 2n ** 128n - 1n;
type HowMuch = (n: bigint) => bigint | null;
const asWritten: HowMuch = (n) => n;
const orResolved: HowMuch = (n) => (n === RESOLVED ? null : n);

/** Where a recipient sends to, for the Universal Router: 1 is the caller, 2 the router. */
function urDest(st: State, r: string): Dest {
  const a = r.toLowerCase();
  // Through SwapProxy the caller is that contract: what it is paid stays there, and Uniswap's own calls never do it.
  if (st.proxied && (a === MSG_SENDER || a === st.proxied)) unread();
  if (a === MSG_SENDER || a === st.self) return 'owner';
  if (a === ADDRESS_THIS || a === st.to) return 'held';
  return 'other';
}
/**
 * Where a recipient the contract passes on as it is sends to: no placeholder (audit A3-L2). 1 and 2 are then the
 * addresses 0x…01 and 0x…02, where what is sent is lost.
 */
function literalDest(st: State, r: string): Dest {
  const a = r.toLowerCase();
  if (a === st.proxied) unread();
  if (a === st.self) return 'owner';
  if (a === st.to) return 'held';
  return 'other';
}

function readUniversal(version: UrVersion, commands: Hex, inputs: readonly Hex[], st: State, depth: number): void {
  const bytes = commands.slice(2).match(/../g) ?? [];
  if (bytes.length !== inputs.length || bytes.length > MAX_ITEMS || depth > MAX_DEPTH) unread();
  const mask = version === 'v1' ? 0x3f : 0x7f;
  const raw = bytes.map((b) => parseInt(b, 16));
  // A command allowed to fail could fail on purpose and leave what it would have swept: not read.
  if (raw.some((c) => c & 0x80)) unread();
  const sum = version === 'v2.3' ? orResolved : asWritten;
  const spent = (n: bigint) => (n === CONTRACT_BALANCE ? 'all' : sum(n));
  /**
   * Whether what a step sends goes to the V2 pair that the next step swaps from, as Uniswap's SDK writes a route over
   * several kinds of pools. The next step says so by an amount of 0 (paid already), or, as older SDKs wrote it, takes all
   * that the router holds besides. (Of this very token: whatever else lies in a pair is not the owner's any more.)
   */
  const paysNext = (k: number, recipient: string, token: string): boolean => {
    if ((raw[k + 1] & mask) !== 0x08) return false;
    const [, amountIn, , path, payerIsUser] = params('address, uint256, uint256, address[], bool', inputs[k + 1]) as [string, bigint, bigint, readonly string[], boolean];
    const paid = amountIn === 0n || (amountIn === CONTRACT_BALANCE && !payerIsUser);
    return paid && path.length >= 2 && lowerAddr(path[0]) === lowerAddr(token) && pairOf(path[0], path[1]).has(recipient.toLowerCase());
  };
  /** A swap step's output: to the owner, kept on the router, or to the V2 pair the next step swaps from (paid). */
  const swapOut = (k: number, recipient: string, token: string, amount: bigint | null) => {
    const dest = urDest(st, recipient);
    buys(st, token);
    if (dest === 'held') return add(st, heldKey(token), amount);
    if (dest === 'owner') return;
    if (!paysNext(k, recipient, token)) payout(st, recipient);
  };
  raw.forEach((c, k) => {
    const input = inputs[k];
    const command = c & mask;
    switch (command) {
      case 0x00: {
        // V3_SWAP_EXACT_IN (recipient, amountIn, amountOutMin, path, payerIsUser)
        const [recipient, amountIn, , path, payerIsUser] = params('address, uint256, uint256, bytes, bool', input) as [string, bigint, bigint, Hex, boolean];
        const [from, to] = v3Ends(path);
        passes(st, v3Tokens(path));
        if (payerIsUser) gives(st, from);
        else consume(st, heldKey(from), spent(amountIn));
        return swapOut(k, recipient, to, null);
      }
      case 0x01: {
        // V3_SWAP_EXACT_OUT: its path runs from what is bought; what it pays with may be left over, never used up.
        const [recipient, amountOut, , path, payerIsUser] = params('address, uint256, uint256, bytes, bool', input) as [string, bigint, bigint, Hex, boolean];
        const [to, from] = v3Ends(path);
        if (payerIsUser) gives(st, from);
        return swapOut(k, recipient, to, sum(amountOut));
      }
      case 0x08: {
        // V2_SWAP_EXACT_IN (recipient, amountIn, amountOutMin, path, payerIsUser); an amountIn of 0 was paid already.
        const [recipient, amountIn, , path, payerIsUser] = params('address, uint256, uint256, address[], bool', input) as [string, bigint, bigint, readonly string[], boolean];
        if (path.length < 2 || path.length > MAX_ITEMS) unread();
        if (payerIsUser) gives(st, path[0]);
        else if (amountIn !== 0n) consume(st, heldKey(path[0]), spent(amountIn));
        return swapOut(k, recipient, path[path.length - 1], null);
      }
      case 0x09: {
        // V2_SWAP_EXACT_OUT (recipient, amountOut, amountInMax, path, payerIsUser)
        const [recipient, amountOut, , path, payerIsUser] = params('address, uint256, uint256, address[], bool', input) as [string, bigint, bigint, readonly string[], boolean];
        if (path.length < 2 || path.length > MAX_ITEMS) unread();
        if (payerIsUser) gives(st, path[0]);
        return swapOut(k, recipient, path[path.length - 1], sum(amountOut));
      }
      case 0x02: {
        // PERMIT2_TRANSFER_FROM (token, recipient, amount): never to a pair.
        const [token, recipient, amount] = params('address, address, uint160', input) as [string, string, bigint];
        gives(st, token);
        return put(st, urDest(st, recipient), recipient, token, sum(amount));
      }
      case 0x0d: {
        // PERMIT2_TRANSFER_FROM_BATCH: (from, to, amount, token)[]. Up to V2.2 the router hands the batch to Permit2 as
        // it is: its `to` is no placeholder (audit A3-L2). V2.3 reads each as anywhere else.
        const [list] = params('(address from, address to, uint160 amount, address token)[]', input) as [readonly { to: string; amount: bigint; token: string }[]];
        if (list.length > MAX_ITEMS) unread();
        return list.forEach((x) => {
          gives(st, x.token);
          put(st, version === 'v2.3' ? urDest(st, x.to) : literalDest(st, x.to), x.to, x.token, sum(x.amount));
        });
      }
      case 0x04: {
        // SWEEP (token, recipient, amountMin): all the router holds of it.
        const [token, recipient] = params('address, address, uint256', input) as [string, string];
        return out(st, urDest(st, recipient), recipient, token);
      }
      case 0x05: {
        // TRANSFER (token, recipient, value)
        const [token, recipient, value] = params('address, address, uint256', input) as [string, string, bigint];
        return out(st, urDest(st, recipient), recipient, token, sum(value));
      }
      case 0x06: {
        // PAY_PORTION (token, recipient, bips)
        const [token, recipient, bips] = params('address, address, uint256', input) as [string, string, bigint];
        return shareOut(st, urDest(st, recipient), token, recipient, bips * BIPS);
      }
      case 0x07: {
        // PAY_PORTION_FULL_PRECISION (token, recipient, portion of 10^18); a placeholder in v1
        if (version === 'v1') unread();
        const [token, recipient, portion] = params('address, address, uint256', input) as [string, string, bigint];
        return shareOut(st, urDest(st, recipient), token, recipient, portion);
      }
      case 0x0b: {
        // WRAP_ETH (recipient, amount): the coin the router holds, wrapped.
        const [recipient, amount] = params('address, uint256', input) as [string, bigint];
        const all = amount === CONTRACT_BALANCE;
        const coin = st.held.get('eth');
        const dest = urDest(st, recipient);
        if (dest === 'owner') sentBack(st, 'eth');
        consume(st, 'eth', spent(amount));
        if (dest === 'other') payout(st, recipient);
        // All it holds: the coin tracked (what was sent along), when that is all it is asked to wrap.
        if (dest === 'held' && (!all || coin !== undefined)) add(st, 'wrapped', all ? (coin ?? null) : sum(amount));
        return;
      }
      case 0x0c: {
        // UNWRAP_WETH (recipient, amountMin): all the wrapped coin the router holds.
        const [recipient] = params('address, uint256', input) as [string];
        return unwrapTo(st, urDest(st, recipient), recipient);
      }
      case 0x0f: {
        // UNWRAP_WETH_EXACT (recipient, amount): so much of the wrapped coin the router holds. V2.3's.
        if (version !== 'v2.3') unread();
        const [recipient, amount] = params('address, uint256', input) as [string, bigint];
        const dest = urDest(st, recipient);
        if (dest === 'owner') sentBack(st, 'wrapped');
        consume(st, 'wrapped', sum(amount));
        return put(st, dest, recipient, ZERO, sum(amount));
      }
      case 0x15: // RESOLVE: looks up an amount at a contract, for RESOLVED further on; nothing moves
      case 0x16: // V4_PROTOCOL_FEE_UPDATE, V3_PROTOCOL_FEE_UPDATE: the pool's fee brought up to date by Uniswap's own contract
      case 0x17:
        if (version !== 'v2.3') unread();
        return;
      case 0x03: // PERMIT2_PERMIT_BATCH: the allowance was signed on its own sheet
      case 0x0a: // PERMIT2_PERMIT
      case 0x0e: // BALANCE_CHECK_ERC20
        return;
      case 0x13: // V4_INITIALIZE_POOL
        if (version === 'v1') unread();
        return;
      case 0x10: // V4_SWAP
        if (version === 'v1') unread();
        return readV4Actions(input, 'swap', st, (r) => urDest(st, r), sum, version === 'v2' ? V4_PATH_IN.v2 : V4_PATH_IN.later, (to, token) => paysNext(k, to, token));
      case 0x21: {
        // EXECUTE_SUB_PLAN
        const sub = plan(input);
        return readUniversal(version, sub.commands, sub.inputs, st, depth + 1);
      }
      default:
        // The position managers' calls through the router (a migration: what they pay goes to the router, read
        // apart from its own plan), V3_POSITION_MANAGER_PERMIT, a bridge, v1's NFT markets, anything else.
        return unread();
    }
  });
}

const SWAP_PROXY_ABI = parseAbi(['function execute(address router, address token, uint256 amount, bytes commands, bytes[] inputs, uint256 deadline)']);

/**
 * SwapProxy (audit A4-L130): the tokens go to whatever address stands in the router's place before anything else, so
 * any other than Uniswap's own routers is who receives them. On a router they are held, and its commands say on.
 */
function readSwapProxy(data: Hex, st: State): void {
  const [router, token, amount, commands, inputs] = call(SWAP_PROXY_ABI, data).args as [Address, Address, bigint, Hex, readonly Hex[]];
  const version = urAt(router);
  if (!version) return payout(st, router);
  st.proxied = st.to;
  st.to = router.toLowerCase();
  if (amount > 0n) add(st, heldKey(token), amount);
  gives(st, token);
  readUniversal(version, commands, inputs, st, 0);
}

/** Tokens put somewhere by a transfer: to the owner, held, or to anyone else (a payout; a V2 pair too). */
function put(st: State, dest: Dest, recipient: string, token: string, amount: bigint | null): void {
  if (dest === 'other') payout(st, recipient);
  if (dest === 'held') add(st, heldKey(token), amount);
}
/** What is held of a token, all of it or `amount`, sent on: it leaves, to anyone but the owner as a payout; kept, it stays. */
function out(st: State, dest: Dest, recipient: string, token: string, amount: bigint | 'all' | null = 'all'): void {
  const key = heldKey(token);
  if (dest === 'other') payout(st, recipient);
  if (dest === 'owner') sentBack(st, key);
  if (dest !== 'held') consume(st, key, amount);
}
/** All of the wrapped coin that is held, unwrapped: kept as the coin, or sent on. */
function unwrapTo(st: State, dest: Dest, recipient: string): void {
  if (dest === 'other') payout(st, recipient);
  if (dest === 'held') return unwrapKept(st);
  if (dest === 'owner') sentBack(st, 'wrapped');
  st.held.delete('wrapped');
}

/** V4's actions, as its router ('swap') or its positions contract ('positions') runs them. `paysNext`: whether the router's next step swaps what goes to this address. */
function readV4Actions(unlockData: Hex, as: 'swap' | 'positions', st: State, dest: (r: string) => Dest, sum: HowMuch, pathIn = V4_PATH_IN.later, paysNext: (to: string, token: string) => boolean = () => false): void {
  const { commands: actions, inputs: list } = plan(unlockData);
  const bytes = actions.slice(2).match(/../g) ?? [];
  if (bytes.length !== list.length || bytes.length > MAX_ITEMS) unread();
  /**
   * What the plan's swaps take in, token by token, less what its steps have paid of it (audit A4-J53). null: not known
   * here (exact out, the credit left over, or a token the plan also brings in, of which less is owed), so paying
   * 「all that is owed」 is then not known to use up what the contract holds.
   */
  const owed = new Map<string, bigint | null>();
  const bought = new Set<string>();
  /**
   * From which token to which its swaps go, and of which a share is taken for somebody else. The pools are paid only when
   * the plan ends: 500,000 can be bought on credit beside the owner's 100, 1 % of it taken, and the rest sold back, and
   * the owner's 100 pays what is missing. So of a token that the swaps come round to again a share says nothing of how
   * much is taken. (Without such a round, all that is bought is paid with what the owner gives.)
   */
  const ways = new Map<string, Set<string>>();
  const shared = new Set<string>();
  const goes = (from: string, to: string) => {
    const [a, b] = [lowerAddr(from), lowerAddr(to)];
    ways.set(a, (ways.get(a) ?? new Set<string>()).add(b));
  };
  /** The tokens of a path, each hop of which is a swap of its own. */
  const hops = (path: readonly string[]) => {
    passes(st, path);
    path.slice(1).forEach((x, i) => goes(path[i], x));
  };
  let anyOwed = false;
  const { moves } = st;
  const due = (key: string): bigint | null => {
    const n = owed.get(key);
    return anyOwed ? null : n === undefined ? 0n : n;
  };
  const swapped = (from: string, to: string, amount: bigint | null) => {
    const [a, b] = [heldKey(from), heldKey(to)];
    const was = due(a);
    owed.set(a, was === null || amount === null || bought.has(a) ? null : was + amount);
    bought.add(b);
    buys(st, to);
    goes(from, to);
    if (owed.has(b)) owed.set(b, null);
  };
  /** A step that pays what is owed: all of it, or an amount; `own`: out of what the contract holds. */
  const pay = (currency: string, amount: bigint | 'owed', own: boolean) => {
    const key = heldKey(currency);
    if (!own) gives(st, currency);
    const was = due(key);
    const paid = amount === 'owed' ? was : amount === CONTRACT_BALANCE ? 'all' : sum(amount);
    if (own) consume(st, key, paid);
    // (Paid more than is owed, or before the swap: a credit, of which the next swap takes first.)
    owed.set(key, amount === 'owed' ? 0n : was === null || typeof paid !== 'bigint' || paid > was ? null : was - paid);
  };
  /** What the pools owe of a token, taken by the owner: some of what they paid in too, when it is the same one. */
  const taken = (recipient: string, ...tokens: string[]) => dest(recipient) === 'owner' && tokens.forEach((x) => st.trade.back.add(moneyOf(heldKey(x))));
  bytes.forEach((b, k) => {
    const p = list[k];
    const action = parseInt(b, 16);
    switch (action) {
      case 0x0e: {
        // TAKE (currency, recipient, amount): from the pool; an amount of 0 is what is owed.
        const [currency, recipient, amount] = params('address, address, uint256', p) as [string, string, bigint];
        if (paysNext(recipient, currency)) return;
        taken(recipient, currency);
        return put(st, dest(recipient), recipient, currency, amount === 0n ? null : sum(amount));
      }
      case 0x10: {
        // TAKE_PORTION (currency, recipient, bips)
        const [currency, recipient, bips] = params('address, address, uint256', p) as [string, string, bigint];
        const d = dest(recipient);
        shareOut(st, d, currency, recipient, bips * BIPS);
        if (d === 'other' && bips > 0n) shared.add(lowerAddr(currency));
        if (d === 'held') add(st, heldKey(currency), null);
        return;
      }
      case 0x11: {
        // TAKE_PAIR (currency0, currency1, recipient)
        const [c0, c1, recipient] = params('address, address, address', p) as [string, string, string];
        taken(recipient, c0, c1);
        put(st, dest(recipient), recipient, c0, null);
        return put(st, dest(recipient), recipient, c1, null);
      }
      case 0x14: {
        // SWEEP (currency, to): all the contract holds of it.
        const [currency, to] = params('address, address', p) as [string, string];
        return out(st, dest(to), to, currency);
      }
      case 0x0b: {
        // SETTLE (currency, amount, payerIsUser): paid from what the contract holds when not by the user.
        // The coin is always paid from what the contract holds; an amount of 0 is what is owed.
        const [currency, amount, payerIsUser] = params('address, uint256, bool', p) as [string, bigint, boolean];
        return pay(currency, amount === 0n ? 'owed' : amount, heldKey(currency) === 'eth' || !payerIsUser);
      }
      case 0x0c: {
        // SETTLE_ALL (currency, maxAmount): what is owed, by the caller; the coin from what the contract holds.
        const [currency] = params('address, uint256', p) as [string];
        return pay(currency, 'owed', heldKey(currency) === 'eth');
      }
      case 0x0f: {
        // TAKE_ALL (currency, minAmount): to the caller, who is not the owner through SwapProxy
        if (st.proxied) unread();
        const [currency] = params('address, uint256', p) as [string];
        return taken(MSG_SENDER, currency);
      }
      case 0x06: {
        // SWAP_EXACT_IN_SINGLE: (offset, poolKey (5 words), zeroForOne, amountIn, …)
        if (as !== 'swap') unread();
        const [offset, c0, c1, , , hook, zeroForOne, amountIn] = params('uint256, address, address, uint24, int24, address, bool, uint128', p) as [bigint, string, string, number, number, string, boolean, bigint];
        if (offset !== 32n) unread();
        mayTake(st, hook, HOOK_TAKES.swap);
        return swapped(zeroForOne ? c0 : c1, zeroForOne ? c1 : c0, amountIn === 0n ? null : sum(amountIn));
      }
      case 0x07: {
        // SWAP_EXACT_IN: (offset, currencyIn, path, …, amountIn, …). With no hop nothing is swapped, whatever it names.
        if (as !== 'swap' || (params('uint256', p) as [bigint])[0] !== 32n) unread();
        const [{ from, path, amountIn }] = params(pathIn, p) as [{ from: string; path: readonly { currency: string; hooks: string }[]; amountIn: bigint }];
        if (!path.length || path.length > MAX_ITEMS) unread();
        path.forEach((x) => mayTake(st, x.hooks, HOOK_TAKES.swap));
        hops([from, ...path.map((x) => x.currency)]);
        return swapped(from, path[path.length - 1].currency, amountIn === 0n ? null : sum(amountIn));
      }
      case 0x08: {
        // SWAP_EXACT_OUT_SINGLE (offset, poolKey, zeroForOne, …): pays what it needs, up to a most
        if (as !== 'swap') unread();
        const [offset, c0, c1, , , hook, zeroForOne] = params('uint256, address, address, uint24, int24, address, bool', p) as [bigint, string, string, number, number, string, boolean];
        if (offset !== 32n) unread();
        mayTake(st, hook, HOOK_TAKES.swap);
        return swapped(zeroForOne ? c0 : c1, zeroForOne ? c1 : c0, null);
      }
      case 0x09: {
        // SWAP_EXACT_OUT: (offset, currencyOut, path, …); what it pays with is the first of its path, and how much is not looked for
        if (as !== 'swap' || word(asCall(p), 0) !== 32n) unread();
        const [{ into, path }] = params(`(address into, ${V4_PATH}) p`, p) as [{ into: string; path: readonly { currency: string; hooks: string }[] }];
        if (path.length > MAX_ITEMS) unread();
        path.forEach((x) => mayTake(st, x.hooks, HOOK_TAKES.swap));
        buys(st, into);
        hops([...path.map((x) => x.currency), into]);
        anyOwed = true;
        return;
      }
      case 0x00: // INCREASE_LIQUIDITY (tokenId, …)
      case 0x04: {
        // INCREASE_LIQUIDITY_FROM_DELTAS (tokenId, …). To any position whose owner has approved the caller, which its
        // owner does alone, for anyone (audit A4-M4): whose it is, is asked of the chain, as for V3.
        if (as !== 'positions') unread();
        const [tokenId] = params('uint256', p) as [bigint];
        st.positions.push({ tokenId, via: getAddress(st.to), router: false });
        moves.into.add(tokenId);
        // (Which pool it is in, and so whose code runs there, the call does not say; nor do the next two.)
        st.hooked = true;
        return;
      }
      case 0x01: // DECREASE_LIQUIDITY: what comes out goes where a TAKE says, or into a pool (samePool)
      case 0x03: // BURN_POSITION: the same
        if (as !== 'positions') unread();
        moves.from.add(word(asCall(p), 0));
        st.hooked = true;
        return;
      case 0x0d: // SETTLE_PAIR: by the caller
      case 0x12: // CLOSE_CURRENCY: by or to the caller
        if (as !== 'positions') unread();
        return;
      case 0x13: {
        // CLEAR_OR_TAKE (currency, amountMax): what is owed is given up when it is amountMax or less, and goes to the
        // caller only when it is more. With an amountMax of 0 nothing can be given up; any other is not read (audit
        // A4-L59): what the owner takes out of a position could be thrown away on a blue sheet.
        if (as !== 'positions') unread();
        const [, amountMax] = params('address, uint256', p) as [string, bigint];
        if (amountMax !== 0n) unread();
        return;
      }
      case 0x15: {
        // WRAP (amount): the coin the contract holds
        if (as !== 'positions') unread();
        const [amount] = params('uint256', p) as [bigint];
        const coin = st.held.get('eth');
        consume(st, 'eth', amount === CONTRACT_BALANCE ? 'all' : amount);
        if (coin !== undefined) add(st, 'wrapped', amount === CONTRACT_BALANCE ? coin : amount);
        return;
      }
      case 0x16: {
        // UNWRAP (amount)
        if (as !== 'positions') unread();
        const [amount] = params('uint256', p) as [bigint];
        const w = st.held.get('wrapped');
        consume(st, 'wrapped', amount === CONTRACT_BALANCE ? 'all' : amount);
        if (w !== undefined) add(st, 'eth', amount === CONTRACT_BALANCE ? w : amount);
        return;
      }
      case 0x02: {
        // MINT_POSITION: (poolKey (5 words), tickLower, tickUpper, liquidity, amount0Max, amount1Max, owner, …)
        if (as !== 'positions') unread();
        const [, , , , hook, , , , , , owner] = params('address, address, uint24, int24, address, int24, int24, uint256, uint128, uint128, address', p) as string[];
        mayTake(st, hook, HOOK_TAKES.adding);
        if (dest(owner) !== 'owner') payout(st, owner);
        moves.pools.add(poolKey(asCall(p)));
        return;
      }
      case 0x05: {
        // MINT_POSITION_FROM_DELTAS: (poolKey, tickLower, tickUpper, amount0Max, amount1Max, owner, …)
        if (as !== 'positions') unread();
        const [, , , , hook, , , , , owner] = params('address, address, uint24, int24, address, int24, int24, uint128, uint128, address', p) as string[];
        mayTake(st, hook, HOOK_TAKES.adding);
        if (dest(owner) !== 'owner') payout(st, owner);
        moves.pools.add(poolKey(asCall(p)));
        return;
      }
      default:
        return unread();
    }
  });
  if ([...shared].some((x) => comesRound(ways, x))) st.trade.round = true;
}

// ---- SwapRouter and SwapRouter02 ----

const SWAP_ROUTER_ABI = parseAbi([
  // SwapRouter (with a deadline in the struct) and SwapRouter02 (without)
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
  'function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params)',
  'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params)',
  'function exactOutput((bytes path, address recipient, uint256 deadline, uint256 amountOut, uint256 amountInMaximum) params)',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
  'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params)',
  'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params)',
  'function exactOutput((bytes path, address recipient, uint256 amountOut, uint256 amountInMaximum) params)',
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to)',
  'function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, address[] path, address to)',
  'function multicall(bytes[] data)',
  'function multicall(uint256 deadline, bytes[] data)',
  'function multicall(bytes32 previousBlockhash, bytes[] data)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient)',
  'function unwrapWETH9(uint256 amountMinimum)',
  'function unwrapWETH9WithFee(uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient)',
  'function unwrapWETH9WithFee(uint256 amountMinimum, uint256 feeBips, address feeRecipient)',
  'function sweepToken(address token, uint256 amountMinimum, address recipient)',
  'function sweepToken(address token, uint256 amountMinimum)',
  'function sweepTokenWithFee(address token, uint256 amountMinimum, address recipient, uint256 feeBips, address feeRecipient)',
  'function sweepTokenWithFee(address token, uint256 amountMinimum, uint256 feeBips, address feeRecipient)',
  'function refundETH()',
  'function wrapETH(uint256 value)',
  'function pull(address token, uint256 value)',
  'function selfPermit(address token, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function selfPermitIfNecessary(address token, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function selfPermitAllowed(address token, uint256 nonce, uint256 expiry, uint8 v, bytes32 r, bytes32 s)',
  'function selfPermitAllowedIfNecessary(address token, uint256 nonce, uint256 expiry, uint8 v, bytes32 r, bytes32 s)',
  // SwapRouter02's liquidity helpers: the router's own allowance to the positions, and a position made from what it holds.
  'function approveMax(address token)',
  'function approveMaxMinusOne(address token)',
  'function approveZeroThenMax(address token)',
  'function approveZeroThenMaxMinusOne(address token)',
  'function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Min, uint256 amount1Min, address recipient) params)',
  'function increaseLiquidity((address token0, address token1, uint256 tokenId, uint256 amount0Min, uint256 amount1Min) params)',
]);

type Struct = Record<string, unknown>;

function readSwapRouter(data: Hex, st: State, depth: number): void {
  const v1 = st.to === SWAP_ROUTER_V1;
  // SwapRouter: 0 is the router itself. SwapRouter02: 1 the caller, 2 the router.
  const dest = (r: string): Dest => {
    const a = r.toLowerCase();
    if (a === st.self || (!v1 && a === MSG_SENDER)) return 'owner';
    if (a === st.to || (v1 ? a === ZERO : a === ADDRESS_THIS)) return 'held';
    return 'other';
  };
  const { fn, args } = call(SWAP_ROUTER_ABI, data);
  const named = (name: string) => {
    const i = fn.inputs.findIndex((x) => x.name === name);
    return i < 0 ? undefined : args[i];
  };
  /** A swap's output: to the owner, or kept on the router; anyone else, a payout. */
  const swapOut = (recipient: string, token: string, amount: bigint | null) => {
    buys(st, token);
    put(st, dest(recipient), recipient, token, amount);
  };
  /** SwapRouter02 pays from what it holds when amountIn is 0 (CONTRACT_BALANCE); SwapRouter never does. */
  const usesHeld = (amountIn: bigint) => !v1 && amountIn === 0n;
  /**
   * Whoever pays a pool in the wrapped coin, the router itself too: the routers pay it from the coin they hold when they
   * hold at least that much (PeripheryPayments.pay), and the wrapped coin that was meant for it stays where it is. So with
   * the coin there it is not known what is left of which.
   */
  const fromCoin = (token: string): boolean => {
    if (heldKey(token) !== 'wrapped' || !st.held.has('eth')) return false;
    st.held.set('eth', null);
    return true;
  };
  /** An exact-in swap. The coin counts as used only when it is known to be enough; else the caller's WETH pays. */
  const paysFrom = (token: string, amountIn: bigint) => {
    if (usesHeld(amountIn)) return fromCoin(token) ? add(st, 'wrapped', null) : consume(st, heldKey(token), 'all');
    gives(st, token);
    const coin = st.held.get('eth');
    if (heldKey(token) === 'wrapped' && typeof coin === 'bigint' && coin >= amountIn) consume(st, 'eth', amountIn);
  };
  /** A swap that pays as much as it needs, or may stop part way. */
  const paysSome = (token: string) => {
    gives(st, token);
    fromCoin(token);
  };
  switch (fn.name) {
    case 'multicall': {
      const calls = args[args.length - 1] as readonly Hex[];
      if (depth >= MAX_DEPTH || calls.length > MAX_ITEMS || sharesData(calls, data)) unread();
      return calls.forEach((c) => readSwapRouter(c, st, depth + 1));
    }
    case 'exactInputSingle': {
      const p = args[0] as Struct;
      // With a price limit the swap may stop part way, and the routers do not check that amountIn was used up: what
      // was put on the router for it stays there unless swept or sent back afterwards (audit A3-L1). Uniswap's own
      // interface swaps with no limit (0).
      if (p.sqrtPriceLimitX96 === 0n) paysFrom(p.tokenIn as string, p.amountIn as bigint);
      else paysSome(p.tokenIn as string);
      return swapOut(p.recipient as string, p.tokenOut as string, null);
    }
    case 'exactInput': {
      const p = args[0] as Struct;
      const [from, to] = v3Ends(p.path as Hex);
      const tokens = v3Tokens(p.path as Hex);
      passes(st, tokens);
      paysFrom(from, p.amountIn as bigint);
      if (tokens.slice(1, -1).some(fromCoin)) add(st, 'wrapped', null);
      return swapOut(p.recipient as string, to, null);
    }
    case 'exactOutputSingle': {
      const p = args[0] as Struct;
      paysSome(p.tokenIn as string);
      return swapOut(p.recipient as string, p.tokenOut as string, p.amountOut as bigint);
    }
    case 'exactOutput': {
      const p = args[0] as Struct;
      const [to, from] = v3Ends(p.path as Hex);
      paysSome(from);
      return swapOut(p.recipient as string, to, p.amountOut as bigint);
    }
    case 'swapExactTokensForTokens':
    case 'swapTokensForExactTokens': {
      const [amount, , path, to] = args as [bigint, bigint, readonly string[], string];
      if (path.length < 2 || path.length > MAX_ITEMS) unread();
      const exactIn = fn.name === 'swapExactTokensForTokens';
      if (exactIn) paysFrom(path[0], amount);
      else paysSome(path[0]);
      return swapOut(to, path[path.length - 1], exactIn ? null : amount);
    }
    case 'unwrapWETH9':
    case 'unwrapWETH9WithFee':
    case 'sweepToken':
    case 'sweepTokenWithFee': {
      // Without a recipient: to the caller. A recipient or a fee's recipient written out is passed on as it is, with
      // no placeholder (PeripheryPayments; audit A3-L2): only swaps read 1 and 2 as the caller and the router.
      const recipient = (named('recipient') as string | undefined) ?? st.self;
      const feeTo = named('feeRecipient') as string | undefined;
      // (An unwrap's is the coin.)
      const token = (named('token') as string | undefined) ?? ZERO;
      const bips = feeTo === undefined ? 0n : (named('feeBips') as bigint);
      const toTaker = feeTo === undefined ? 'owner' : literalDest(st, feeTo);
      if (toTaker !== 'held') shareOut(st, toTaker, token, feeTo ?? st.self, bips * BIPS);
      const d = literalDest(st, recipient);
      if (fn.name.startsWith('unwrap')) unwrapTo(st, d, recipient);
      else out(st, d, recipient, token);
      // To the router itself: it stays there, for whoever sweeps next.
      if (toTaker === 'held' && bips > 0n) add(st, heldKey(token), null);
      return;
    }
    case 'refundETH':
      st.held.delete('eth');
      return;
    case 'wrapETH': {
      const value = args[0] as bigint;
      consume(st, 'eth', value);
      return add(st, 'wrapped', value);
    }
    case 'pull':
      gives(st, args[0] as string);
      return add(st, heldKey(args[0] as string), args[1] as bigint);
    case 'mint':
    case 'increaseLiquidity': {
      // A position made or added to from what the router holds of both tokens: only what the price range takes, so
      // both stay held until swept or unwrapped to the owner afterwards (audit A3-L1), as Uniswap's router-sdk does
      // (swapAndAddCallParameters).
      const p = args[0] as Struct;
      // The position goes to its recipient as written (ApproveAndCall passes it on; audit A3-L2).
      if (fn.name === 'mint' && literalDest(st, p.recipient as string) !== 'owner') payout(st, p.recipient as string);
      // Passed on to the positions contract as it is, for anyone's position (audit A3-M1): asked of the chain.
      if (fn.name === 'increaseLiquidity') st.positions.push({ tokenId: p.tokenId as bigint, via: getAddress(st.to), router: true });
      return;
    }
    default:
      // selfPermit…, approve…: nothing leaves.
      return;
  }
}

// ---- Liquidity positions ----

const POSITIONS_V3_ABI = parseAbi([
  'function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params)',
  'function increaseLiquidity((uint256 tokenId, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)',
  'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)',
  'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params)',
  'function burn(uint256 tokenId)',
  'function multicall(bytes[] data)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient)',
  'function sweepToken(address token, uint256 amountMinimum, address recipient)',
  'function refundETH()',
  'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96)',
  'function selfPermit(address token, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function selfPermitIfNecessary(address token, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function selfPermitAllowed(address token, uint256 nonce, uint256 expiry, uint8 v, bytes32 r, bytes32 s)',
  'function selfPermitAllowedIfNecessary(address token, uint256 nonce, uint256 expiry, uint8 v, bytes32 r, bytes32 s)',
]);

/** The ERC-721 calls of a positions contract: read by the decoder as they are alone (red for an NFT, audit A2-L19). */
const NFT_CALLS = new Set<string>(
  parseAbi([
    'function approve(address to, uint256 tokenId)',
    'function setApprovalForAll(address operator, bool approved)',
    'function transferFrom(address from, address to, uint256 tokenId)',
    'function safeTransferFrom(address from, address to, uint256 tokenId)',
    'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)',
    'function permit(address spender, uint256 tokenId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  ]).map((f) => toFunctionSelector(f)),
);

/** A position whose tokens are taken out and left on the contract called. */
const leave = (list: PositionCheck[], to: string, tokenId: bigint): void => void list.push({ tokenId, via: getAddress(to), router: false, sent: [] });
/** A sweep or an unwrap sends all the contract holds of a token: what the positions taken out before it left there too. */
const sendOn = (list: PositionCheck[], key: string): void => {
  for (const p of list) if (p.sent && !p.sent.includes(key)) p.sent = [...p.sent, key];
};
/** One whose tokens stay on the contract, for anyone to take: nothing was sent on from there after it. */
const leftThere = (list: readonly PositionCheck[]): boolean => list.some((p) => p.sent && !p.sent.length);

function readPositionsV3(data: Hex, st: State, depth: number): void {
  if (NFT_CALLS.has(data.slice(0, 10).toLowerCase())) return;
  const { fn, args } = call(POSITIONS_V3_ABI, data);
  // Its recipients are written out; none means the caller.
  const toOwner = (r: string) => r.toLowerCase() === st.self || payout(st, r);
  switch (fn.name) {
    case 'multicall': {
      const calls = args[0] as readonly Hex[];
      if (depth >= MAX_DEPTH || calls.length > MAX_ITEMS || sharesData(calls, data)) unread();
      return calls.forEach((c) => readPositionsV3(c, st, depth + 1));
    }
    case 'mint':
      toOwner((args[0] as Struct).recipient as string);
      return;
    case 'collect': {
      // To 0 (the manager itself) the tokens wait there for a sweep (review of b81a300); which tokens they are is the
      // position's, on chain: asked before the swipe, once something was sent on (below). The Uniswap interface
      // collects so when the owner takes ETH.
      const { recipient, tokenId } = args[0] as Struct;
      const r = lowerAddr(recipient);
      if (r === ZERO || r === st.to) leave(st.positions, st.to, tokenId as bigint);
      else toOwner(r);
      return;
    }
    case 'unwrapWETH9':
    case 'sweepToken':
      sendOn(st.positions, fn.name === 'sweepToken' ? heldKey(args[0] as string) : 'wrapped');
      toOwner(args[args.length - 1] as string);
      return;
    case 'refundETH':
      // The coin sent along that a mint or an increase did not use, back to the caller.
      st.held.delete('eth');
      return;
    case 'increaseLiquidity':
      // Adds to any position, the owner's or anyone's (audit A3-M1): whose it is, is asked of the chain.
      st.positions.push({ tokenId: (args[0] as Struct).tokenId as bigint, via: getAddress(st.to), router: false });
      return;
    default:
      return;
  }
}

const POSITIONS_V4_ABI = parseAbi([
  'function modifyLiquidities(bytes unlockData, uint256 deadline)',
  'function multicall(bytes[] data)',
  'function initializePool((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key, uint160 sqrtPriceX96)',
  // The owner's Permit2 signature handed in, as the Universal Router's commands 0x03 and 0x0a do: nothing moves by it,
  // and the signature had a sheet of its own (audit A4-I194). Not permitForAll nor subscribe.
  'function permit(address owner, ((address token, uint160 amount, uint48 expiration, uint48 nonce) details, address spender, uint256 sigDeadline) permitSingle, bytes signature)',
  'function permitBatch(address owner, ((address token, uint160 amount, uint48 expiration, uint48 nonce)[] details, address spender, uint256 sigDeadline) permitBatch, bytes signature)',
]);

function readPositionsV4(data: Hex, st: State, depth: number): void {
  if (NFT_CALLS.has(data.slice(0, 10).toLowerCase())) return;
  const { fn, args } = call(POSITIONS_V4_ABI, data);
  // Called by the owner: 1 is the owner, 2 the manager.
  const dest = (r: string): Dest => {
    const a = r.toLowerCase();
    if (a === MSG_SENDER || a === st.self) return 'owner';
    if (a === ADDRESS_THIS || a === st.to) return 'held';
    return 'other';
  };
  if (fn.name === 'modifyLiquidities') return readV4Actions(args[0] as Hex, 'positions', st, dest, asWritten);
  if (fn.name === 'multicall') {
    const calls = args[0] as readonly Hex[];
    if (depth >= MAX_DEPTH || calls.length > MAX_ITEMS || sharesData(calls, data)) unread();
    return calls.forEach((c) => readPositionsV4(c, st, depth + 1));
  }
}

const V2_ROUTER_ABI = parseAbi([
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapTokensForExactTokens(uint256 amountOut, uint256 amountInMax, address[] path, address to, uint256 deadline)',
  'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapTokensForExactETH(uint256 amountOut, uint256 amountInMax, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapETHForExactTokens(uint256 amountOut, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
  'function addLiquidity(address tokenA, address tokenB, uint256 amountADesired, uint256 amountBDesired, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline)',
  'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)',
  'function removeLiquidity(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline)',
  'function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)',
  'function removeLiquidityWithPermit(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s)',
  'function removeLiquidityETHWithPermit(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s)',
  'function removeLiquidityETHSupportingFeeOnTransferTokens(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)',
  'function removeLiquidityETHWithPermitSupportingFeeOnTransferTokens(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline, bool approveMax, uint8 v, bytes32 r, bytes32 s)',
]);

/** V2's router sends straight to `to`: it keeps nothing. */
function readV2Router(data: Hex, st: State): void {
  const { fn, args } = call(V2_ROUTER_ABI, data);
  const to = args[fn.inputs.findIndex((x) => x.name === 'to')] as string;
  if (to.toLowerCase() !== st.self) payout(st, to);
}

/** The most receivers other than the owner that a sheet names, each whole (the owner's choice for audit A4-C280). */
const MAX_PAYEES = 4;

/**
 * What a call to Uniswap pays: 'ok' (the owner), others too (`payees` when more than one: audit A4-C280; `fee`: they get
 * no more than this share of what it moves, all their fees together, of FEE_ALL, and it is red for that alone; `bigFee`:
 * those among them who get a fee and nothing else, all together more than that), or
 * 'unread'; `siteFee`: what others take as fees, on a blue sheet too, left out where that cannot be told; null when `to`
 * is not Uniswap's. Read to its end whoever receives: something left on the contract, the coin sent
 * along among it, is not those receivers' (audit A4-J05), and the call is then one not read.
 */
export function uniswapPayee(
  to: string,
  data: string,
  self: string,
  value = 0n,
): { kind: 'ok'; siteFee?: SiteFee; positions?: PositionCheck[] } | { kind: 'other'; payee: Address; payees?: Address[]; fee?: bigint; bigFee?: Address[]; siteFee?: SiteFee; positions?: PositionCheck[] } | { kind: 'unread' } | null {
  if (!isUniswap(to)) return null;
  if (!isHex(data) || data.length < 10) return { kind: 'unread' };
  const a = to.toLowerCase();
  const st: State = { self: self.toLowerCase(), to: a, held: new Map(), payees: [], siteFee: noFee(), trade: { gives: new Set(), buys: new Set(), fees: new Set(), back: new Set(), round: false }, positions: [], moves: noMoves() };
  // The coin sent along is held by the contract until it is shown to be used up or sent back, as any token put there
  // (review of f9c318a): a request could send all the owner's coin with commands that use none of it, for anyone to
  // sweep afterwards. V2's router spends all of it, or gives back what it did not use, in the same call.
  if (value > 0n && !V2_ROUTERS.has(a)) st.held.set('eth', value);
  if (value > 0n) gives(st, ZERO);
  try {
    const ur = urAt(a);
    if (ur) {
      const { args } = call(UR_ABI, data);
      readUniversal(ur, args[0] as Hex, args[1] as readonly Hex[], st, 0);
    } else if (SWAP_PROXIES.has(a)) readSwapProxy(data, st);
    else if (a === SWAP_ROUTER_V1 || SWAP_ROUTERS_02.has(a)) readSwapRouter(data, st, 0);
    else if (POSITIONS_V3.has(a)) readPositionsV3(data, st, 0);
    else if (POSITIONS_V4.has(a)) readPositionsV4(data, st, 0);
    else readV2Router(data, st);
    st.positions.push(...samePool(st.moves, a));
  } catch {
    // Unread, and anything else that could not be read (a malformed word, a bad address).
    return { kind: 'unread' };
  }
  // Left on the router or the manager: anyone may take it afterwards.
  if (st.held.size || leftThere(st.positions)) return { kind: 'unread' };
  const { share, to: takers } = st.siteFee;
  // A share of more than the trade says nothing of how much is taken: whoever gets it receives, like any other.
  const told = !share || ofTheTrade(st.trade);
  // That there is none is not known where others receive besides, who may get one in an amount of its own, nor where a
  // pool's own code may take a part.
  const siteFee = told && (share || (!st.payees.length && !st.hooked)) ? st.siteFee : undefined;
  const fee = !st.payees.length && told && share > FEE_SHARE_MAX && share <= FEE_SAID_MAX ? { fee: share } : null;
  // (Not one who is paid something besides, how much of which is not read.)
  const bigFee = told && share > FEE_SAID_MAX ? takers.filter((a) => !st.payees.includes(a)) : [];
  if (!told || share > FEE_SHARE_MAX) takers.forEach((a) => payout(st, a));
  // More positions than one call adds to honestly, or more receivers than a sheet names: not asked about one by one, not read.
  if (st.positions.length > MAX_POSITIONS || st.payees.length > MAX_PAYEES || takers.length > MAX_PAYEES) return { kind: 'unread' };
  const more = { ...(siteFee ? { siteFee } : null), ...(st.positions.length ? { positions: st.positions } : null) };
  if (!st.payees.length) return { kind: 'ok', ...more };
  return { kind: 'other', payee: st.payees[0], ...(st.payees.length > 1 ? { payees: st.payees } : null), ...fee, ...(bigFee.length ? { bigFee } : null), ...more };
}

// ---- ERC-4626 vaults ----

/**
 * A vault's withdrawals: the standard's own, and the forms Yearn's V3 vaults add (a most to lose, and the strategies to
 * take from; audit A4-L46), and those of Aave's wrapped aTokens (which of its tokens to pay in; A4-M1, follow-up). Each
 * names who receives in its second word.
 */
const VAULT_ABI = parseAbi([
  'function redeem(uint256 shares, address receiver, address owner)',
  'function redeem(uint256 shares, address receiver, address owner, uint256 maxLoss)',
  'function redeem(uint256 shares, address receiver, address owner, uint256 maxLoss, address[] strategies)',
  'function redeem(uint256 shares, address receiver, address owner, bool withdrawFromAave)',
  'function redeemATokens(uint256 shares, address receiver, address owner)',
  'function withdraw(uint256 assets, address receiver, address owner)',
  'function withdraw(uint256 assets, address receiver, address owner, uint256 maxLoss)',
  'function withdraw(uint256 assets, address receiver, address owner, uint256 maxLoss, address[] strategies)',
  // Silo's, which say what kind of deposit is meant (audit A4-J122).
  'function redeem(uint256 shares, address receiver, address owner, uint8 kind)',
  'function withdraw(uint256 assets, address receiver, address owner, uint8 kind)',
  // The gauges of Yearn's veYFI, with what is earned (audit A4-J157).
  'function withdraw(uint256 assets, address receiver, address owner, bool claim)',
  // Vaults that pay out later (ERC-7540: Lagoon, Upshift and others; audit A4-J117): the shares are gone at once, and
  // what they are worth is the receiver's when its turn comes. The others are Lagoon's and Upshift's (audit A4-J142) own
  // ways without the wait.
  'function requestRedeem(uint256 shares, address receiver, address owner)',
  'function syncRedeem(uint256 shares, address receiver, uint256 least)',
  'function instantRedeem(uint256 shares, address receiver, address owner)',
  // Fluid's vault of the coin, which it pays out as such (audit A4-J85).
  'function redeemNative(uint256 shares, address receiver, address owner)',
  'function redeemNative(uint256 shares, address receiver, address owner, uint256 least)',
  'function withdrawNative(uint256 assets, address receiver, address owner)',
  'function withdrawNative(uint256 assets, address receiver, address owner, uint256 most)',
]);
const REDEEMS = new Set<string>(VAULT_ABI.filter((f) => /redeem/i.test(f.name)).map((f) => toFunctionSelector(f)));
const WITHDRAWALS = new Set<string>(VAULT_ABI.filter((f) => f.name.startsWith('withdraw')).map((f) => toFunctionSelector(f)));

/**
 * A vault's redeem or withdraw whose receiver is not `self`: who receives, and a redeem's shares; else null. Read word
 * by word, as the contract reads it: viem's reader minds the case of the first four bytes, so one written 0xBA087652 was
 * an ordinary call, and yellow (audit A4-M3).
 */
export function vaultPayee(data: string, self: string): { payee: Address; shares?: bigint } | null {
  if (!isHex(data)) return null;
  const sel = data.slice(0, 10).toLowerCase();
  if (!REDEEMS.has(sel) && !WITHDRAWALS.has(sel)) return null;
  const receiver = addressWord(data, 1);
  if (receiver.toLowerCase() === self.toLowerCase()) return null;
  return { payee: receiver, ...(REDEEMS.has(sel) ? { shares: word(data, 0) } : null) };
}

/**
 * Calls that name who receives only when the contract is of one kind (audit A4-L46): a vault's deposit and mint (the
 * tokens go in, the shares are the receiver's), with the forms of Sky and of Aave's wrapped tokens. Their names and
 * types are so plain that another contract may mean something else by the same address (a token, who referred the
 * owner), and red would then say what is not so: the chain is asked for `is`, a function every contract of that kind
 * answers with an address (payeesToCheck). So are the plain ones of the services and tokens read since (A4-M13, M19):
 * Renzo's queue has a withdraw(uint256,address) too, whose address is the token to be paid in.
 */
const ASKED_ABI: { is: PayeeCheck['is']; abi: readonly AbiFunction[] }[] = [
  {
    is: 'asset',
    abi: parseAbi([
      'function deposit(uint256 assets, address receiver)',
      'function mint(uint256 shares, address receiver)',
      'function deposit(uint256 assets, address receiver, uint16 referral)',
      'function mint(uint256 shares, address receiver, uint16 referral)',
      'function deposit(uint256 assets, address receiver, uint16 referralCode, bool depositToAave)',
      'function depositATokens(uint256 assets, address receiver)',
      // LlamaLend's vaults, whose third argument may be left out (audit A4-J150); Lido Earn's quick queue, by Mellow
      // (A4-J151); Yearn's stYFI (A4-J157).
      'function redeem(uint256 shares, address receiver)',
      'function withdraw(uint256 assets, address receiver)',
      'function depositWithPermit(uint256 assets, address receiver, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
      'function depositWithPermit(uint256 assets, address receiver, uint256 deadline, (uint8 v, bytes32 r, bytes32 s) signature)',
      // Fluid's vaults of the coin (audit A4-J109).
      'function depositNative(address receiver) payable',
      'function depositNative(address receiver, uint256 least) payable',
      'function mintNative(uint256 shares, address receiver) payable',
      'function mintNative(uint256 shares, address receiver, uint256 most) payable',
      // What Ethena's sUSDe has kept until its days of waiting are over.
      'function unstake(address receiver)',
      // What a vault that pays out later (ERC-7540) has ready for its caller, taken as shares; Mellow's deposit reads alike.
      'function deposit(uint256 assets, address receiver, address controller)',
      'function mint(uint256 shares, address receiver, address controller)',
      // Lending at Euler, Silo and Fraxlend (audit A4-J122): the loan, or what secures it, goes to the receiver.
      'function borrow(uint256 assets, address receiver)',
      'function borrow(uint256 assets, address receiver, address borrower)',
      'function repay(uint256 assets, address receiver)',
      'function removeCollateral(uint256 amount, address receiver)',
      'function addCollateral(uint256 amount, address receiver)',
      'function repayAsset(uint256 shares, address receiver)',
      // The rewards of Aave's wrapped tokens (audit A4-J124).
      'function claimRewards(address receiver, address[] rewards)',
    ]),
  },
  // Symbiotic's vaults (audit A4-J120).
  {
    is: 'delegator',
    abi: parseAbi([
      'function withdraw(address receiver, uint256 amount)',
      'function claim(address receiver, uint256 epoch)',
      'function claimBatch(address receiver, uint256[] epochs)',
      'function deposit(address receiver, uint256 amount)',
    ]),
  },
  // Its collaterals, tokens that stand for the one put in and pay it out at once (audit A4-J140).
  { is: 'limitIncreaser', abi: parseAbi(['function withdraw(address receiver, uint256 amount)', 'function deposit(address receiver, uint256 amount)']) },
  // The vaults that Veda runs: shares paid out at once (audit A4-J141).
  { is: 'accountant', abi: parseAbi(['function withdraw(address asset, uint256 shares, uint256 least, address receiver)']) },
  // Curve's newest gauges: what is staked there is taken out (audit A4-J147).
  { is: 'lp_token', abi: parseAbi(['function withdraw(uint256 amount, bool claim, address receiver)']) },
  // Resolv's: what has waited long enough (audit A4-J159).
  { is: 'stakeToken', abi: parseAbi(['function withdraw(bool rewards, address receiver)']) },
  // StakeWise's, where the coin itself is staked.
  { is: 'mevEscrow', abi: parseAbi(['function deposit(address receiver, address referrer) payable']) },
  // Maker's: DAI kept for its savings rate, and the doors by which any of it leaves the books (audit A4-J122).
  { is: 'pot', abi: parseAbi(['function exit(address receiver, uint256 amount)', 'function exitAll(address receiver)', 'function join(address receiver, uint256 amount)']) },
  { is: 'vat', abi: parseAbi(['function exit(address receiver, uint256 amount)']) },
  // Yearn's V2 vaults, each of one token.
  { is: 'token', abi: parseAbi(['function withdraw(uint256 shares, address receiver)', 'function withdraw(uint256 shares, address receiver, uint256 maxLoss)']) },
  // Anyswap's tokens that stand for another one: burnt, and that one paid out.
  { is: 'underlying', abi: parseAbi(['function withdraw(uint256 amount, address receiver)']) },
  // agEUR and its kind on the other networks: burnt for a bridge's form of it.
  { is: 'treasury', abi: parseAbi(['function swapOut(address token, uint256 amount, address receiver)']) },
  // PancakeSwap's V3 farm: the position itself, and what it has earned.
  { is: 'nonfungiblePositionManager', abi: parseAbi(['function withdraw(uint256 position, address receiver)', 'function harvest(uint256 position, address receiver)']) },
  // Sushi's farms.
  {
    is: 'SUSHI',
    abi: parseAbi([
      'function withdraw(uint256 pool, uint256 amount, address receiver)',
      'function harvest(uint256 pool, address receiver)',
      'function emergencyWithdraw(uint256 pool, address receiver)',
    ]),
  },
  // What staked AAVE and the like have earned (audit A4-J89).
  { is: 'STAKED_TOKEN', abi: parseAbi(['function claimRewards(address receiver, uint256 amount)']) },
];
/** Those that take the coin: it is the receiver's then. */
const ASKED_COIN = new Set<string>(ASKED_ABI.flatMap(({ abi }) => abi.filter((f) => f.stateMutability === 'payable').map((f) => toFunctionSelector(f))));
/** By the function's first four bytes: what to ask for (any one of them, where several kinds have it), and the place of the receiver among its arguments. */
const ASKED = new Map<string, { is: PayeeCheck['is']; at: number }[]>();
for (const { is, abi } of ASKED_ABI) {
  for (const f of abi) {
    const sel = toFunctionSelector(f);
    ASKED.set(sel, [...(ASKED.get(sel) ?? []), { is, at: f.inputs.findIndex((x) => x.name === 'receiver') }]);
  }
}

/**
 * Someone a call pays if its contract answers `is` (asset(): it is an ERC-4626 vault; the others: ASKED_ABI), to be
 * asked of the chain; `more`: the others it pays then, in a multicall (audit A4-C280); `coin`: with the coin sent along.
 * `open`, in what comes back: of another it may pay, no RPC said anything (audit A4-J233). `unread`: how many of a
 * multicall's calls are not read, if these are paid (unreadIn).
 */
export type PayeeCheck = { payee: Address; is: 'asset' | 'positionManager' | 'token' | 'underlying' | 'treasury' | 'nonfungiblePositionManager' | 'SUSHI' | 'STAKED_TOKEN' | 'delegator' | 'limitIncreaser' | 'accountant' | 'lp_token' | 'stakeToken' | 'mevEscrow' | 'pot' | 'vat'; more?: Address[]; coin?: true; open?: true; unread?: number };

// ---- Aave ----

/**
 * Aave's calls that name who receives (`to`), or in whose name tokens are put in or a debt is paid back (`onBehalfOf`):
 * its Pool (V3 and V2), the gateway for the coin (audit A4-M1), and taking out of its staking (follow-up). Told by the function and not by the address, since
 * one network has several Pools and others have copied them. Aave's own interface always names the caller. Not here:
 * borrow (its tokens go to the caller), and approveDelegation (a right to borrow, not tokens: rights.ts).
 */
const LENDING_ABI = parseAbi([
  'function withdraw(address asset, uint256 amount, address to)',
  'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
  'function deposit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
  'function supplyWithPermit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
  'function repay(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf)',
  'function repayWithPermit(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
  'function depositETH(address pool, address onBehalfOf, uint16 referralCode) payable',
  'function withdrawETH(address pool, uint256 amount, address to)',
  'function withdrawETHWithPermit(address pool, uint256 amount, address to, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
  'function repayETH(address pool, uint256 amount, address onBehalfOf) payable',
  // The gateway of V2 and of the first V3.
  'function repayETH(address pool, uint256 amount, uint256 rateMode, address onBehalfOf) payable',
  // Staked AAVE, GHO and pool tokens (StakedTokenV3): what was staked, alone or with its rewards.
  'function redeem(address to, uint256 amount)',
  'function claimRewardsAndRedeem(address to, uint256 claimAmount, uint256 redeemAmount)',
]);
/** By the function's first four bytes: the place of that address among its arguments (each of them one word). */
const LENDING = new Map<string, number>(LENDING_ABI.map((f) => [toFunctionSelector(f), f.inputs.findIndex((x) => x.name === 'to' || x.name === 'onBehalfOf')]));
/** Those that say which token, and how much of it, in their first two words (audit A4-C332). */
const NAME_AMOUNT = new Set<string>(LENDING_ABI.filter((f) => f.inputs[0].name === 'asset').map((f) => toFunctionSelector(f)));
/** Those that take the network's coin. */
const TAKE_COIN = new Set<string>(LENDING_ABI.filter((f) => f.stateMutability === 'payable').map((f) => toFunctionSelector(f)));
const FLASH_LOAN_ABI = parseAbi(['function flashLoan(address receiverAddress, address[] assets, uint256[] amounts, uint256[] interestRateModes, address onBehalfOf, bytes params, uint16 referralCode)']);
const FLASH_LOAN = toFunctionSelector(FLASH_LOAN_ABI[0]);

/**
 * The same at other services that keep what was put in (audit A4-M13): one call, and no allowance before it, sends all of
 * a deposit away. By the word of who receives, or in whose name tokens are put in or a debt is paid back (Morpho's
 * market is five words before it), with the words of the token and of how much where the call names them. `zeroIsCaller`:
 * no address there means the caller. `or`: a second word that may name someone. `coin`: what they get is the coin sent
 * along (`takes` is then an empty list); `withCoin`: only when there is some; `orToken`: or a token, when there is none.
 * `struct`: the words are those of the struct whose place the first word says; `here`: a swap, whose marks are not
 * someone else: 0 for the contract itself, or 1 for the caller and 2 for the contract (what is left there: `leftOn`);
 * `pays`: it may be paid in the coin. Not here, and yellow as any call not read: services few use, and those whose
 * functions have names so plain that another contract means something else by them
 * (docs/security/fixes-2026-12-23/NOTES-calls.md).
 */
const MARKET = '(address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) market';
/** The market and the order of Morpho's fixed-rate lending (Midnight). Lists stand in both, so each is one word of a call: the place where it begins. */
const TERM = '(uint256 network, address midnight, address loanToken, (address token, uint256 lltv, uint256 cursor, address oracle)[] collateral, uint256 maturity, uint256 threshold, address enterGate, address liquidatorGate) market';
const TERM_ORDER = `(${TERM}, bool buy, address maker, uint256 start, uint256 expiry, uint256 tick, bytes32 group, address callback, bytes data, address receiver, address ratifier, bool reduceOnly, uint128 maxUnits, uint128 maxAssets, uint256 maxFee) order`;
/** EigenLayer's proof of what somebody has earned. */
const EARNED = '(uint32 root, uint32 earner, bytes proof, (address earner, bytes32 root) leaf, uint32[] tokens, bytes[] proofs, (address token, uint256 amount)[] leaves)';
/** What StakeWise is told with a deposit. */
const HARVEST = '(bytes32 root, int160 reward, uint160 unlocked, bytes32[] proof) harvest';
const LIDO_PERMIT = '(uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) permit';
type Place = { to: number; or?: number; token?: number; amount?: number; zeroIsCaller?: true; coin?: true; withCoin?: true; orToken?: true; struct?: true; here?: '0' | '1, 2'; pays?: true };
const DEPOSITS = new Map<string, Place>(
  (
    [
      // Compound III (Comet).
      ['withdrawTo(address to, address asset, uint256 amount)', { to: 0, token: 1, amount: 2 }],
      ['withdrawFrom(address src, address to, address asset, uint256 amount)', { to: 1, token: 2, amount: 3 }],
      ['transferAsset(address dst, address asset, uint256 amount)', { to: 0, token: 1, amount: 2 }],
      ['transferAssetFrom(address src, address dst, address asset, uint256 amount)', { to: 1, token: 2, amount: 3 }],
      ['supplyTo(address dst, address asset, uint256 amount)', { to: 0, token: 1, amount: 2 }],
      ['supplyFrom(address from, address dst, address asset, uint256 amount)', { to: 1, token: 2, amount: 3 }],
      // Morpho.
      [`supply(${MARKET}, uint256 assets, uint256 shares, address onBehalf, bytes data)`, { to: 7, token: 0, amount: 5 }],
      [`withdraw(${MARKET}, uint256 assets, uint256 shares, address onBehalf, address receiver)`, { to: 8, token: 0, amount: 5 }],
      [`borrow(${MARKET}, uint256 assets, uint256 shares, address onBehalf, address receiver)`, { to: 8, token: 0, amount: 5 }],
      [`repay(${MARKET}, uint256 assets, uint256 shares, address onBehalf, bytes data)`, { to: 7, token: 0, amount: 5 }],
      [`supplyCollateral(${MARKET}, uint256 assets, address onBehalf, bytes data)`, { to: 6, token: 1, amount: 5 }],
      [`withdrawCollateral(${MARKET}, uint256 assets, address onBehalf, address receiver)`, { to: 7, token: 1, amount: 5 }],
      // Lido's queue: who may take the ETH out later, and who a finished withdrawal is paid to.
      ['requestWithdrawals(uint256[] amounts, address owner)', { to: 1, zeroIsCaller: true }],
      ['requestWithdrawalsWstETH(uint256[] amounts, address owner)', { to: 1, zeroIsCaller: true }],
      [`requestWithdrawalsWithPermit(uint256[] amounts, address owner, ${LIDO_PERMIT})`, { to: 1, zeroIsCaller: true }],
      [`requestWithdrawalsWstETHWithPermit(uint256[] amounts, address owner, ${LIDO_PERMIT})`, { to: 1, zeroIsCaller: true }],
      ['claimWithdrawalsTo(uint256[] requestIds, uint256[] hints, address recipient)', { to: 2 }],
      // The bridge of Base and of the other networks made as it is, on either side: who gets it on the other one. It
      // takes a token by the owner's allowance, as the services above do.
      ['bridgeETHTo(address to, uint32 gas, bytes data)', { to: 0, coin: true }],
      ['depositETHTo(address to, uint32 gas, bytes data)', { to: 0, coin: true }],
      ['bridgeERC20To(address token, address there, address to, uint256 amount, uint32 gas, bytes data)', { to: 2, token: 0, amount: 3 }],
      ['depositERC20To(address token, address there, address to, uint256 amount, uint32 gas, bytes data)', { to: 2, token: 0, amount: 3 }],
      ['withdrawTo(address token, address to, uint256 amount, uint32 gas, bytes data)', { to: 1, token: 0, amount: 2 }],
      // The door behind it, on a network made with the OP Stack: the coin goes to whom it names (audit A4-J61).
      ['initiateWithdrawal(address to, uint256 gas, bytes data)', { to: 0, coin: true }],
      // And the one that carries messages between the two sides: with coin, whom it names gets it there (audit A4-J72).
      ['sendMessage(address to, bytes data, uint32 gas)', { to: 0, coin: true, withCoin: true }],
      // All the coin sent along, for one address there, by the inbox of Arbitrum One (its tickets: ticketPayees).
      ['sendL1FundedUnsignedTransaction(uint256 gas, uint256 price, uint256 nonce, address to, bytes data)', { to: 3, coin: true, withCoin: true }],
      ['sendL1FundedContractTransaction(uint256 gas, uint256 price, address to, bytes data)', { to: 2, coin: true, withCoin: true }],
      // The rest of A4-M13: the other large services, from their verified interfaces. Curve's pools (a pool is its own
      // token, so nothing is allowed before; two to four coins, or a list), Balancer's vault, Fluid.
      ...['uint256[2] least', 'uint256[3] least', 'uint256[4] least'].flatMap((least, i): [string, Place][] => [
        [`remove_liquidity(uint256 amount, ${least}, address to)`, { to: 3 + i }],
        [`remove_liquidity(uint256 amount, ${least}, address to, bool fees)`, { to: 3 + i }],
        [`remove_liquidity(uint256 amount, ${least}, bool coin, address to)`, { to: 4 + i }],
        [`remove_liquidity(uint256 amount, ${least}, bool coin, address to, bool fees)`, { to: 4 + i }],
        [`remove_liquidity_imbalance(${least}, uint256 most, address to)`, { to: 3 + i }],
      ]),
      ['remove_liquidity(uint256 amount, uint256[] least, address to)', { to: 2 }],
      ['remove_liquidity(uint256 amount, uint256[] least, address to, bool fees)', { to: 2 }],
      ['remove_liquidity_imbalance(uint256[] amounts, uint256 most, address to)', { to: 2 }],
      ['remove_liquidity_one_coin(uint256 amount, int128 which, uint256 least, address to)', { to: 3 }],
      ['remove_liquidity_one_coin(uint256 amount, uint256 which, uint256 least, address to)', { to: 3 }],
      ['remove_liquidity_one_coin(uint256 amount, uint256 which, uint256 least, bool coin, address to)', { to: 4 }],
      ['exitPool(bytes32 pool, address from, address to, (address[] assets, uint256[] least, bytes data, bool internal) request)', { to: 2 }],
      ['operate(uint256 position, int256 supplied, int256 borrowed, address to)', { to: 3, zeroIsCaller: true }],
      // (Its vaults with a pair of tokens on one side, or on both; audit A4-J85.)
      ...['operate', 'operatePerfect'].flatMap((f): [string, Place][] => [
        [`${f}(uint256 position, int256 a, int256 b, int256 c, int256 d, address to)`, { to: 5, zeroIsCaller: true }],
        [`${f}(uint256 position, int256 a, int256 b, int256 c, int256 d, int256 e, int256 g, address to)`, { to: 7, zeroIsCaller: true }],
      ]),
      // Sushi's farms (their plainer forms, Yearn's V2 vaults and PancakeSwap's farm: ASKED_ABI); Pendle's wrapped
      // tokens; Convex's locked CVX; GMX, whose named one takes over all that is staked.
      ['withdrawAndHarvest(uint256 pool, uint256 amount, address to)', { to: 2 }],
      ['redeem(address to, uint256 shares, address token, uint256 least, bool internal)', { to: 0 }],
      ['withdrawExpiredLocksTo(address to)', { to: 0 }],
      ['signalTransfer(address to)', { to: 0 }],
      // The rewards of Aave (its V2 and what is staked there too, audit A4-J89) and of Compound III.
      ['claimRewards(address[] assets, uint256 amount, address to, address reward)', { to: 2 }],
      ['claimRewards(address[] assets, uint256 amount, address to)', { to: 2 }],
      ['claimRewardsAndStake(address to, uint256 amount)', { to: 0 }],
      ['claimAllRewards(address[] assets, address to)', { to: 1 }],
      ['claimTo(address market, address from, address to, bool accrue)', { to: 2 }],
      // Services found when the fixes were checked (A4-J114 to A4-J124), each tried on a copy of the chain's state or
      // read in its verified source. StakeWise: the stake taken out, and osETH lent against it.
      ['enterExitQueue(uint256 shares, address to)', { to: 1 }],
      ['mintOsToken(address to, uint256 shares, address referrer)', { to: 0 }],
      ['depositAndMintOsToken(address to, uint256 shares, address referrer)', { to: 0 }],
      [`updateStateAndDeposit(address to, address referrer, ${HARVEST})`, { to: 0, coin: true }],
      [`updateStateAndDepositAndMintOsToken(address to, uint256 shares, address referrer, ${HARVEST})`, { to: 0 }],
      ['redeemOsToken(uint256 shares, address owner, address to)', { to: 2 }],
      ['liquidateOsToken(uint256 shares, address owner, address to)', { to: 2 }],
      // Sky's staking (LockstakeEngine): SKY taken out, USDS lent against it, and the rewards.
      ['free(address owner, uint256 index, address to, uint256 amount)', { to: 2 }],
      ['draw(address owner, uint256 index, address to, uint256 amount)', { to: 2 }],
      ['getReward(address owner, uint256 index, address farm, address to)', { to: 3 }],
      // Morpho's fixed-rate lending. Of an order taken: who gets the loan, and in whose name it is.
      [`withdraw(${TERM}, uint256 units, address onBehalf, address to)`, { to: 3 }],
      [`withdrawCollateral(${TERM}, uint256 index, uint256 amount, address onBehalf, address to)`, { to: 4 }],
      [`supplyCollateral(${TERM}, uint256 index, uint256 amount, address onBehalf)`, { to: 3 }],
      [`repay(${TERM}, uint256 units, address onBehalf, address callback, bytes data)`, { to: 2 }],
      [`take(${TERM_ORDER}, bytes proof, uint256 units, address taker, address to, address callback, bytes data)`, { to: 4, or: 3, zeroIsCaller: true }],
      // Vaults that pay out later (ERC-7540): what is put in, for whoever has the shares later (Lagoon's take the coin too).
      ['requestDeposit(uint256 assets, address controller, address owner)', { to: 1, coin: true, orToken: true }],
      ['requestDeposit(uint256 assets, address controller, address owner, address referral)', { to: 1, coin: true, orToken: true }],
      ['syncDeposit(uint256 assets, address to, address referral)', { to: 1, coin: true, orToken: true }],
      // The vaults that Veda runs: shares paid out at once to whom the call names, and made for them; at some of them
      // anyone may call these (audit A4-J141).
      ['bulkWithdraw(address asset, uint256 shares, uint256 least, address to)', { to: 3 }],
      ['bulkDeposit(address asset, uint256 amount, uint256 least, address to)', { to: 3 }],
      // Read when the list was gone through once more (audit A4-J147), paid out or lent with no allowance before it:
      // Euler's rEUL, YieldBasis and Resupply. And put in, or paid back, for someone else: at Aave's V4 with the
      // contracts that act for its users, and at the markets of Curve's crvUSD and LlamaLend.
      ['withdrawToByLockTimestamp(address to, uint256 time, bool loss)', { to: 0 }],
      ['withdrawToByLockTimestamps(address to, uint256[] times, bool loss)', { to: 0 }],
      ['withdraw(uint256 pool, uint256 shares, uint256 least, bool unstake, address to)', { to: 4 }],
      ['withdraw(uint256 pool, uint256 shares, uint256 least, bool unstake, address to, bool stable)', { to: 4 }],
      ['emergency_withdraw(uint256 shares, address to)', { to: 1 }],
      ['emergency_withdraw(uint256 shares, address to, address owner)', { to: 1 }],
      ['borrow(uint256 amount, uint256 collateral, address to)', { to: 2 }],
      ['removeCollateralVault(uint256 amount, address to)', { to: 1 }],
      ['supply(uint256 reserve, uint256 amount, address onBehalf)', { to: 2 }],
      ['repay(uint256 reserve, uint256 amount, address onBehalf)', { to: 2 }],
      ['supplyOnBehalfOf(address spoke, uint256 reserve, uint256 amount, address onBehalf)', { to: 3 }],
      ['repayOnBehalfOf(address spoke, uint256 reserve, uint256 amount, address onBehalf)', { to: 3 }],
      ['add_collateral(uint256 amount, address onBehalf)', { to: 1, pays: true }],
      ...['', ', bool coin', ', address callback', ', address callback, bytes data', ', address callback, bytes data, bool shrink'].map((more): [string, Place] => [`repay(uint256 debt, address onBehalf, int256 band${more})`, { to: 1 }]),
      ...['', ', address callback', ', address callback, bytes data'].flatMap((more): [string, Place][] => [
        [`create_loan(uint256 collateral, uint256 debt, uint256 bands, address onBehalf${more})`, { to: 3 }],
        [`borrow_more(uint256 collateral, uint256 debt, address onBehalf${more})`, { to: 2 }],
      ]),
      // The same day, with an allowance or the coin before it (audit A4-J150): swaps and deposits at Curve that name who
      // receives, by a pool or by its router; EulerSwap's; what a gauge or a wrapper has earned; a stake, or a wrapped
      // token, for someone else. (Who is paid it from now on, set_rewards_receiver and the like: a right that lasts,
      // rights.ts, the owner's decision D7 of 2026-12-24.)
      ...['int128', 'uint256'].flatMap((n) => ['exchange', 'exchange_underlying', 'exchange_received'].map((f): [string, Place] => [`${f}(${n} i, ${n} j, uint256 amount, uint256 least, address to)`, { to: 4, pays: true }])),
      ['exchange(uint256 i, uint256 j, uint256 amount, uint256 least, bool coin, address to)', { to: 5, pays: true }],
      ['exchange(address[11] route, uint256[5][5] how, uint256 amount, uint256 least, address[5] pools, address to)', { to: 43, pays: true }],
      ['exchange(address[11] route, uint256[4][5] how, uint256 amount, uint256 least, address[5] pools, address to)', { to: 38, pays: true }],
      ['exchange_multiple(address[9] route, uint256[3][4] how, uint256 amount, uint256 least, address[4] pools, address to)', { to: 27, pays: true }],
      ...[2, 3, 4].flatMap((n): [string, Place][] => [
        [`add_liquidity(uint256[${n}] amounts, uint256 least, address to)`, { to: n + 1, pays: true }],
        [`add_liquidity(uint256[${n}] amounts, uint256 least, bool coin, address to)`, { to: n + 2, pays: true }],
      ]),
      ['add_liquidity(uint256[] amounts, uint256 least, address to)', { to: 2, pays: true }],
      ['swapExactIn(address pool, address from, address into, uint256 amount, address to, uint256 least, uint256 deadline)', { to: 4 }],
      ['swapExactOut(address pool, address from, address into, uint256 amount, address to, uint256 most, uint256 deadline)', { to: 4 }],
      ['claim_rewards(address holder, address to)', { to: 1, zeroIsCaller: true }],
      ['claim_rewards(address holder, address to, address[] tokens)', { to: 1, zeroIsCaller: true }],
      ['claim(address to, address[] tokens, uint256[] amounts, bytes32[][] proofs)', { to: 0 }],
      ['stakeFor(address onBehalf, uint256 amount)', { to: 0 }],
      ['depositFor(address onBehalf, uint256 amount)', { to: 0 }],
      // Balancer V2's vault: a swap names who receives among whose the tokens are; liquidity put in (audit A4-J149).
      ['swap((bytes32 pool, uint8 kind, address from, address into, uint256 amount, bytes data) one, (address sender, bool inside, address to, bool keep) funds, uint256 limit, uint256 deadline)', { to: 3, pays: true }],
      ['batchSwap(uint8 kind, (bytes32 pool, uint256 from, uint256 into, uint256 amount, bytes data)[] each, address[] tokens, (address sender, bool inside, address to, bool keep) funds, int256[] limits, uint256 deadline)', { to: 5, pays: true }],
      ['joinPool(bytes32 pool, address sender, address to, (address[] tokens, uint256[] most, bytes data, bool inside) request)', { to: 2, pays: true }],
      // What the last reader found, told by the function: Lido Earn's queue, by Mellow (audit A4-J151); a set of tokens of
      // Index Coop's, taken apart (A4-J152); Centrifuge's, of a request taken back (A4-J156); Extra Finance (A4-J158);
      // gTrade's, Uniswap's, QuickSwap's and Frax's farms (A4-J159).
      ['claim(address to, uint32[] times)', { to: 0 }],
      ['redeem(address set, uint256 amount, address to)', { to: 2, token: 0, amount: 1 }],
      ['claimCancelRedeemRequest(uint256 id, address to, address holder)', { to: 1 }],
      ['claimCancelDepositRequest(uint256 id, address to, address holder)', { to: 1 }],
      ['unStakeAndWithdraw(uint256 reserve, uint256 amount, address to, bool coin)', { to: 2 }],
      ['closeVaultPositionPartially((uint256 vault, uint256 position, uint16 percent, address to, bool coin, uint8 kind, uint256 least0, uint256 least1, uint256 deadline, uint256 by, bytes path) p)', { to: 3, struct: true }],
      ['unlockDeposit(uint256 deposit, address to)', { to: 1 }],
      ['withdrawToken(uint256 position, address to, bytes data)', { to: 1 }],
      ['transferDeposit(uint256 position, address to)', { to: 1 }],
      ['withdrawLocked(bytes32 stake, address to)', { to: 1 }],
      // The same day, from the tables of functions (audit A4-J162): Maker's vaults held without a proxy, GMX's first
      // version, ether.fi's quick way out, StakeWise's escrow, Sky's first engine, and Liquity's loans opened in
      // someone else's name, or with someone else to receive what a helper takes out.
      ['give(uint256 vault, address to)', { to: 1 }],
      ['quit(uint256 vault, address to)', { to: 1 }],
      ['move(uint256 vault, address to, uint256 amount)', { to: 1 }],
      ['flux(uint256 vault, address to, uint256 amount)', { to: 1 }],
      ['flux(bytes32 kind, uint256 vault, address to, uint256 amount)', { to: 2 }],
      ['flux(bytes32 kind, address from, address to, uint256 amount)', { to: 2 }],
      ['unstakeAndRedeemGlp(address token, uint256 amount, uint256 least, address to)', { to: 3 }],
      ['unstakeAndRedeemGlpETH(uint256 amount, uint256 least, address to)', { to: 2 }],
      ['createDecreasePosition(address[] path, address index, uint256 collateral, uint256 size, bool long, address to, uint256 price, uint256 least, uint256 fee, bool coin, address callback)', { to: 5 }],
      ...['redeemEEth', 'redeemWeEth'].flatMap((f): [string, Place][] => [
        [`${f}(uint256 amount, address to)`, { to: 1 }],
        [`${f}(uint256 amount, address to, address token)`, { to: 1 }],
        [`${f}WithPermit(uint256 amount, address to, (uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) permit)`, { to: 1 }],
        [`${f}WithPermit(uint256 amount, address to, (uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s) permit, address token)`, { to: 1 }],
      ]),
      ['redeemOsToken(address vault, uint256 ticket, uint256 amount, address to)', { to: 3 }],
      ['liquidateOsToken(address vault, uint256 ticket, uint256 amount, address to)', { to: 3 }],
      ['createShift((address to, address callback, address fees, address from, address into, uint256 least, uint256 fee, uint256 gas) p)', { to: 0 }],
      ['freeSky(address owner, uint256 index, address to, uint256 amount)', { to: 2 }],
      ['openTrove(address owner, uint256 index, uint256 coll, uint256 debt, uint256 upper, uint256 lower, uint256 rate, uint256 most, address adds, address takes, address to)', { to: 0, or: 10, zeroIsCaller: true }],
      ['openTroveAndJoinInterestBatchManager((address owner, uint256 index, uint256 coll, uint256 debt, uint256 upper, uint256 lower, address batch, uint256 most, address adds, address takes, address to) p)', { to: 0, or: 10, zeroIsCaller: true }],
      ['openTroveWithRawETH((address owner, uint256 index, uint256 coll, uint256 debt, uint256 upper, uint256 lower, uint256 rate, address batch, uint256 most, address adds, address takes, address to) p)', { to: 0, or: 11, zeroIsCaller: true, coin: true }],
      ['openLeveragedTroveWithRawETH((address owner, uint256 index, uint256 coll, uint256 loan, uint256 debt, uint256 upper, uint256 lower, uint256 rate, address batch, uint256 most, address adds, address takes, address to) p)', { to: 0, or: 12, zeroIsCaller: true, coin: true }],
      // Curve's newer pools of two coins.
      ['remove_liquidity_fixed_out(uint256 amount, uint256 which, uint256 out, uint256 least, address to)', { to: 4 }],
      // GMX: what a position has earned, and what is kept of it.
      ['claimFundingFees(address[] markets, address[] tokens, address to)', { to: 2 }],
      ['claimCollateral(address[] markets, address[] tokens, uint256[] times, address to)', { to: 3 }],
      ['claimAffiliateRewards(address[] markets, address[] tokens, address to)', { to: 2 }],
      // Olympus's Cooler, Fraxlend, Silo, and Euler's: a debt taken over from someone else, or theirs paid with the
      // caller's own shares.
      ['withdrawCollateral(uint128 amount, address onBehalf, address to, (address delegate, int256 amount)[] requests)', { to: 2 }],
      ['addCollateral(uint128 amount, address onBehalf, (address delegate, int256 amount)[] requests)', { to: 1 }],
      ['borrow(uint128 amount, address onBehalf, address to)', { to: 2 }],
      ['repay(uint128 amount, address onBehalf)', { to: 1 }],
      ['borrowAsset(uint256 amount, uint256 collateral, address to)', { to: 2 }],
      ['borrowShares(uint256 shares, address to, address borrower)', { to: 1 }],
      ['borrowSameAsset(uint256 assets, address to, address borrower)', { to: 1 }],
      ['pullDebt(uint256 amount, address from)', { to: 1 }],
      ['repayWithShares(uint256 amount, address onBehalf)', { to: 1 }],
      // Frax's tickets for ETH: who may take it out, and who it is paid to.
      ['burnRedemptionTicketNft(uint256 ticket, address to)', { to: 1 }],
      ['earlyBurnRedemptionTicketNft(address to, uint256 ticket)', { to: 0 }],
      ['fullRedeemNft(uint256 ticket, address to)', { to: 1 }],
      ['partialRedeemNft(uint256 ticket, address to, uint120 amount)', { to: 1 }],
      ['enterRedemptionQueue(address to, uint120 amount)', { to: 0 }],
      ['enterRedemptionQueueViaSfrxEth(address to, uint120 amount)', { to: 0 }],
      ['enterRedemptionQueueWithPermit(uint120 amount, address to, uint256 deadline, uint8 v, bytes32 r, bytes32 s)', { to: 1 }],
      ['enterRedemptionQueueWithSfrxEthPermit(uint120 amount, address to, uint256 deadline, uint8 v, bytes32 r, bytes32 s)', { to: 1 }],
      // AERO and VELO locked for someone else.
      ['createLockFor(uint256 amount, uint256 duration, address to)', { to: 2 }],
      // Rewards alone: Aave's Umbrella, EigenLayer, and Liquity's votes.
      ['claimAllRewards(address asset, address to)', { to: 1 }],
      ['claimSelectedRewards(address asset, address[] rewards, address to)', { to: 2 }],
      ['claimSelectedRewards(address[] assets, address[][] rewards, address to)', { to: 2 }],
      [`processClaim(${EARNED} claim, address to)`, { to: 1 }],
      [`processClaims(${EARNED}[] claims, address to)`, { to: 1 }],
      ['withdrawLQTY(uint256 amount, bool rewards, address to)', { to: 2 }],
      ['depositLQTY(uint256 amount, bool rewards, address to)', { to: 2 }],
      ['claimFromStakingV1(address to)', { to: 0 }],
      // What the second reader of the lasting rights found (2026-12-24, rights.ts): what a position locked at UNCX has
      // earned, and tokens that lie in an EigenPod.
      ['collect(uint256 lock, address to, uint128 most0, uint128 most1)', { to: 1 }],
      ['recoverTokens(address[] tokens, uint256[] amounts, address to)', { to: 2 }],
    ] as [string, Place][]
  ).map(([f, at]): [string, Place] => [toFunctionSelector(`function ${f}`), at]),
);
/**
 * Pendle's router: every function by which tokens go in or come out begins with who receives (the 39 of its verified
 * sources, read on 2026-12-23; audit A4-J148). By their first four bytes: the names are long, and the structs longer.
 */
for (const sel of [
  '0x05eb5327', '0x0af8a5cf', '0x12599ac6', '0x1a8631b2', '0x22bfddd0', '0x252f9db3', '0x2756ce06', '0x2a50917c', '0x2e071dc6', '0x3346d3a3', '0x339748cb', '0x339a5572', '0x3dbe1c55',
  '0x40a169f9', '0x47f1de22', '0x4cc30915', '0x4e390267', '0x58bda475', '0x594a88cc', '0x60da0860', '0x6afe6998', '0x6b77ac9e', '0x7036e052', '0x7b8b4b95', '0x80c4d566', '0x8354a5e5',
  '0x844384aa', '0x97ee279e', '0xa89eba4a', '0xb00f09d7', '0xb7d75b8b', '0xc2d6d65d', '0xc81f847a', '0xd0f42385', '0xd13b4fdc', '0xed48907e', '0xf06a07a0', '0xf2f6eae5', '0xfeb9d1d2',
]) DEPOSITS.set(sel, { to: 0, pays: true });
/**
 * Swaps at the exchanges made after Uniswap's, by the function, at any contract that is not Uniswap's own (audit
 * A4-J161): the allowance of an earlier swap is enough for one call to give all of a token to whom it names. V2's kind
 * sends straight to that one; Aerodrome's, whose routes say more, is the same. V3's kind has marks for the caller and for
 * the router (`here`), and makes positions for whom it names; what lies on the router is sent on by a sweep or an unwrap.
 * (Of those two, the forms with a fee give a share of it to somebody else: namedFees.)
 */
const SWAPS: [string, Place][] = [
  ...['(address from, address into, bool stable, address factory)[]', '(address from, address into, bool stable)[]'].flatMap((way): [string, Place][] => [
    ...['', 'SupportingFeeOnTransferTokens'].flatMap((more): [string, Place][] => [
      [`swapExactTokensForTokens${more}(uint256 amount, uint256 least, ${way} way, address to, uint256 deadline)`, { to: 3 }],
      [`swapExactTokensForETH${more}(uint256 amount, uint256 least, ${way} way, address to, uint256 deadline)`, { to: 3 }],
      [`swapExactETHForTokens${more}(uint256 least, ${way} way, address to, uint256 deadline)`, { to: 2 }],
    ]),
    [`UNSAFE_swapExactTokensForTokens(uint256[] amounts, ${way} way, address to, uint256 deadline)`, { to: 2 }],
  ]),
  ['addLiquidity(address a, address b, bool stable, uint256 amountA, uint256 amountB, uint256 leastA, uint256 leastB, address to, uint256 deadline)', { to: 7 }],
  ['addLiquidityETH(address token, bool stable, uint256 amount, uint256 least, uint256 leastCoin, address to, uint256 deadline)', { to: 5 }],
  ['removeLiquidity(address a, address b, bool stable, uint256 amount, uint256 leastA, uint256 leastB, address to, uint256 deadline)', { to: 6 }],
  ...['', 'SupportingFeeOnTransferTokens'].map((more): [string, Place] => [`removeLiquidityETH${more}(address token, bool stable, uint256 amount, uint256 least, uint256 leastCoin, address to, uint256 deadline)`, { to: 5 }]),
  // With a deadline, V3's first form; a pool told by its fee or by its step (Slipstream), or by who made it (Algebra).
  ...['exactInputSingle', 'exactOutputSingle'].flatMap((f) =>
    ['uint24 fee', 'int24 step', 'address maker'].map((pool): [string, Place] => [`${f}((address from, address into, ${pool}, address to, uint256 deadline, uint256 amount, uint256 limit, uint160 price) p)`, { to: 3, here: '0' }]),
  ),
  ...['', 'SupportingFeeOnTransferTokens'].map((more): [string, Place] => [`exactInputSingle${more}((address from, address into, address to, uint256 deadline, uint256 amount, uint256 least, uint160 price) p)`, { to: 2, here: '0' }]),
  ...['exactInput', 'exactOutput'].map((f): [string, Place] => [`${f}((bytes path, address to, uint256 deadline, uint256 amount, uint256 limit) p)`, { to: 1, struct: true, here: '0' }]),
  // Without one, as SwapRouter02 has them, and PancakeSwap's router for all its kinds of pools.
  ...['exactInputSingle', 'exactOutputSingle'].map((f): [string, Place] => [`${f}((address from, address into, uint24 fee, address to, uint256 amount, uint256 limit, uint160 price) p)`, { to: 3, here: '1, 2' }]),
  ...['exactInput', 'exactOutput'].map((f): [string, Place] => [`${f}((bytes path, address to, uint256 amount, uint256 limit) p)`, { to: 1, struct: true, here: '1, 2' }]),
  ...['swapExactTokensForTokens', 'swapTokensForExactTokens'].map((f): [string, Place] => [`${f}(uint256 amount, uint256 limit, address[] path, address to)`, { to: 3, here: '1, 2' }]),
  ...['exactInputStableSwap', 'exactOutputStableSwap'].map((f): [string, Place] => [`${f}(address[] path, uint256[] flags, uint256 amount, uint256 limit, address to)`, { to: 4, here: '1, 2' }]),
  // Positions made, and what lies on the contract sent on.
  ...['uint24 fee', 'int24 step', 'address maker'].map((pool): [string, Place] => [`mint((address a, address b, ${pool}, int24 lower, int24 upper, uint256 amountA, uint256 amountB, uint256 leastA, uint256 leastB, address to, uint256 deadline) p)`, { to: 9 }]),
  ['mint((address a, address b, int24 step, int24 lower, int24 upper, uint256 amountA, uint256 amountB, uint256 leastA, uint256 leastB, address to, uint256 deadline, uint160 price) p)', { to: 9 }],
  ['mint((address a, address b, int24 lower, int24 upper, uint256 amountA, uint256 amountB, uint256 leastA, uint256 leastB, address to, uint256 deadline) p)', { to: 8 }],
  // (Of what lies on a router made as SwapRouter02 is.)
  ['mint((address a, address b, uint24 fee, int24 lower, int24 upper, uint256 leastA, uint256 leastB, address to) p)', { to: 7 }],
  ['unwrapWETH9(uint256 least, address to)', { to: 1 }],
  ['unwrapWNativeToken(uint256 least, address to)', { to: 1 }],
  ['sweepToken(address token, uint256 least, address to)', { to: 2 }],
  ['unwrapWETH9WithFee(uint256 least, address to, uint256 share, address other)', { to: 1 }],
  ['unwrapWNativeTokenWithFee(uint256 least, address to, uint256 share, address other)', { to: 1 }],
  ['sweepTokenWithFee(address token, uint256 least, address to, uint256 share, address other)', { to: 2 }],
];
for (const [f, at] of SWAPS) DEPOSITS.set(toFunctionSelector(`function ${f}`), at);
for (const f of V2_ROUTER_ABI) DEPOSITS.set(toFunctionSelector(f), { to: f.inputs.findIndex((x) => x.name === 'to') });
/** Send on all that lies on the contract of the token in their first word, or of its wrapped coin: to someone they name, or (those without `to`) to the caller. */
const [SWEEPS, UNWRAPS] = (['sweep', 'unwrap'] as const).map(
  (kind) =>
    new Set<string>(
      [
        ...SWAPS.map(([f]) => f),
        'unwrapWETH9(uint256 least)',
        'unwrapWETH9WithFee(uint256 least, uint256 share, address other)',
        'sweepToken(address token, uint256 least)',
        'sweepTokenWithFee(address token, uint256 least, uint256 share, address other)',
      ].flatMap((f) => (f.startsWith(kind) ? toFunctionSelector(`function ${f}`) : [])),
    ),
);
/** Those that take a share for somebody on the way: at which word that share stands (of 10,000; behind it, who gets it), and whether the first one names a token. */
const FEES = new Map<string, { share: number; token: boolean }>(
  (
    [
      ['unwrapWETH9WithFee(uint256 least, address to, uint256 share, address other)', 2],
      ['unwrapWNativeTokenWithFee(uint256 least, address to, uint256 share, address other)', 2],
      ['sweepTokenWithFee(address token, uint256 least, address to, uint256 share, address other)', 3],
      ['unwrapWETH9WithFee(uint256 least, uint256 share, address other)', 1],
      ['sweepTokenWithFee(address token, uint256 least, uint256 share, address other)', 2],
    ] as const
  ).map(([f, share]) => [toFunctionSelector(`function ${f}`), { share, token: f.startsWith('sweep') }]),
);
/** Whether such a call has its fee sent to `who`. */
const feeGoesTo = (c: Hex, who: string): boolean => {
  const at = FEES.get(c.slice(0, 10).toLowerCase());
  return !!at && word(c, at.share) > 0n && addressWord(c, at.share + 1).toLowerCase() === who.toLowerCase();
};
/** Put the caller's own on a router made as SwapRouter02 is: a token by the allowance it has, or the coin sent along. */
const [PULL, WRAP_COIN] = [toFunctionSelector('function pull(address token, uint256 amount)'), toFunctionSelector('function wrapETH(uint256 amount)')];
/** Has such a router do anything at all at the positions contract, with what lies on it: not read, as at Uniswap's own. */
const AT_POSITIONS = toFunctionSelector('function callPositionManager(bytes data)');
const SWAPS_HERE = SWAPS.flatMap(([f, at]) => (at.here ? (parseAbi([`function ${f}`] as string[]) as readonly AbiFunction[]) : []));

/** One of these swaps, by its words: from which token into which, how much of it, and to whom. */
type SwapHere = { name: string; from: string; into: string; path?: Hex | readonly string[]; to: Address; amount: bigint; price?: bigint };
function swapHere(c: Hex): SwapHere {
  const { fn, args } = call(SWAPS_HERE, c);
  const p = (fn.inputs[0].type === 'tuple' ? args[0] : Object.fromEntries(fn.inputs.map((x, i) => [x.name, args[i]]))) as Omit<SwapHere, 'name'>;
  // (A packed path begins with a token, and ends with one; an exact output's is written from its end.)
  const ends = typeof p.path === 'string' ? [`0x${p.path.slice(2, 42)}`, `0x${p.path.slice(-40)}`] : p.path ? [p.path[0], p.path[p.path.length - 1]] : [p.from, p.into];
  if (ends.some((x) => x?.length !== 42)) unread();
  const [from, into] = fn.name === 'exactOutput' ? ends.reverse() : ends;
  return { ...p, name: fn.name, from, into };
}
/** Whether it pays with what the contract holds, all of it: an amount of 0, at a router made as SwapRouter02 is, and no price at which it stops. */
const paysHeld = (at: Place, p: SwapHere): boolean => at.here === '1, 2' && /^(exactInput|swapExact)/.test(p.name) && p.amount === 0n && !p.price;

/** Whom one of these swaps names as it is written: the caller or the contract itself by its marks, or someone. */
const swapsTo = (at: Place, a: Address, to: string): 'caller' | 'here' | 'named' =>
  (at.here === '0' && BigInt(a) === 0n) || (at.here === '1, 2' && BigInt(a) === 2n) || a.toLowerCase() === to.toLowerCase() ? 'here' : at.here === '1, 2' && BigInt(a) === 1n ? 'caller' : 'named';

/**
 * The names that only one kind of router has: those made as Uniswap's V3 are, and those built on Algebra's (QuickSwap's,
 * Camelot's). A multicall with one of them can only be carried out by a router of that kind.
 */
const [OF_V3, OF_ALGEBRA] = [
  ['unwrapWETH9(uint256 least, address to)', 'unwrapWETH9(uint256 least)', 'unwrapWETH9WithFee(uint256 least, address to, uint256 share, address other)', 'unwrapWETH9WithFee(uint256 least, uint256 share, address other)', 'refundETH()', 'wrapETH(uint256 amount)', 'pull(address token, uint256 amount)', 'exactInput((bytes path, address to, uint256 amount, uint256 least) p)'],
  ['unwrapWNativeToken(uint256 least, address to)', 'unwrapWNativeTokenWithFee(uint256 least, address to, uint256 share, address other)', 'refundNativeToken()'],
].map((list) => new Set<string>(list.map((f) => toFunctionSelector(`function ${f}`))));

/**
 * Whether what comes out of a swap along this packed path is the token at its end, at any router that these calls can be
 * for (audit A4-J189). V3's kind steps over a token and three bytes, Algebra's over a token, or over a token and an
 * address; and each takes the first pool that is left for the last one when too little follows it for another. So a site
 * could write a token of its own behind the last pool: the app took that for what came out, saw it sent on, and what
 * really came out stayed on the router. Taken without knowing the kind only where the other kinds refuse the length, or
 * would have to find a token whose address ends as another begins, in fourteen bytes or more.
 */
function endsPlainly(path: Hex, calls: readonly Hex[]): boolean {
  const n = (path.length - 2) / 2;
  const has = (names: ReadonlySet<string>) => calls.some((c) => names.has(c.slice(0, 10).toLowerCase()));
  if (n >= 43 && (n - 20) % 23 === 0) return n <= 66 || has(OF_V3);
  return n === 40 || (n >= 60 && (n - 20) % 40 === 0 && has(OF_ALGEBRA));
}
/** The tokens between the two ends of such a path (at Algebra's kind with those who made its pools, who are no tokens). */
const between = (path: Hex): string[] =>
  (path.length - 42) % 46 === 0 ? v3Tokens(path).slice(1, -1) : (path.slice(42, -40).match(/.{40}/g) ?? []).map((x) => `0x${x}`);

/**
 * What these calls leave on the contract itself, for whoever asks first (audit A4-J161, A4-J169): what a swap gives to the
 * contract, or what is put there, stays until it is sent on by its own name, or a later swap takes all of it (its amount
 * is then 0; one with a price at which it stops may leave some, audit A3-L1). `coin`: all that is left is one token that
 * may be the network's wrapped coin, all of which was unwrapped or used: asked of the chain. `sure`: false when nothing
 * but `pull` or `wrapETH` says what kind of a contract it is, whose names are plain ones: asked too. (The coin sent along
 * is not followed here: how much of it goes is on the sheet, audit A4-J191.)
 */
function leftOn(to: string, calls: readonly Hex[]): { coin?: Address; sure: boolean } | null {
  const of = (c: Hex) => c.slice(0, 10).toLowerCase();
  const swaps = (c: Hex) => DEPOSITS.get(of(c))?.here;
  /** Each token there, by its name (heldKey); and those that are there no more if they are the contract's wrapped coin. */
  const left = new Set<string>();
  const coins = new Set<string>();
  /**
   * The same, for what `wrapETH` put there: if the token is not that coin it still lies there by its other name, so
   * sending the token on, or swapping it again, does not settle it (audit A4-J216).
   */
  const wraps = new Set<string>();
  /** Whether a call names the wrapped coin by an address that the app knows: no other token is it, then. */
  let known = false;
  const keyOf = (token: string) => {
    const key = heldKey(token);
    if (key === 'wrapped') known = true;
    return key;
  };
  /** All of it goes on; false when none of it was there. */
  const goes = (key: string) => [left.delete(key), coins.delete(key)].includes(true);
  for (const c of calls) {
    const sel = of(c);
    if (sel === PULL) left.add(keyOf(addressWord(c, 0)));
    else if (sel === WRAP_COIN) left.add('wrapped');
    else if (SWEEPS.has(sel)) {
      const key = keyOf(addressWord(c, 0));
      goes(key);
      if (feeGoesTo(c, to)) left.add(key);
    } else if (UNWRAPS.has(sel)) {
      left.delete('wrapped');
      // (What wrapETH put there, and the same coin by its address, have two names where the app does not know it: A4-J193.)
      for (const key of known ? [] : [...left].filter((k) => isHex(k))) {
        left.delete(key);
        coins.add(key);
      }
      if (feeGoesTo(c, to)) left.add('eth');
    } else if (swaps(c)) {
      const at = DEPOSITS.get(sel)!;
      const p = swapHere(c);
      const here = swapsTo(at, p.to, to) === 'here';
      if (here && p.name === 'exactInput' && !endsPlainly(p.path as Hex, calls)) unread();
      if (paysHeld(at, p)) {
        const key = keyOf(p.from);
        // (None of it by that name: the coin that wrapETH put there, perhaps.)
        if (!goes(key) && !known && isHex(key) && left.delete('wrapped')) wraps.add(key);
      }
      if (here) left.add(keyOf(p.into));
    }
  }
  const asked = new Set([...coins, ...wraps]);
  if (!left.size && !asked.size) return null;
  const [coin] = asked;
  return { sure: calls.some((c) => swaps(c) || SWEEPS.has(of(c)) || UNWRAPS.has(of(c))), ...(!left.size && asked.size === 1 ? { coin: getAddress(coin) } : null) };
}
/** Swaps, and loans opened, with the coin sent along: it is theirs to use, not lost on the contract. */
const USES_COIN = new Set<string>([
  ...SWAPS.filter(([f]) => /^(swapExactETH|addLiquidityETH|exact|mint|swap\w+\(uint256 amount, uint256 limit)/.test(f)).map(([f]) => toFunctionSelector(`function ${f}`)),
  ...V2_ROUTER_ABI.filter((f) => /^(swap(Exact)?ETH|addLiquidityETH)/.test(f.name)).map((f) => toFunctionSelector(f)),
  ...[...DEPOSITS].filter(([, at]) => at.pays).map(([sel]) => sel),
]);
/** The coin, as that bridge's withdrawTo names it: whom it names gets what is sent along (its verified source; audit A4-J60). */
const BRIDGED_COIN = '0xdeaddeaddeaddeaddeaddeaddeaddeaddead0000';

/** Who one of these calls names, when that is not `self`, with the token and the amount it names; else null. */
function depositPayee(to: string, data: Hex, self: string, value: bigint): Payout | null {
  const at = DEPOSITS.get(data.slice(0, 10).toLowerCase());
  const found = at && !(at.withCoin && value === 0n) ? payeeAt(at, data, self, to) : null;
  return found && at?.orToken && value === 0n ? { payee: found.payee } : found;
}
/** The address that stands at the word `n` of a call, or of the struct that its first word points to. */
function namedAt(at: Place, data: Hex, n: number): Address {
  if (!at.struct) return addressWord(data, n);
  return getAddress(`0x${bytesFrom(data, BigInt(bytesFrom(data, 0n, 32n)) + 32n * BigInt(n), 32n).slice(26)}`);
}
function payeeAt(at: Place, data: Hex, self: string, to = ''): Payout | null {
  const others = [at.to, ...(at.or === undefined ? [] : [at.or])]
    .map((n) => namedAt(at, data, n))
    .filter((a) => a.toLowerCase() !== self.toLowerCase() && !(at.zeroIsCaller && BigInt(a) === 0n) && !(at.here && swapsTo(at, a, to) !== 'named'));
  if (!others.length) return null;
  const [payee] = others;
  // Morpho takes its amount in shares instead, with 0 in the amount's place: then how much is not known.
  const amount = at.amount === undefined ? 0n : word(data, at.amount);
  if (at.coin || (at.token !== undefined && addressWord(data, at.token).toLowerCase() === BRIDGED_COIN)) return { payee, takes: [] };
  return { payee, ...(at.token !== undefined && amount > 0n ? { takes: [{ token: addressWord(data, at.token), amount }] } : null) };
}

/**
 * Compound III's Bulker carries out several of its calls for who has let it act for them: a withdrawal by it went round
 * the reading above (audit A4-L138). Each action has a name (a number in the first one, which still works), and all but
 * the claim of rewards name who receives in their second word (both contracts' verified sources, read on 2026-12-23).
 */
const BULKER_ABI = parseAbi(['function invoke(bytes32[] actions, bytes[] data)', 'function invoke(uint256[] actions, bytes[] data)']);
const BULKER = new Set<string>(BULKER_ABI.map((f) => toFunctionSelector(f)));
const ACTIONS = new Map<string, Place>([
  ...(
    [
      ['SUPPLY_ASSET', { to: 1, token: 2, amount: 3 }],
      ['SUPPLY_NATIVE_TOKEN', { to: 1, coin: true }],
      ['TRANSFER_ASSET', { to: 1, token: 2, amount: 3 }],
      ['WITHDRAW_ASSET', { to: 1, token: 2, amount: 3 }],
      ['WITHDRAW_NATIVE_TOKEN', { to: 1 }],
    ] as [string, Place][]
  ).flatMap(([name, at], i): [string, Place][] => [
    [stringToHex(`ACTION_${name}`, { size: 32 }), at],
    [numberToHex(i + 1, { size: 32 }), at],
  ]),
  [stringToHex('ACTION_SUPPLY_STETH', { size: 32 }), { to: 1 }],
  [stringToHex('ACTION_WITHDRAW_STETH', { size: 32 }), { to: 1 }],
]);

/** Everyone who is not `self` that a call to the Bulker names; null for any other call. One that cannot be read throws (Unread). */
function bulkerPayees(data: Hex, self: string): Payout[] | null {
  if (!BULKER.has(data.slice(0, 10).toLowerCase())) return null;
  const { args } = call(BULKER_ABI, data);
  const each = args[1] as readonly Hex[];
  return (args[0] as readonly (Hex | bigint)[]).flatMap((name, i) => {
    const at = ACTIONS.get(typeof name === 'bigint' ? numberToHex(name, { size: 32 }) : name.toLowerCase());
    // (Read by the words of a call: an action's data has no function before them.)
    return (at && payeeAt(at, `0x00000000${(each[i] ?? '0x').slice(2)}`, self)) ?? [];
  });
}

/**
 * The ticket that Arbitrum One's inbox on Ethereum takes, and that of every network made like it: the coin sent along
 * arrives there, so much of it for whom the ticket names first, and what is over of the rest for a second one. A third may
 * call it off, and is then given the first one's (the verified source of that inbox, read on 2026-12-25). It was blue and
 * named nobody, while the same deposit by the OP Stack's bridge is red. What the ticket runs there comes from another
 * address than the owner's, so nothing else of theirs moves (elsewhere.ts).
 */
const TICKET = '(address to, uint256 value, uint256 fee, address rest, address back, uint256 gas, uint256 price, bytes data) payable';
const TICKETS = parseAbi([`function createRetryableTicket${TICKET}`, `function unsafeCreateRetryableTicket${TICKET}`, `function createRetryableTicketNoRefundAliasRewrite${TICKET}`]);
const TICKET_FNS = new Set<string>(TICKETS.map((f) => toFunctionSelector(f)));
const isTicket = (data: Hex): boolean => TICKET_FNS.has(data.slice(0, 10).toLowerCase());

/** Everyone who is not `self` that gets coin by such a ticket, `value` being sent along; null for any other call. One that cannot be read throws (Unread). */
function ticketPayees(data: Hex, self: string, value: bigint): Payout[] | null {
  if (!isTicket(data)) return null;
  const [to, amount, , rest, back] = call(TICKETS, data).args as readonly [Address, bigint, bigint, Address, Address];
  const gets: [Address, Payout | null][] = [
    [to, amount > 0n ? { payee: to, takes: [] } : null],
    [rest, { payee: rest }],
    [back, amount > 0n ? { payee: back } : null],
  ];
  return value > 0n ? gets.flatMap(([a, p]) => (p && a.toLowerCase() !== self.toLowerCase() ? [p] : [])) : [];
}

/**
 * Balancer V2's vault keeps tokens for their holders too, and passes on what they have allowed it: one call gives any of
 * it to whoever each of its steps names, and the allowance is there since the first swap (audit A4-J149; its verified
 * source, read on 2026-12-23).
 */
const VAULT_BOOKS = parseAbi(['function manageUserBalance((uint8 kind, address asset, uint256 amount, address sender, address recipient)[] steps) payable']);
const VAULT_BOOKS_FN: string = toFunctionSelector(VAULT_BOOKS[0]);

/** Everyone who is not `self` that such a call names; null for any other call. One that cannot be read throws (Unread). Its asset 0 is the coin: sent along when it is put in (0), else paid out of WETH that lies there, whose amount is then not known here (audit A4-J173). */
function bookPayees(data: Hex, self: string, value: bigint): Payout[] | null {
  if (data.slice(0, 10).toLowerCase() !== VAULT_BOOKS_FN) return null;
  const [steps] = call(VAULT_BOOKS, data).args as readonly [readonly { kind: number; asset: Address; amount: bigint; recipient: Address }[]];
  const takes = (s: (typeof steps)[number]) => (BigInt(s.asset) !== 0n ? { takes: [{ token: s.asset, amount: s.amount }] } : s.kind === 0 && value > 0n ? { takes: [] } : null);
  return steps.filter((s) => s.recipient.toLowerCase() !== self.toLowerCase()).map((s) => ({ payee: s.recipient, ...takes(s) }));
}

/** Merkl, which hands out the rewards of Morpho, Aave and many others, with a receiver for each (audit A4-J155); 0: whom the holder has set. */
const REWARDS = parseAbi(['function claimWithRecipient(address[] users, address[] tokens, uint256[] amounts, bytes32[][] proofs, address[] recipients, bytes[] data)']);
const REWARDS_FN: string = toFunctionSelector(REWARDS[0]);

/** Everyone who is not `self` that such a claim names; null for any other call. (The amounts in it are all ever earned: not said.) */
function rewardPayees(data: Hex, self: string): Payout[] | null {
  if (data.slice(0, 10).toLowerCase() !== REWARDS_FN) return null;
  const to = call(REWARDS, data).args[4] as readonly Address[];
  return to.filter((a) => BigInt(a) !== 0n && a.toLowerCase() !== self.toLowerCase()).map((payee) => ({ payee }));
}

/**
 * GMX's orders, deposits and withdrawals (audit A4-J119): closing a position pays what it was worth to the receiver that
 * the order names, with no allowance before it. All of them take one struct that begins with another, of addresses, and
 * that one with the receiver: read where the call says that they stand, as the contract does. `cancelled`: an order names
 * second who gets what it holds when it is not carried out (0: the account). `inline`: the struct of addresses has no list
 * in it, so it stands in the place where the others say where theirs is (audit A4-J139). `at`: which of the addresses is
 * the receiver, when not the first. By the first four bytes, which change with every version of the struct (verified
 * sources, 2026-12-23): to be looked at again before a release (docs/EAS.md).
 */
const GMX = new Map<string, { cancelled?: true; inline?: true; at?: number }>([
  ['0xf59c48eb', { cancelled: true }], // createOrder
  ['0xae99b046', { cancelled: true }], // createTwapOrder
  ['0x6996807b', { cancelled: true }], // createOrder, before
  ['0x4a393a41', {}], // createOrder, the first
  ['0xc82aa41b', {}], // createDeposit
  ['0xe78dc235', {}], // createWithdrawal
  ['0xbd434e0c', { inline: true }], // createShift
  // Of the routers before these, with the receiver first in the struct itself (audit A4-J162).
  ['0x5b4e9561', { inline: true }], // createDeposit
  ['0xad23c5a1', { inline: true }], // createWithdrawal
  ['0x6b5341a1', { inline: true }], // executeAtomicWithdrawal
  ['0xcfcfb552', {}], // executeAtomicWithdrawal
  // Its GLV, a share of several markets, by a contract of its own (audit A4-J143).
  ['0x7c6fa43b', {}], // createGlvWithdrawal
  ['0xdfa05241', { at: 2 }], // createGlvDeposit
]);
function gmxPayees(data: Hex, self: string): Payout[] | null {
  const at = GMX.get(data.slice(0, 10).toLowerCase());
  if (!at) return null;
  const whole = BigInt(bytesFrom(data, 0n, 32n));
  const addresses = at.inline ? whole : whole + BigInt(bytesFrom(data, whole, 32n));
  const named = (n: number): Address => getAddress(`0x${bytesFrom(data, addresses + 32n * BigInt(n), 32n).slice(26)}`);
  const all = [named(at.at ?? 0), ...(at.cancelled && BigInt(named(1)) !== 0n ? [named(1)] : [])];
  return all.filter((a) => a.toLowerCase() !== self.toLowerCase()).map((payee) => ({ payee }));
}

/** Gearbox carries out several steps on an account that borrows (audit A4-J122): the one that pays out what secures the loan names who receives, and an account may be opened for someone else. */
const GEARBOX_ABI = parseAbi([
  'struct Step { address target; bytes data; }',
  'function multicall(address account, Step[] steps)',
  'function closeCreditAccount(address account, Step[] steps)',
  'function openCreditAccount(address onBehalf, Step[] steps, uint256 referral)',
]);
const [GEARBOX, GEARBOX_OPEN] = [new Set<string>(GEARBOX_ABI.map((f) => toFunctionSelector(f))), toFunctionSelector(GEARBOX_ABI[2])];
const COLLATERAL_OUT = toFunctionSelector('function withdrawCollateral(address token, uint256 amount, address to)');
function gearboxPayees(data: Hex, self: string): Payout[] | null {
  const sel = data.slice(0, 10).toLowerCase();
  if (!GEARBOX.has(sel)) return null;
  const steps = call(GEARBOX_ABI, data).args[1] as readonly { data: Hex }[];
  const opened = sel === GEARBOX_OPEN ? payeeAt({ to: 0 }, data, self) : null;
  const paid = steps.map((s) => (s.data.slice(0, 10).toLowerCase() === COLLATERAL_OUT ? payeeAt({ to: 2, token: 0, amount: 1 }, s.data, self) : null));
  return [opened, ...paid].flatMap((x) => x ?? []);
}

/**
 * Whether a flash loan leaves its debt behind: a mode that is not 0 (0: paid back in the same transaction, as Aave's
 * own swaps ask for), or modes that cannot be read.
 */
function leavesDebt(data: Hex): boolean {
  try {
    return (call(FLASH_LOAN_ABI, data).args[3] as readonly bigint[]).some((mode) => mode !== 0n);
  } catch {
    return true;
  }
}

/**
 * Who one of these calls names, when that is not `self`; else null. Read from its word, as the contract reads it: a
 * stricter reading would take one not laid out by the book for a call not known (as decode reads an allowance).
 */
function lendingPayee(data: Hex, self: string): Payout | null {
  const sel = data.slice(0, 10).toLowerCase();
  const at = sel === FLASH_LOAN && leavesDebt(data) ? 0 : LENDING.get(sel);
  if (at === undefined) return null;
  const payee = addressWord(data, at);
  if (payee.toLowerCase() === self.toLowerCase()) return null;
  return { payee, ...(NAME_AMOUNT.has(sel) ? { takes: [{ token: addressWord(data, 0), amount: word(data, 1) }] } : null) };
}

// ---- A token's own bridge to another network ----

/**
 * A token made for several networks is taken from its holder by its own bridge, with no allowance before it: one call
 * sends all of it to an address on another network (audit A4-M15). Polygon's USDT is one, and so is every token that came
 * to a network of Arbitrum's by its bridge. Told by the function, at any contract: LayerZero's, with that of its older
 * tokens, Arbitrum's, Axelar's and Hyperlane's (forms from their verified sources). By the word of who receives there.
 * `form`: an address in 32 bytes (`wide`), or bytes of any length (`bytes`: the word says where they stand); an address
 * like any other without it. `struct`: these words stand in a struct, whose place the first word says: read there, since
 * a site can put it elsewhere and the owner's own address where it usually stands. `amount`: the word of how much, where
 * the contract called is itself the token (or its bridge: then the sheet knows no such token, and says that it cannot
 * tell). `back`: who gets back what is left of the fee sent along. `fee`: the word of that fee, where the call says it:
 * coin beyond it may be theirs (LayerZero's bridges of the coin itself have the same function). `net`: whose numbers (or
 * names) of networks the call uses, and the word that has the one it goes to: on a network that is not Ethereum's kind
 * the receiver is shown as the wallets there show it (farNetworks.ts, audit A4-J180). `bitcoin`: the bytes are a script
 * of Bitcoin's, said as the address it stands for (audit A4-J172).
 */
type Far = { to: number; form?: 'wide' | 'bytes'; net?: [Bridge, number]; bitcoin?: true; struct?: true; amount?: number; back?: number; fee?: number };
const LAYERZERO = '((uint32 network, bytes32 to, uint256 amount, uint256 least, bytes options, bytes compose, bytes command) p, (uint256 coin, uint256 token) fee, address refund)';
const LAYERZERO_WAY = '(address refund, address payer, bytes params) way';
const FAR = new Map<string, Far>(
  (
    [
      [`send${LAYERZERO}`, { struct: true, to: 1, form: 'wide', net: ['layerzero', 0], amount: 2, back: 3, fee: 1 }],
      [`sendToken${LAYERZERO}`, { struct: true, to: 1, form: 'wide', net: ['layerzero', 0], amount: 2, back: 3, fee: 1 }],
      ['sendFrom(address from, uint16 network, bytes to, uint256 amount, address refund, address payer, bytes params)', { to: 2, form: 'bytes', net: ['layerzero', 1], amount: 3, back: 4 }],
      [`sendFrom(address from, uint16 network, bytes32 to, uint256 amount, ${LAYERZERO_WAY})`, { to: 2, form: 'wide', net: ['layerzero', 1], amount: 3 }],
      [`sendAndCall(address from, uint16 network, bytes32 to, uint256 amount, bytes data, uint64 gas, ${LAYERZERO_WAY})`, { to: 2, form: 'wide', net: ['layerzero', 1], amount: 3 }],
      // The same with a fee of the token's own, and the least that has to arrive (audit A4-J71); and STG's own form.
      [`sendFrom(address from, uint16 network, bytes32 to, uint256 amount, uint256 least, ${LAYERZERO_WAY})`, { to: 2, form: 'wide', net: ['layerzero', 1], amount: 3 }],
      [`sendAndCall(address from, uint16 network, bytes32 to, uint256 amount, uint256 least, bytes data, uint64 gas, ${LAYERZERO_WAY})`, { to: 2, form: 'wide', net: ['layerzero', 1], amount: 3 }],
      ['sendTokens(uint16 network, bytes to, uint256 amount, address payer, bytes params)', { to: 1, form: 'bytes', net: ['layerzero', 0], amount: 2 }],
      // (The token of these three is the one on Ethereum, wherever they are called.)
      ['outboundTransfer(address token, address to, uint256 amount, bytes data)', { to: 1 }],
      ['outboundTransfer(address token, address to, uint256 amount, uint256 gas, uint256 price, bytes data)', { to: 1 }],
      ['outboundTransferCustomRefund(address token, address refund, address to, uint256 amount, uint256 gas, uint256 price, bytes data)', { to: 2, back: 1 }],
      ['interchainTransfer(string network, bytes to, uint256 amount, bytes data)', { to: 1, form: 'bytes', net: ['axelar', 0], amount: 2 }],
      // Lombard's LBTC, burnt for bitcoin at the address it names (audit A4-J154); Centrifuge's shares (A4-J156).
      ['redeemForBtc(bytes to, uint256 amount)', { to: 0, form: 'bytes', bitcoin: true, amount: 1 }],
      ['crosschainTransferShares(uint16 network, uint64 pool, bytes16 share, bytes32 to, uint128 amount, uint128 gas)', { to: 3, form: 'wide' }],
      ['crosschainTransferShares(uint16 network, uint64 pool, bytes16 share, bytes32 to, uint128 amount, uint128 gas, uint128 gasThere, address refund)', { to: 3, form: 'wide', back: 7 }],
      ['interchainTransferFrom(address from, string network, bytes to, uint256 amount, bytes data)', { to: 2, form: 'bytes', net: ['axelar', 1], amount: 3 }],
      ['interchainTransfer(bytes32 token, string network, bytes to, uint256 amount, bytes data, uint256 gas)', { to: 2, form: 'bytes', net: ['axelar', 1] }],
      ['interchainTransfer(bytes32 token, string network, bytes to, uint256 amount)', { to: 2, form: 'bytes', net: ['axelar', 1] }],
      ['callContractWithInterchainToken(bytes32 token, string network, bytes to, uint256 amount, bytes data)', { to: 2, form: 'bytes', net: ['axelar', 1] }],
      // The vaults Veda runs (ether.fi's Liquid ETH and others): the contract called takes the shares of a vault from
      // their holder, with no allowance (audit A4-J118).
      ['bridge(uint96 shares, address to, bytes way, address feeToken, uint256 fee)', { to: 1, fee: 4 }],
      ['depositAndBridge(address token, uint256 amount, uint256 least, address to, bytes way, address feeToken, uint256 fee)', { to: 3, fee: 6 }],
      ['depositAndBridge(address token, uint256 amount, uint256 least, address to, bytes way, address feeToken, uint256 fee, address referral)', { to: 3, fee: 6 }],
      ['depositAndBridgeWithPermit(address token, uint256 amount, uint256 least, uint256 deadline, uint8 v, bytes32 r, bytes32 s, address to, bytes way, address feeToken, uint256 fee)', { to: 7, fee: 10 }],
      ['transferRemote(uint32 network, bytes32 to, uint256 amount)', { to: 1, form: 'wide', net: ['hyperlane', 0], amount: 2 }],
      ['transferRemote(uint32 network, bytes32 to, uint256 amount, bytes data, address hook)', { to: 1, form: 'wide', net: ['hyperlane', 0], amount: 2 }],
    ] as [string, Far][]
  ).map(([f, at]) => [toFunctionSelector(`function ${f}`), at]),
);
/** The most of a receiver's bytes that are shown: no network has longer addresses, and a sheet has to end. Written out in letters it may have MOST_LETTERS (farNetworks.ts). */
const MOST_BYTES = 64n;

/** The bytes from `at` on in a call's arguments, counted as the contract counts them: a place need not be a whole word's. Zero past the end. */
function bytesFrom(data: Hex, at: bigint, size: bigint): Hex {
  const from = at * 2n < BigInt(data.length) ? 10 + 2 * Number(at) : data.length;
  return `0x${data.slice(from, from + 2 * Number(size)).padEnd(2 * Number(size), '0')}`;
}

/**
 * An address on another network like this one, as these calls have it. One in 32 bytes is an address when nothing stands
 * before it; any other (one that hides something in front, or one of a network that the app does not know) stays as it
 * is, whole, and is nobody known: the end of it is who receives, and the owner's own letters may stand in front (A4-J178).
 * Of bytes of any length (`wide` is not set) only twenty are an address: from longer ones the other side takes the
 * first twenty, so the owner's own, written out to 32, would be nobody's (audit A4-J73).
 */
function thereAs(bytes: Hex, wide?: boolean): Address {
  if (wide && /^0x0{24}/.test(bytes)) return getAddress(`0x${bytes.slice(26)}`);
  return bytes.length === 42 ? getAddress(bytes) : (bytes.toLowerCase() as Hex);
}

/** Everyone who is not `self` that one of these calls pays on the other network, or gives the fee's rest back to; null for any other call. */
function farPayees(to: string, data: Hex, self: string): Payout[] | null {
  const at = FAR.get(data.slice(0, 10).toLowerCase());
  if (!at) return null;
  const base = at.struct ? BigInt(bytesFrom(data, 0n, 32n)) : 0n;
  const place = (n: number) => base + 32n * BigInt(n);
  const wordOf = (n: number) => bytesFrom(data, place(n), 32n);
  /** Bytes of any length, whose place the word `n` says: `most` of them. */
  const bytesAt = (n: number, most: bigint) => {
    const from = BigInt(wordOf(n));
    const size = BigInt(bytesFrom(data, from, 32n));
    return bytesFrom(data, from + 32n, size < most ? size : most);
  };
  const mine = (a: string) => a.toLowerCase() === self.toLowerCase();
  let receiver: string;
  let far: Payout['far'];
  if (!at.form) receiver = addressWord(data, at.to);
  else {
    // (One more than an address may have, so that a longer one is not taken for the start of it.)
    const bytes = at.form === 'wide' ? wordOf(at.to) : bytesAt(at.to, BigInt(MOST_LETTERS + 1));
    const whole = at.form === 'wide' ? bytes : bytesAt(at.to, MOST_BYTES);
    const network = at.net && (at.net[0] === 'axelar' ? letters(bytesAt(at.net[1], MOST_BYTES)) : String(BigInt(wordOf(at.net[1]))));
    const script = at.bitcoin ? bitcoinAddress(bytes) : null;
    const away = at.bitcoin ? { address: script ?? whole, shown: !!script } : at.net ? awayAddress(at.net[0], network!, bytes, at.form === 'wide') : null;
    receiver = away ? (away.shown ? away.address : whole.toLowerCase()) : thereAs(whole, at.form === 'wide');
    // (None of these is an Address of this network's: lookalike.ts, addressHere. The owner's own key has their address there.)
    if (away && 'key' in away && away.key && mine(away.key)) receiver = self;
    else if (away) far = away.shown ? 'shown' : 'raw';
  }
  const out: Payout[] = [];
  if (far || !mine(receiver)) out.push({ payee: receiver as Address, ...(far ? { far } : null), ...(at.amount !== undefined ? { takes: [{ token: getAddress(to), amount: BigInt(wordOf(at.amount)) }] } : null) });
  const back = at.back === undefined ? null : addressWord(data, at.back);
  // (No address there: the contracts refuse it, or give it back to the caller.)
  if (back && BigInt(back) !== 0n && !mine(back)) out.push({ payee: back, takes: [] });
  return out;
}

// ---- Liquidity positions at the exchanges made after Uniswap's V3 ----

const COLLECT = toFunctionSelector('function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params)');
/** PancakeSwap's farm has it too: what is collected to the farm itself (or to 0) goes on to `to` (audit A4-J70). */
const COLLECT_TO = toFunctionSelector('function collectTo((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params, address to)');
/** What sends on the tokens left on the contract itself: the word of who receives, and of the token for a sweep. */
const SENT_ON = new Map<string, { to: number; token?: number }>([
  [toFunctionSelector('function unwrapWETH9(uint256 amountMinimum, address recipient)'), { to: 1 }],
  [toFunctionSelector('function unwrapWNativeToken(uint256 amountMinimum, address recipient)'), { to: 1 }],
  [toFunctionSelector('function sweepToken(address token, uint256 amountMinimum, address recipient)'), { to: 2, token: 0 }],
]);

/**
 * What a call takes out of liquidity positions at PancakeSwap, Aerodrome, QuickSwap and the others made after Uniswap's
 * V3 (audit A4-M16): with no allowance before it, one call sends all that was put in to whom its `collect` names. Told by
 * the function, at any contract. `payees`: everyone who is not `self`, by a collect, or by a sweep or an unwrap in the
 * same multicall. `positions`: those whose tokens are left on the contract itself first, as the owner has it done to be
 * paid the coin: asked of the chain (PositionCheck). With nothing sent on from there it is the contract that receives,
 * and then whoever asks it first. Without a collect nothing: a swap there is as it was (D39).
 */
function takenOut(to: string, calls: readonly Hex[], self: string): { payees: Address[]; positions: PositionCheck[] } {
  const payees: Address[] = [];
  const positions: PositionCheck[] = [];
  const is = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const of = (c: Hex) => c.slice(0, 10).toLowerCase();
  if (!calls.some((c) => of(c) === COLLECT || of(c) === COLLECT_TO)) return { payees, positions };
  for (const c of calls) {
    if (of(c) === COLLECT_TO) {
      const first = addressWord(c, 1);
      const last = BigInt(first) === 0n || is(first, to) ? addressWord(c, 4) : first;
      // (No address at its end: the farm gives it to the caller.)
      if (BigInt(last) !== 0n && !is(last, self)) payees.push(last);
      continue;
    }
    const on = SENT_ON.get(of(c));
    if (of(c) !== COLLECT && !on) continue;
    const receiver = addressWord(c, on ? on.to : 1);
    if (on) sendOn(positions, on.token === undefined ? 'wrapped' : heldKey(addressWord(c, on.token)));
    else if (BigInt(receiver) === 0n || is(receiver, to)) {
      leave(positions, to, word(c, 0));
      continue;
    }
    if (!is(receiver, self)) payees.push(receiver);
  }
  if (leftThere(positions)) payees.push(getAddress(to));
  return { payees, positions: positions.filter((p) => p.sent?.length) };
}

/**
 * The same at the exchanges made as Uniswap's V4 is (PancakeSwap's Infinity; audit A4-J69), by V4's own function at any
 * other contract: a plan of numbered steps, with V4's numbers (by the verified source of both of Infinity's managers).
 * Read are the steps that pay out, by the words of who receives and of the tokens, and those that make a position or add
 * to one: what a plan takes out can go straight into somebody else's (audit A4-J84). A step that only moves the owner's
 * own is not looked at; it must not hide where the money goes.
 */
const MODIFY = toFunctionSelector('function modifyLiquidities(bytes unlockData, uint256 deadline)');
const PAID_OUT: Partial<Record<number, { to: number; tokens: number[] }>> = {
  0x0e: { to: 1, tokens: [0] }, // TAKE
  0x10: { to: 1, tokens: [0] }, // TAKE_PORTION
  0x11: { to: 2, tokens: [0, 1] }, // TAKE_PAIR
  0x14: { to: 1, tokens: [0] }, // SWEEP: what the contract holds of it, sent on
};
const [SWEEP, WRAP, UNWRAP, CLEAR_OR_TAKE] = [0x14, 0x15, 0x16, 0x13];
/** Whose a new position is: how many words after the pool's own (MINT_POSITION, and the one made of what the plan has taken out). */
const MADE_FOR: Partial<Record<number, number>> = { 0x02: 5, 0x05: 4 };
/** Whose the shares of a pool in steps of a price are: the word in the struct that such a step is (BIN_ADD_LIQUIDITY, and the same of what was taken out). */
const SHARES_FOR: Partial<Record<number, number>> = { 0x19: 15, 0x1b: 13 };
/** What adds to a position by its number: to anyone's who has let the caller (INCREASE_LIQUIDITY, and the same of what was taken out). */
const ADDS = [0x00, 0x04];
/** What takes out of one by its number (DECREASE_LIQUIDITY, BURN_POSITION), and out of a pool in steps of a price, in a struct that begins with the pool's words. */
const TAKES = [0x01, 0x03];
const BIN_TAKES = 0x1a;

function likeV4(to: string, data: Hex, self: string, moves: Moves): { payees: Address[]; positions: PositionCheck[] } | null {
  if (data.slice(0, 10).toLowerCase() !== MODIFY) return null;
  const { commands, inputs } = plan(call(POSITIONS_V4_ABI, data).args[0] as Hex);
  const steps = commands.slice(2).match(/../g) ?? [];
  if (steps.length !== inputs.length || steps.length > MAX_ITEMS) unread();
  const payees: Address[] = [];
  const positions: PositionCheck[] = [];
  /** What was left on the contract itself, for whoever asks it next, until a step sends all of it on. */
  const left = new Set<string>();
  /** `names`: 1 is the caller, 2 the contract; else an address as it is written. */
  const goes = (receiver: string, names = true): 'here' | 'mine' | 'out' => {
    const a = receiver.toLowerCase();
    if (a === to.toLowerCase() || (names && a === ADDRESS_THIS)) return 'here';
    return a === self.toLowerCase() || (names && a === MSG_SENDER) ? 'mine' : 'out';
  };
  steps.forEach((b, i) => {
    const step = parseInt(b, 16);
    // (Read by the words of a call: a step's words have no function before them.)
    const words = asCall(inputs[i]);
    const long = (inputs[i].length - 2) / 64;
    // The coin on the contract wrapped, or its wrapped form unwrapped: all of it, or a part, which leaves some of both.
    if (step === WRAP || step === UNWRAP) {
      const [from, into] = step === WRAP ? ['eth', 'wrapped'] : ['wrapped', 'eth'];
      if (left.has(from)) left.add(into);
      // A token there may be the wrapped coin of a network whose own the app does not know (audit A4-J107).
      if (step === UNWRAP && [...left].some((x) => x !== 'eth' && x !== 'wrapped')) left.add('eth');
      if (word(words, 0) === CONTRACT_BALANCE) left.delete(from);
    }
    // What is owed the owner is given up when it is no more than this: as at V4 (audit A4-L59).
    if (step === CLEAR_OR_TAKE && word(words, 1) !== 0n) unread();
    if (TAKES.includes(step)) moves.from.add(word(words, 0));
    if (ADDS.includes(step)) {
      positions.push({ tokenId: word(words, 0), via: getAddress(to), router: false });
      moves.into.add(word(words, 0));
    }
    // (One said to be at any other place than the usual is no pool that could be compared.)
    if (step === BIN_TAKES) moves.bins.from.add(word(words, 0) === 32n ? poolKey(words, 1) : '0x');
    const [made, shares] = [MADE_FOR[step], SHARES_FOR[step]];
    if (made !== undefined) {
      const key = poolKey(words);
      moves.pools.add(key);
      const owner = addressWord(words, (key.length - 2) / 64 + made);
      if (goes(owner) !== 'mine') payees.push(goes(owner) === 'here' ? getAddress(to) : owner);
    }
    if (shares !== undefined) {
      // (The contract follows any place a struct is said to be at; the one place it is by the book is read.)
      if (word(words, 0) !== 32n || long < shares + 2) unread();
      moves.bins.into.add(poolKey(words, 1));
      const owner = addressWord(words, shares + 1);
      if (goes(owner, false) !== 'mine') payees.push(owner);
    }
    const at = PAID_OUT[step];
    if (!at) return;
    const receiver = addressWord(words, at.to);
    const where = goes(receiver);
    for (const n of at.tokens) {
      const token = heldKey(addressWord(words, n));
      if (where === 'here') left.add(token);
      else if (step === SWEEP) left.delete(token);
    }
    if (where === 'out') payees.push(receiver);
  });
  if (left.size) payees.push(getAddress(to));
  return { payees, positions };
}

/**
 * What adds to locked tokens by the number of the lock (AERO's at Aerodrome, VELO's at Velodrome; audit A4-J123): one
 * lock put into another, whole, or more tokens put in. It may be somebody else's, who has let the caller, and is theirs
 * then. The names are plain, so a contract that knows no owner of that number means something else by it (`soft`). The
 * same for a position at the exchanges made after Uniswap's V3 (audit A4-J161): anyone may add to anyone's. (A farm that
 * holds positions for their owners has this function too, and names no owner: as it was read.)
 */
const LOCKS = new Map<string, { at: number; router?: true }>([
  [toFunctionSelector('function merge(uint256 from, uint256 to)'), { at: 1 }],
  [toFunctionSelector('function increaseAmount(uint256 lock, uint256 amount)'), { at: 0 }],
  [toFunctionSelector('function depositFor(uint256 lock, uint256 amount)'), { at: 0 }],
  [toFunctionSelector('function increaseLiquidity((uint256 position, uint256 a, uint256 b, uint256 leastA, uint256 leastB, uint256 deadline) p)'), { at: 0 }],
  // (By a router made as SwapRouter02 is, of what lies on it.)
  [toFunctionSelector('function increaseLiquidity((address a, address b, uint256 position, uint256 leastA, uint256 leastB) p)'), { at: 2, router: true }],
]);
function addedToLocks(to: string, calls: readonly Hex[]): PositionCheck[] {
  return calls.flatMap((c) => {
    const lock = LOCKS.get(c.slice(0, 10).toLowerCase());
    return lock ? [{ tokenId: word(c, lock.at), via: getAddress(to), router: !!lock.router, soft: true as const }] : [];
  });
}

/** What a call, or each of a multicall's, does with liquidity positions at an exchange other than Uniswap, and with locks (all of the above). */
function liquidityOut(to: string, calls: readonly Hex[], self: string): { payees: Address[]; positions: PositionCheck[] } {
  const moves = noMoves();
  const all = [takenOut(to, calls, self), ...calls.flatMap((c) => likeV4(to, c, self, moves) ?? [])];
  const coin = leftOn(to, calls)?.coin;
  const asked: PositionCheck[] = [...samePool(moves, to), ...addedToLocks(to, calls), ...(coin ? [{ tokenId: 0n, via: getAddress(to), router: false, coin }] : [])];
  return { payees: all.flatMap((x) => x.payees), positions: [...all.flatMap((x) => x.positions), ...asked] };
}

/**
 * What others take as fees by a call to a router made as Uniswap's V3 is, at `contract` (the owner's decision D22): all
 * their shares together, as the call names them. (What stays on the contract itself is nobody's fee: leftOn.) `told` is
 * false where they say nothing of how much is taken, as in ofTheTrade: the owner's own is put on the router too, or a
 * swap buys what another has the owner pay with (on its way too, as in `passes`) or what they sent along (`value`: such a
 * router pays the wrapped coin out of the coin), or which token that is, is hidden by bytes behind a path's last pool
 * (endsPlainly).
 */
function namedFees(contract: string, calls: readonly Hex[], self: string, value: bigint): { fees: SiteFee; told: boolean } {
  const of = (c: Hex) => c.slice(0, 10).toLowerCase();
  const fees = noFee();
  const [gives, buys] = [new Set<string>(value > 0n ? ['eth'] : []), new Set<string>()];
  let plain = true;
  for (const c of calls) {
    const at = FEES.get(of(c));
    const to = at && addressWord(c, at.share + 1);
    if (to && !feeGoesTo(c, self) && !feeGoesTo(c, contract)) addFee(fees, at.token ? addressWord(c, 0) : ZERO, to, word(c, at.share) * BIPS);
    const place = DEPOSITS.get(of(c));
    if (!place?.here) continue;
    const swap = swapHere(c);
    if (!paysHeld(place, swap)) gives.add(moneyOf(heldKey(swap.from)));
    buys.add(moneyOf(heldKey(swap.into)));
    if (typeof swap.path !== 'string') continue;
    if (!endsPlainly(swap.path, calls)) plain = false;
    else if (swap.name === 'exactInput') between(swap.path).forEach((x) => buys.add(moneyOf(heldKey(x))));
  }
  return { fees, told: plain && !calls.some((c) => of(c) === PULL || of(c) === WRAP_COIN) && ![...gives].some((k) => buys.has(k)) };
}

/** Whether a payout says how much: a vault's shares, a token's amount, the NFTs, or a fee's share. */
export const saysHowMuch = (p: Payout) => p.shares !== undefined || !!p.takes || !!p.nfts || p.fee !== undefined || !!p.bigFee;

/**
 * Several payouts, each receiver once, with the shares and the amount of each token of all that goes to them (audit
 * A4-J38). Of what is said of an address on another network the stricter holds, in whatever order the calls stand (audit
 * A4-J214): the same bytes can be an address whose owner the app cannot tell on one network, and somebody else's on the next,
 * where all of it goes.
 */
function merged(list: readonly Payout[]): Payout[] {
  const out: Payout[] = [];
  for (const p of list) {
    const was = out.find((x) => x.payee.toLowerCase() === p.payee.toLowerCase());
    if (!was) {
      out.push({ ...p });
      continue;
    }
    if (saysHowMuch(was) !== saysHowMuch(p) || p.more) was.more = true;
    if (!was.far || !p.far) delete was.far;
    else if (p.far === 'raw') was.far = 'raw';
    // Not only a fee goes to them.
    if ((was.fee === undefined) !== (p.fee === undefined) || !was.bigFee !== !p.bigFee) {
      delete was.fee;
      delete was.bigFee;
      was.more = true;
    }
    if (p.shares !== undefined) was.shares = (was.shares ?? 0n) + p.shares;
    if (p.nfts) was.nfts = [...(was.nfts ?? []), ...p.nfts];
    // Something comes back only when it does for all of it: a gift besides a sale is still a gift.
    if (was.sold && p.sold) was.sold = [...was.sold, ...p.sold];
    else delete was.sold;
    for (const x of p.takes ?? []) {
      const same = was.takes?.find((y) => y.token === x.token);
      was.takes = same ? was.takes!.map((y) => (y === same ? { ...y, amount: y.amount + x.amount } : y)) : [...(was.takes ?? []), x];
    }
  }
  return out;
}

/**
 * All that is read by its function alone (above), for a call or a multicall (nested too, as decode reads it): a vault or
 * a Pool built with a multicall runs each of its calls as the caller (audit A3-L3, A4-M1). Everyone who receives and is
 * not `self` (audit A4-C280), with the shares of the redeems that go to them; `coin`: the coin sent along (`value`) goes
 * to one of them, or may (with a token's own bridge it is the fee, and all that is sent where the coin itself is
 * bridged); `asks`: the chain is asked whose the positions are that it adds to. null when it is one of those calls and
 * cannot be read, or takes out more positions than are asked about.
 */
function payeesIn(to: string, data: string, self: string, value: bigint, nfts?: Beside['nfts']): { list: Payout[]; coin: boolean; asks: boolean } | null {
  const calls = callsIn(data);
  try {
    const out = liquidityOut(to, calls, self);
    if (out.positions.length > MAX_POSITIONS) return null;
    const found: Payout[] = calls.flatMap((c) => vaultPayee(c, self) ?? lendingPayee(c, self) ?? depositPayee(to, c, self, value) ?? bulkerPayees(c, self) ?? bookPayees(c, self, value) ?? ticketPayees(c, self, value) ?? rewardPayees(c, self) ?? gmxPayees(c, self) ?? gearboxPayees(c, self) ?? farPayees(to, c, self) ?? marketPayees(to, c, self, { value, nfts }) ?? ownWaysPayees(to, c, self, value) ?? []);
    const mayBeTheirs = (c: Hex) => {
      const far = FAR.get(c.slice(0, 10).toLowerCase());
      return !!far && (far.fee === undefined || value > word(c, far.fee));
    };
    // (GMX's take the coin by another call of the same multicall: for a deposit, a swap or a position, audit A4-J171.)
    const coin = found.some((p) => p.takes?.length === 0) || calls.some((c) => USES_COIN.has(c.slice(0, 10).toLowerCase()) || GMX.has(c.slice(0, 10).toLowerCase()) || isTicket(c) || mayBeTheirs(c));
    if (calls.some((c) => c.slice(0, 10).toLowerCase() === AT_POSITIONS)) return null;
    // (One token that may be the wrapped coin, or a contract that may be no such router: asked of the chain.)
    const left = leftOn(to, calls);
    const kept = left?.sure && !left.coin ? [{ payee: getAddress(to) }] : [];
    return { list: merged([...found, ...out.payees.map((payee) => ({ payee })), ...kept]), coin, asks: out.positions.length > 0 };
  } catch {
    return null;
  }
}

/** A call that the decoder has nothing to say of: it is told as one that is not read when it comes alone. */
const isPlain = (d: Decoded): boolean => d.kind === 'contract-call' && !d.redFlag && !d.tokenShaped && !d.right && d.handedTo === undefined;

/**
 * How many of a multicall's calls the app does not read, besides those that pay somebody else, and those of which the
 * chain is asked whose position they add to. `is`: and those that pay somebody if the contract answers that (ASKED_ABI).
 */
function unreadIn(to: string, data: string, self: string, value: bigint, o: { nfts?: Beside['nfts']; is?: PayeeCheck['is'] } = {}): number {
  const pays = (c: Hex): boolean => {
    const v = payeesIn(to, c, self, value, o.nfts);
    return !!v && (v.list.length > 0 || v.asks);
  };
  const mayPay = (c: Hex) =>
    (ASKED.get(c.slice(0, 10).toLowerCase()) ?? []).some(({ is, at }) => is === o.is && addressWord(c, at).toLowerCase() !== self.toLowerCase()) || (o.is === 'positionManager' && leftOn(to, [c])?.sure === false);
  // (Read as calls of a multicall: an empty one is no send there.)
  return callsIn(data).filter((c) => isPlain(decodeTransaction({ to, data: c }, 1, self)) && !pays(c) && !mayPay(c)).length;
}

/** Every call of a multicall, nested ones too; the call itself when it is none. */
function callsIn(data: string, depth = 0): Hex[] {
  if (!isHex(data)) return [];
  if (!isMulticall(data)) return [data];
  if (depth >= MAX_DEPTH) return [];
  try {
    return callsOf(data).slice(0, MAX_ITEMS).flatMap((c) => callsIn(c, depth + 1));
  } catch {
    return [];
  }
}

/** Whether a call can still be found to pay someone else: one not red, or red only for that; a multicall also when a call in it is red. */
const readable = (d: Decoded): d is Extract<Decoded, { kind: 'contract-call' | 'batch' }> =>
  (d.kind === 'contract-call' && !d.tokenShaped && (!d.redFlag || d.redFlag === 'payee')) || (d.kind === 'batch' && (!d.redFlag || d.redFlag === 'payee'));

/** The same, or one that is not read only because nobody answered another question: what is answered of it still counts (audit A4-J215). */
const answerable = (d: Decoded): d is Extract<Decoded, { kind: 'contract-call' | 'batch' }> => ((d.kind === 'contract-call' || d.kind === 'batch') && !!d.silent) || readable(d);

/**
 * A call (or a multicall, which stays one: its sends still count, and its calls are still listed) read as paying these,
 * besides those it was read to pay: red, each of them named (audit A4-C280). More than MAX_PAYEES: red as one not read.
 * `noCoin`: the coin sent along is not theirs. It stays `silent`: what nobody answered is still to be asked again. So is
 * one whose own answer left `open` whether others receive besides (audit A4-J233). `unread`: how many calls of a multicall
 * are not read besides (unreadIn).
 */
function paying(d: Extract<Decoded, { kind: 'contract-call' | 'batch' }>, list: readonly Payout[], noCoin = false, open = false, unread = d.kind === 'batch' ? d.unread : undefined): Decoded {
  // (Those notRead kept are said again once somebody else is found.)
  const all = merged([...payoutsOf(d.silent && d.payee ? { ...d, redFlag: 'payee' } : d), ...list]);
  const call = d.kind === 'batch' ? { kind: d.kind, to: d.to, value: d.value, selector: d.selector, calls: d.calls } : { kind: d.kind, to: d.to, value: d.value, selector: d.selector };
  if (all.length > MAX_PAYEES) return { ...call, redFlag: 'unreadable' };
  // (That nobody takes a fee is known no more, once somebody receives.)
  const siteFee = d.siteFee?.share ? { siteFee: d.siteFee } : null;
  return { ...call, ...siteFee, redFlag: 'payee', ...(all.length > 1 ? { payee: all[0].payee, payees: all } : all[0]), ...(noCoin || d.noCoin ? { noCoin: true as const } : null), ...(d.silent || open ? { silent: true as const } : null), ...(unread && d.kind === 'batch' ? { unread } : null) };
}

/**
 * Whom a site's call pays if its contract is a vault, or another kind of ASKED_ABI (audit A4-L46), to be asked of the chain before the swipe: everyone
 * that is not `self` nor named already, in a multicall too, also when a call in it is red already (audit A4-C280). null for none, and for
 * a call that is red for something else.
 */
export function payeesToCheck(d: Decoded, tx: TxParams, self: string): PayeeCheck[] | null {
  if (!readable(d) || typeof tx.data !== 'string' || isUniswap(d.to)) return null;
  const named = [self, ...payoutsOf(d).map((x) => x.payee)].map((a) => a.toLowerCase());
  const found = new Map<PayeeCheck['is'], Address[]>();
  let coin = false;
  for (const c of callsIn(tx.data)) {
    const sel = c.slice(0, 10).toLowerCase();
    for (const { is, at } of ASKED.get(sel) ?? []) {
      const payee = addressWord(c, at);
      const list = found.get(is) ?? [];
      if (named.includes(payee.toLowerCase())) continue;
      if (ASKED_COIN.has(sel)) coin = true;
      if (!list.includes(payee)) found.set(is, [...list, payee]);
    }
  }
  // Tokens put on a router, for whoever asks it next: when the contract is one (audit A4-J169).
  if (leftOn(d.to, callsIn(tx.data))?.sure === false) found.set('positionManager', [getAddress(d.to)]);
  const unread = (is: PayeeCheck['is']) => (d.kind === 'batch' ? unreadIn(d.to, tx.data!, self, d.value, { is }) : 0);
  return found.size ? [...found].map(([is, [payee, ...more]]) => ({ payee, is, ...(more.length ? { more } : null), ...(coin ? { coin: true as const } : null), ...(unread(is) ? { unread: unread(is) } : null) })) : null;
}

/** A site's call read with what the chain said (payeesToCheck): red, those receivers shown whole, when it pays `check`'s; as it was read for null; red when nobody answered (audit A4-J174; notRead), and marked so (A4-J179). */
export function withCheckedPayee(d: Decoded, check: PayeeCheck | 'unknown' | null): Decoded {
  if (check === 'unknown') return asNotRead(d, true);
  // Few of these calls take coin: what goes with any other is not the receiver's (audit A4-J05).
  return check && answerable(d) ? paying(d, [check.payee, ...(check.more ?? [])].map((payee) => ({ payee })), d.value > 0n && !check.coin, check.open, check.unread ?? 0) : d;
}

/**
 * The V3 and V4 positions a site's call adds the owner's tokens to, to be asked of the chain before its swipe (audit
 * A3-M1, A4-M4), or null for none: only for a call to Uniswap that is read (withPayee has made it red when it is not),
 * also one that pays someone else besides (audit A4-C280). And those whose tokens it leaves on the contract itself for a
 * moment, at Uniswap and at the exchanges made after it (audit A4-M16).
 */
export function positionsToCheck(d: Decoded, tx: TxParams, self: string): PositionCheck[] | null {
  if (!readable(d) || typeof tx.data !== 'string') return null;
  const u = uniswapPayee(d.to, tx.data, self, d.value);
  const list = u ? (u.kind === 'unread' ? null : u.positions) : liquidityOut(d.to, callsIn(tx.data), self).positions;
  return list?.length ? list : null;
}

/**
 * What the chain says of the positions a call adds to (positionRead): 'mine' when every one is the owner's, 'other'
 * with the owner of one that is not (`more`: the owners of others; `open`: of another it could not say, audit A4-J233),
 * 'unknown' when it could not say (`silent`: no RPC answered). Of those whose tokens were left on the contract: 'mine'
 * when both were sent on from there, 'unknown' when one was not.
 */
export type PositionWord = { kind: 'mine' } | { kind: 'other'; owner: Address; more?: Address[]; open?: true } | { kind: 'unknown'; silent?: true };

/**
 * A site's call read with what the chain said of the positions it adds to (audit A3-M1): the owner's own, as it was
 * read (the yellow sheet of today); anyone else's, red, 「受け取り先があなたではありません」 with that position's
 * owner (who can take out what is added); no answer, red as a call not read. Anything red for something else is left as
 * it was.
 */
export function withPositionOwners(d: Decoded, word: PositionWord): Decoded {
  if (word.kind === 'other') return answerable(d) ? paying(d, [word.owner, ...(word.more ?? [])].map((payee) => ({ payee })), false, word.open) : d;
  return readable(d) && word.kind === 'unknown' ? notRead(d, word.silent) : d;
}

/** Whether a payout is known to go to somebody else, and for nothing: not an address that may be the owner's on another network, a fee's share, or a sale. The sheet has softer words for those, true only when that is all that goes out. */
const toSomeoneElse = (p: Payout): boolean => !p.far && p.fee === undefined && !p.sold;

/**
 * Red as a call the app does not read, to Uniswap or elsewhere: whoever it was read to pay is not all there is to it.
 * `silent`: only because nobody answered. One already known to pay somebody else is then still that, with their address
 * (audit A4-J215): it had become a call that could not be looked into for now, to be tried again. Whoever else it was
 * read to pay (on another network, a fee's share, a sale) is kept, unsaid, for when another answer finds somebody: that
 * one was then shown as the only one (audit A4-J227).
 */
function notRead(d: Extract<Decoded, { kind: 'contract-call' | 'batch' }>, silent = false): Decoded {
  if (silent && payoutsOf(d).some(toSomeoneElse)) return { ...d, silent: true };
  const redFlag = isUniswap(d.to) ? ('router' as const) : ('unreadable' as const);
  if (silent) return { ...d, redFlag, silent: true };
  const call = { to: d.to, value: d.value, selector: d.selector, redFlag };
  return d.kind === 'batch' ? { kind: 'batch', ...call, calls: d.calls } : { kind: 'contract-call', ...call };
}

/** Whether a call, or one of a multicall's, gives a lasting right, or approves an order or a transaction (rights.ts). */
const givesOrApproves = (d: Decoded): boolean =>
  d.kind === 'batch' ? d.calls.some(givesOrApproves) : d.kind === 'contract-call' && (!!d.right || d.redFlag === 'hash' || (d.redFlag === 'order' && !!d.asset));

/** Whether a call lets somebody use a token, or one of a multicall's does. */
const allows = (d: Decoded): boolean => (d.kind === 'batch' ? d.calls.some(allows) : d.kind === 'approve');

/**
 * Such a call read once more, now that the owner's address is known: a right given to the owner is none, and a call to
 * the owner's own address is another matter (asSelfCall). So is a multicall with allowances: what it allows the owner is
 * not added to what it allows others (withAllTogether in decode.ts). Anything else is returned as it was read. (The coin
 * is what was read, as everywhere here, and not what `tx` says.)
 */
const knowingOwner = (d: Decoded, tx: TxParams, self: string): Decoded =>
  givesOrApproves(d) || (d.kind === 'batch' && allows(d)) ? decodeTransaction({ ...tx, ...('value' in d ? { value: d.value } : null) }, 0, self) : d;

/**
 * A site's call read with who it pays (see above): red ('payee', with everyone who receives, and a redeem's shares)
 * when that is not the owner alone, red ('router') for a call to Uniswap the app does not read. A multicall stays one,
 * and is read so also when a call in it is red already (audit A4-C280). A call that acts on another network as the
 * owner: red ('elsewhere', audit A4-M14). A lasting right, or an approval, stays what it is unless it is the owner's own
 * (rights.ts). Anything else, and any other call already red, is returned as it was read.
 * `nfts`: contracts the call names as tokens that the chain says are NFT collections (marketTokensIn, audit A4-J110).
 */
export function withPayee(read: Decoded, tx: TxParams, self: string, nfts?: Beside['nfts']): Decoded {
  const d = knowingOwner(read, tx, self);
  if (!readable(d) || typeof tx.data !== 'string') return d;
  return across(d, tx.data, self) ?? readPayee(d, tx, self, nfts);
}

/** What a site's call to an NFT market names as tokens and as collections (market.ts), in a multicall too; null for any other call. */
export function marketTokensIn(d: Decoded, tx: TxParams): { tokens: Address[]; nfts: Address[] } | null {
  if (!readable(d) || typeof tx.data !== 'string') return null;
  try {
    const all = callsIn(tx.data).flatMap((c) => marketTokens(d.to, c) ?? []);
    return all.length ? { tokens: [...new Set(all.flatMap((x) => x.tokens))], nfts: [...new Set(all.flatMap((x) => x.nfts))] } : null;
  } catch {
    // Not read: withPayee has made it red.
    return null;
  }
}

/** A site's call, not red or red only for who it pays, as one that is not read (`silent`: because no RPC answered). */
export const asNotRead = (d: Decoded, silent = false): Decoded => (readable(d) ? notRead(d, silent) : d);

/**
 * What a call to another network's gateway does there (elsewhere.ts, audit A4-M14); null for any other call. A deposit,
 * the coin sent along arriving at an address there, is the ordinary call it was when that is the owner's own, and red
 * for who receives when it is not. Anything else is done there as the owner, with what they hold there: red, with what
 * it does read as it would be if a site asked for it on that network (one gateway inside another is not followed).
 */
function across(d: Extract<Decoded, { kind: 'contract-call' | 'batch' }>, data: string, self: string): Decoded | null {
  // (The calls of a multicall are its contract's own to a gateway, which then changes who they are from.)
  const c = d.kind === 'contract-call' ? carriedBy(d.to, data, d.value) : undefined;
  if (c === undefined || d.kind !== 'contract-call') return null;
  const mine = (a: string) => a.toLowerCase() === self.toLowerCase();
  // Who gets back what is not used of the coin, and all of it when the call fails there (ZKsync's: its IMailbox.sol, read on 2026-12-25).
  const back = c?.refund && !mine(c.refund) && BigInt(c.refund) !== 0n ? getAddress(c.refund) : null;
  // (Fewer than four bytes call no function: decodeTransaction reads them as a plain send too, audit A4-J59.)
  if (c && c.data.length < 10 && !c.makes && (mine(c.to) || (c.brought !== null && c.value <= c.brought))) {
    const others: Payout[] = [...(mine(c.to) ? [] : [{ payee: getAddress(c.to), takes: [] }]), ...(back ? [{ payee: back }] : [])];
    return others.length ? paying(d, others) : d;
  }
  const tx = c && !c.makes ? { to: c.to, value: c.value, data: c.data } : null;
  const there = { network: networkBehind(d.to), call: tx && readPayee(decodeTransaction(tx, 0, self), tx, self), coin: c && c.value > (c.brought ?? 0n) ? c.value - (c.brought ?? 0n) : 0n, ...(back ? { refund: back } : null) };
  return { kind: d.kind, to: d.to, value: d.value, selector: d.selector, redFlag: 'elsewhere', there };
}

/** 'order' for a call, or a multicall with one, that puts up an order of the owner's own (market.ts); 'unread' for one that cannot be read. */
function putsUp(to: string, data: string, self: string): 'order' | 'unread' | null {
  try {
    return callsIn(data).some((c) => putsUpOrder(to, c, self) || putsUpPunk(c)) ? 'order' : null;
  } catch {
    return 'unread';
  }
}

function readPayee(d: Decoded, tx: TxParams, self: string, nfts?: Beside['nfts']): Decoded {
  if (!readable(d) || typeof tx.data !== 'string') return d;
  const u = uniswapPayee(d.to, tx.data, self, d.value);
  if (u?.kind === 'other') return paying(u.siteFee ? { ...d, siteFee: u.siteFee } : d, (u.payees ?? [u.payee]).map((payee) => ({ payee, ...(u.fee !== undefined ? { fee: u.fee } : null), ...(u.bigFee?.includes(payee) ? { bigFee: true as const } : null) })));
  if (u?.kind === 'unread') return notRead(d);
  if (u) return u.siteFee ? { ...d, siteFee: u.siteFee } : d;
  const puts = putsUp(d.to, tx.data, self);
  if (puts) return puts === 'order' && d.kind === 'contract-call' ? { kind: d.kind, to: d.to, value: d.value, selector: d.selector, redFlag: 'order' } : notRead(d);
  // In a multicall too (audit A3-L3).
  const v = payeesIn(d.to, tx.data, self, d.value, nfts);
  if (!v) return notRead(d);
  // A fee past what a blue sheet may have (D22), or of more than the trade: who gets it is named, as at Uniswap.
  const { fees, told } = namedFees(d.to, callsIn(tx.data), self, d.value);
  const { share, to } = fees;
  const fee = !told ? null : share > FEE_SAID_MAX ? { bigFee: true as const } : !v.list.length ? { fee: share } : null;
  const list = [...v.list, ...(!told || share > FEE_SHARE_MAX ? to : []).map((payee) => ({ payee, ...fee }))];
  const unread = d.kind === 'batch' && (list.length || v.asks) ? unreadIn(d.to, tx.data, self, d.value, { nfts }) : 0;
  const read = told && share ? { ...d, siteFee: fees } : d;
  const all = unread && read.kind === 'batch' ? { ...read, unread } : read;
  // Coin sent along with a function that takes none is not the payee's: said on the sheet (A4-M1, follow-up). Of a
  // multicall's calls none is known to take it, unless it says who gets it: it goes to the contract called (audit A4-J05).
  return list.length ? paying(all, list, d.value > 0n && !v.coin && !TAKE_COIN.has(tx.data.slice(0, 10).toLowerCase())) : all;
}

/** The two functions of a wrapped coin that turn it into the coin and back. */
const WRAPPING = new Set<string>(['function deposit()', 'function withdraw(uint256 amount)'].map((f) => toFunctionSelector(f)));
/**
 * What others take as a fee of what a site asks for (the owner's decision D22 of 2026-12-25: every sheet of a transaction
 * says it), or null where the app cannot tell. None is taken of a send, an allowance or a move, nor where the coin is
 * wrapped or unwrapped; an exchange's call says it itself (uniswapPayee, namedFees). Any other contract does what its own
 * code says, which nobody has read here: never "none" there, nor where who receives a token is called with data besides.
 * Of what a call has another network do (`across`), what is taken there.
 */
export function siteFeeOf(d: Decoded): SiteFee | null {
  const none = noFee();
  if (d.kind === 'send-native' || d.kind === 'send-token' || d.kind === 'approve' || d.kind === 'move') return d.withData ? null : none;
  if (d.kind === 'approve-all') return none;
  if (d.kind === 'contract-call' && d.redFlag === 'elsewhere') {
    // (A call that only has the form of a gateway's goes to a contract that nobody has read: what is known of it is a share
    // that its data says.)
    const fee = d.there?.call ? siteFeeOf(d.there.call) : null;
    return d.there?.network || fee?.share ? fee : null;
  }
  // (One that is not read after all, or red for something else, may have been read to take none. But a share that was read
  // stays one while nobody answers another question about the call: `silent`.)
  if ((d.kind !== 'contract-call' && d.kind !== 'batch') || (d.redFlag && d.redFlag !== 'payee' && !(d.silent && d.siteFee?.share))) return null;
  if (d.siteFee) return d.siteFee;
  if (d.redFlag) return null;
  // (Coin sent along with a multicall goes to its contract, which nobody has read either.)
  if (d.kind === 'batch') return d.value === 0n && d.calls.length && d.calls.every((c) => siteFeeOf(c)?.share === 0n) ? none : null;
  return !d.tokenShaped && heldKey(d.to) === 'wrapped' && WRAPPING.has(d.selector.toLowerCase()) ? none : null;
}
