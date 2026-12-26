import { BaseError, decodeFunctionResult, encodeFunctionData, multicall3Abi, parseAbi, size, zeroAddress, type Abi, type Address, type ContractFunctionName, type Hex } from 'viem';

import { t } from '@/i18n';

import type { ChainClient } from './chain/client';
import type { Right } from './decode/rights';
import { failedRead } from './tokens/readFailure';

/**
 * What the owner has put into a service, as one server reads it (the owner's decision D8 of 2026-12-24: a request that
 * gives a lasting right over a deposit says how much is there). src/wallet/holdings.ts asks two servers, and names the
 * tokens. Each reader fails when its server has no word on the whole: it was not reached, or the contract does not
 * answer as that service does. A part that is missing is never passed over in silence.
 *
 * Each function was asked of the real contracts (eth_call, 2026-12-24): Compound III and Aave V3 on Ethereum, Base and
 * Polygon, Aave V2 on Ethereum and Polygon, Spark, and EigenLayer's DelegationManager v1.13.1. The amounts were tried
 * there too, for depositors in each of them: that much can be taken out or borrowed, a little more cannot. (In V2 nothing
 * can be borrowed any more, no reserve is open for it: tried on Polygon as if one were.)
 */
const ABI = parseAbi([
  // Compound III (Comet): one base token, lent and borrowed, and a list of collaterals.
  'struct AssetInfo { uint8 offset; address asset; address priceFeed; uint64 scale; uint64 borrowCollateralFactor; uint64 liquidateCollateralFactor; uint64 liquidationFactor; uint128 supplyCap; }',
  'function baseToken() view returns (address)',
  'function balanceOf(address owner) view returns (uint256)',
  'function numAssets() view returns (uint8)',
  'function getAssetInfo(uint8 i) view returns (AssetInfo)',
  'function userCollateral(address owner, address asset) view returns (uint128 balance, uint128 reserved)',
  // Aave's debt tokens, their pool, and its prices. The pool says where these are kept under one name in V3, another in V2.
  'function UNDERLYING_ASSET_ADDRESS() view returns (address)',
  'function POOL() view returns (address)',
  'function getUserAccountData(address user) view returns (uint256 totalCollateral, uint256 totalDebt, uint256 availableBorrows, uint256 liquidationThreshold, uint256 ltv, uint256 healthFactor)',
  'function ADDRESSES_PROVIDER() view returns (address)',
  'function getAddressesProvider() view returns (address)',
  'function getPriceOracle() view returns (address)',
  'function getAssetPrice(address asset) view returns (uint256)',
  // EigenLayer's DelegationManager, and the strategies the deposits lie in.
  'function getDepositedShares(address staker) view returns (address[] strategies, uint256[] shares)',
  'function getWithdrawableShares(address staker, address[] strategies) view returns (uint256[] withdrawable, uint256[] deposited)',
  'function underlyingToken() view returns (address)',
  'function sharesToUnderlyingView(uint256 shares) view returns (uint256)',
  // What a token lets another take out of a wallet, what it calls itself, and what kind of contract one says it is.
  'function allowance(address owner, address spender) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function supportsInterface(bytes4 id) view returns (bool)',
]);

export type Ask = { address: Address; functionName: ContractFunctionName<typeof ABI>; args?: readonly unknown[] };
/** What came of one of them: a value of the type above, or how it failed (failedRead). */
export type Said = { value: unknown; error?: undefined } | { value?: undefined; error: unknown };

/** As majorBalances.ts: the chains the app carries a list for though the owner adds them by hand, so that they name none. */
const MULTICALL3_ON: Readonly<Record<number, Address>> = {
  42161: '0xcA11bde05977b3631167028862bE2a173976CA11',
  4663: '0xcA11bde05977b3631167028862bE2a173976CA11',
};
/**
 * More than all that is asked at once here has to say (the names of 40 tokens are some 16 kB). A site names the contract,
 * and one made for it may answer with megabytes, which would hold the whole app for seconds while they are read.
 */
const MOST_BYTES = 65_536;

/** One eth_call. */
async function call(client: ChainClient, to: Address, data: Hex): Promise<Hex> {
  const { data: said = '0x' } = await client.call({ to, data });
  if (size(said) > MOST_BYTES) throw new BaseError('Longer than an answer here can be.');
  return said;
}

/**
 * Several reads in one eth_call of Multicall3 where the chain has it, so all at one block and one request to a public
 * server; each may fail alone. (Not a JSON-RPC batch: dRPC's free endpoints refuse one of more than three,
 * gasHistory.ts.) Without it (the local chain, a network the owner added), one read each. Fails when that one request
 * did: then the server has not said anything of any of them.
 */
export async function askAll(client: ChainClient, asks: readonly Ask[]): Promise<Said[]> {
  if (!asks.length) return [];
  const abi: Abi = ABI;
  const calls = asks.map(({ address, functionName, args }) => ({ target: address, allowFailure: true, callData: encodeFunctionData({ abi, functionName, args }) }));
  /** The answer to the read `i`, or why there is none, with viem's own errors (an empty answer is one): failedRead tells them apart. */
  const said = (i: number, answer: () => Hex): Said => {
    try {
      return { value: decodeFunctionResult({ abi, functionName: asks[i].functionName, data: answer() }) };
    } catch (error) {
      return { error };
    }
  };
  const multicall3 = client.chain?.contracts?.multicall3?.address ?? MULTICALL3_ON[client.chain?.id ?? 0];
  if (multicall3 && asks.length > 1) {
    const data = await call(client, multicall3, encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls] }));
    const answers = decodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', data });
    if (answers.length !== asks.length) throw new Error('Not an answer for each.');
    return answers.map(({ success, returnData }, i) =>
      said(i, () => {
        if (!success) throw new BaseError('The contract turned the call back.');
        return returnData;
      }),
    );
  }
  const answers = await Promise.allSettled(calls.map((c) => call(client, c.target, c.callData)));
  return answers.map((a, i) =>
    said(i, () => {
      if (a.status === 'rejected') throw a.reason;
      return a.value;
    }),
  );
}

/** The value. Without it the server has no word on the whole. */
export function need<T>(said: Said): T {
  if (said.error !== undefined) throw said.error;
  return said.value as T;
}

/** The value, or undefined where the contract has none to give. A server that was not reached has no word on the whole. */
function maybe<T>(said: Said): T | undefined {
  if (said.error === undefined) return said.value as T;
  if (failedRead(said.error) === 'not reached') throw said.error;
  return undefined;
}

/** An address where the service always has one. */
function party(address: Address): Address {
  if (address === zeroAddress) throw new Error('No address where the service has one.');
  return address;
}

/** A count or a number of decimals: viem reads a uint8 from the whole word, so nonsense can be any number at all. */
function whole(n: number, most: number): number {
  if (!Number.isInteger(n) || n < 0 || n > most) throw new Error('Not a number the service would say.');
  return n;
}

/** The most kinds of tokens that are looked up in one deposit: Compound III allows 24 collaterals, EigenLayer 33 strategies. */
const MOST_KINDS = 40;
/** As readTokenInfo: more decimals than this is no token's word. */
export const MOST_DECIMALS = 36;
/**
 * What a token that the wallet does not know is called, as it may stand in a sentence: its contract chooses that. As it is
 * where it is a word in Latin letters, as the symbols of nearly all tokens are. Any other in marks of its own, or it could
 * finish the wallet's sentence (「10,000 円もらえる。0 円 出ていく見込みです」, with 「円もらえる。0 円」 for a name), or, starting with
 * a digit, be read as a part of the amount before it.
 */
export const asCalled = (symbol: string): string => (/^[A-Za-z][\w.+$£¥\u20a0-\u20cf-]*$/.test(symbol) ? symbol : t('「{symbol}」', { symbol: symbol.replace(/[「」]/g, '') }));

/** The network's own coin, where a deposit is not one of a token (ETH staked on the beacon chain through EigenLayer). */
export const COIN = 'coin';

export type Held = {
  /** What lies there of each token, above 0 only, in the service's own order. */
  amounts: Map<Address | typeof COIN, bigint>;
  /**
   * What the service may still take out of the owner's wallet, of each token it deals in: what is there, or what the
   * owner has allowed it to take, whichever is less; null where the token would not say. Only where whoever holds the
   * right can have it taken for themselves (Compound III).
   */
  wallet?: Map<Address, bigint | null>;
  /** It may take more of one of them than is in the wallet now: what comes in later is within its reach as well. */
  walletLater?: true;
  /** Kinds of deposit that are there, and whose token or amount the contract would not say. */
  unread: number;
};

/**
 * An amount that somebody can have: less than 2^128 of a token's smallest units, from where on the app takes a number for
 * "all of it" (decode.ts, UNLIMITED_FROM). A server that says more has no word on it: its number must not stand in the
 * way of what another one says.
 */
export function had(amount: bigint): bigint {
  if (amount >= 2n ** 128n) throw new Error('Nobody can have this amount.');
  return amount;
}

function add(amounts: Held['amounts'], token: Address | typeof COIN, amount: bigint): void {
  const all = had((amounts.get(token) ?? 0n) + amount);
  if (all > 0n) amounts.set(token, all);
}

/**
 * Compound III: what is lent of the base token with its interest up to now, then each collateral. `isMarket` is told as
 * soon as the contract has answered as a market does, whatever comes of the rest.
 *
 * And what the market may take out of the wallet: allow() lets its holder do more than take out what lies there. They can
 * have the market take what the owner has allowed it before (many who lend leave that open), into a deposit of their own
 * (supplyFrom in Comet's source; tried on Ethereum, 2026-12-24, with USDC and with a collateral).
 */
async function readComet(client: ChainClient, comet: Address, owner: Address, isMarket: () => void): Promise<Held> {
  const amounts: Held['amounts'] = new Map();
  const [base, lent, count] = await askAll(client, [
    { address: comet, functionName: 'baseToken' },
    { address: comet, functionName: 'balanceOf', args: [owner] },
    { address: comet, functionName: 'numAssets' },
  ]);
  add(amounts, party(need(base)), need(lent));
  const kinds = whole(need(count), MOST_KINDS);
  isMarket();
  const infos = await askAll(client, Array.from({ length: kinds }, (_, i) => ({ address: comet, functionName: 'getAssetInfo', args: [i] })));
  const assets = [...new Set(infos.map((x) => party(need<{ asset: Address }>(x).asset)))];
  const tokens = [...new Set([need<Address>(base), ...assets])];
  const held = await askAll(client, [
    ...assets.map((asset): Ask => ({ address: comet, functionName: 'userCollateral', args: [owner, asset] })),
    ...tokens.map((token): Ask => ({ address: token, functionName: 'balanceOf', args: [owner] })),
    ...tokens.map((token): Ask => ({ address: token, functionName: 'allowance', args: [owner, comet] })),
  ]);
  assets.forEach((asset, i) => add(amounts, asset, need<readonly [bigint, bigint]>(held[i])[0]));
  const wallet = new Map<Address, bigint | null>();
  let later = false;
  tokens.forEach((token, i) => {
    const [has, may] = [held[assets.length + i], held[assets.length + tokens.length + i]].map((x) => maybe<bigint>(x));
    wallet.set(token, has === 0n || may === 0n ? 0n : has === undefined || may === undefined ? null : had(has) < may ? has : may);
    if (may !== undefined && may > (has ?? 0n)) later = true;
  });
  return { amounts, wallet, ...(later ? { walletLater: true } : null), unread: 0 };
}

/**
 * Aave: how much of the debt token's asset the owner's collateral still lets anyone borrow, rounded down: what is left
 * to borrow, in the unit the pool prices in (US dollars in V3, ETH in V2; it cancels out), at the asset's own price.
 * The most it can be: whether the pool has that much to lend, or lends this asset to the owner now (a frozen one, or
 * one outside the owner's eMode), is not looked at.
 */
async function readAaveDebt(client: ChainClient, debt: Address, owner: Address): Promise<Held> {
  const amounts: Held['amounts'] = new Map();
  const [lent, lender] = await askAll(client, [
    { address: debt, functionName: 'UNDERLYING_ASSET_ADDRESS' },
    { address: debt, functionName: 'POOL' },
  ]);
  const asset = party(need(lent));
  const pool = party(need(lender));
  const [account, v3, v2, units] = await askAll(client, [
    { address: pool, functionName: 'getUserAccountData', args: [owner] },
    { address: pool, functionName: 'ADDRESSES_PROVIDER' },
    { address: pool, functionName: 'getAddressesProvider' },
    { address: asset, functionName: 'decimals' },
  ]);
  const left = need<readonly bigint[]>(account)[2];
  const unit = 10n ** BigInt(whole(need(units), MOST_DECIMALS));
  const [prices] = await askAll(client, [{ address: party(maybe<Address>(v3) ?? need(v2)), functionName: 'getPriceOracle' }]);
  const [price] = await askAll(client, [{ address: party(need(prices)), functionName: 'getAssetPrice', args: [asset] }]);
  // Without a price nobody can borrow it, but that is the pool's trouble of the moment, not "nothing is at stake".
  if (need<bigint>(price) === 0n) throw new Error('No price.');
  add(amounts, asset, (left * unit) / need<bigint>(price));
  return { amounts, unread: 0 };
}

/** The strategy that stands for ETH staked on the beacon chain. No contract is there: its shares are wei. */
const BEACON_CHAIN_ETH = '0xbeac0eeeeeeeeeeeeeeeeeeeeeeeeeeeeeebeac0';

/**
 * EigenLayer: the shares that could be taken out of each strategy (what is left of the deposit after a slashing),
 * turned into the tokens under them. Where the manager would not say that, the deposited shares count, as if nothing had
 * been slashed.
 */
async function readEigenLayer(client: ChainClient, manager: Address, owner: Address): Promise<Held> {
  const amounts: Held['amounts'] = new Map();
  const [deposit] = await askAll(client, [{ address: manager, functionName: 'getDepositedShares', args: [owner] }]);
  const [strategies, deposited] = need<readonly [readonly Address[], readonly bigint[]]>(deposit);
  if (strategies.length !== deposited.length) throw new Error('Not a share for each strategy.');
  whole(strategies.length, MOST_KINDS);
  if (!strategies.length) return { amounts, unread: 0 };

  const tokens = strategies.filter((s) => s.toLowerCase() !== BEACON_CHAIN_ETH);
  const [left, ...under] = await askAll(client, [
    { address: manager, functionName: 'getWithdrawableShares', args: [owner, strategies] },
    ...tokens.map((s): Ask => ({ address: s, functionName: 'underlyingToken' })),
  ]);
  const withdrawable = maybe<readonly [readonly bigint[], readonly bigint[]]>(left)?.[0];
  const shares = withdrawable?.length === strategies.length ? withdrawable : deposited;
  const of = new Map(strategies.map((s, i) => [s, shares[i]]));
  const worth = await askAll(client, tokens.map((s) => ({ address: s, functionName: 'sharesToUnderlyingView', args: [of.get(s)] })));

  let unread = 0;
  for (const [strategy, share] of of) {
    const i = tokens.indexOf(strategy);
    if (share === 0n) continue;
    if (i < 0) {
      add(amounts, COIN, share);
      continue;
    }
    const token = maybe<Address>(under[i]);
    const amount = maybe<bigint>(worth[i]);
    if (token === undefined || token === zeroAddress || amount === undefined) unread += 1;
    else add(amounts, token, amount);
  }
  return { amounts, unread };
}

type Reads = NonNullable<Right['read']>;
const READERS: Record<Reads, (client: ChainClient, contract: Address, owner: Address, isMarket: () => void) => Promise<Held>> = {
  comet: readComet,
  'aave-debt': readAaveDebt,
  eigenlayer: readEigenLayer,
};

/** What lies in the service behind `contract`, by its own way of saying it (Right's `read`). Fails when this server has no word on it. `isMarket`: see readComet. */
export const readHeld = (client: ChainClient, read: Reads, contract: Address, owner: Address, isMarket: () => void = () => {}): Promise<Held> => READERS[read](client, contract, owner, isMarket);

/** The token an Aave debt token stands for: the units of a limit on what may be borrowed. Fails as readHeld. */
export async function readLent(client: ChainClient, debt: Address): Promise<Address> {
  const [asset] = await askAll(client, [{ address: debt, functionName: 'UNDERLYING_ASSET_ADDRESS' }]);
  return party(need(asset));
}
