/**
 * Test helper: contracts as a server reads them (eth_call), for fakeRpc.ts. Each is a table by function name: the value
 * the function returns, or a function of its arguments that gives it. `REVERTS` turns the call back, as a function that
 * is not in the table does; `raw` answers with bytes of the test's own; an address that is not there answers nothing
 * (0x), as one without code. Multicall3's aggregate3 is opened, and each call in it answered alone, as on the chain.
 */
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, parseAbi, type Abi, type Address, type Hex } from 'viem';

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const REVERTS = Symbol('reverts');
export const raw = (data: Hex) => ({ raw: data });

/** By address (in any case), then by function name. */
export type Contracts = Record<string, Record<string, unknown>>;
type Answer = { success: boolean; returnData: Hex };
type Call = { to: Address; data: Hex };

const TURNED_BACK: Answer = { success: false, returnData: '0x' };

/** An eth_call handler over `contracts`, whose functions are those of `abi`. `asked` is told of every call that reaches one. */
export function contractCalls(abi: Abi, contracts: Contracts, asked: (to: string, functionName: string) => void = () => {}) {
  const table = new Map(Object.entries(contracts).map(([a, c]) => [a.toLowerCase(), c]));
  const one = ({ to, data }: Call): Answer => {
    const contract = table.get(to.toLowerCase());
    if (!contract) return { success: true, returnData: '0x' };
    let functionName: string;
    let args: readonly unknown[];
    try {
      const read = decodeFunctionData({ abi, data });
      functionName = read.functionName;
      args = read.args ?? [];
    } catch {
      return TURNED_BACK;
    }
    asked(to, functionName);
    if (!(functionName in contract)) return TURNED_BACK;
    const entry = contract[functionName];
    const value = typeof entry === 'function' ? (entry as (...a: readonly unknown[]) => unknown)(...args) : entry;
    if (value === REVERTS) return TURNED_BACK;
    if (value && typeof value === 'object' && 'raw' in value) return { success: true, returnData: (value as { raw: Hex }).raw };
    return { success: true, returnData: encodeFunctionResult({ abi, functionName, result: value } as Parameters<typeof encodeFunctionResult>[0]) };
  };
  return (params: unknown[]): { result: Hex } | { error: { code: number; message: string; data: Hex } } => {
    const call = params[0] as Call;
    if (call.to.toLowerCase() === MULTICALL3.toLowerCase()) {
      const { args } = decodeFunctionData({ abi: multicall3Abi, data: call.data });
      const calls = args[0] as readonly { target: Address; callData: Hex }[];
      return { result: encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: calls.map((c) => one({ to: c.target, data: c.callData })) }) };
    }
    const { success, returnData } = one(call);
    return success ? { result: returnData } : { error: { code: 3, message: 'execution reverted', data: returnData } };
  };
}

/**
 * The services whose deposits src/core/deposits.ts reads, their functions as the real contracts have them (each answered
 * on the chain on 2026-12-24). Written down apart from that file's own list.
 */
export const servicesAbi = parseAbi([
  'function baseToken() view returns (address)',
  'function balanceOf(address account) view returns (uint256)',
  'function numAssets() view returns (uint8)',
  'function getAssetInfo(uint8 i) view returns ((uint8 offset, address asset, address priceFeed, uint64 scale, uint64 borrowCollateralFactor, uint64 liquidateCollateralFactor, uint64 liquidationFactor, uint128 supplyCap))',
  'function userCollateral(address account, address asset) view returns (uint128, uint128)',
  'function UNDERLYING_ASSET_ADDRESS() view returns (address)',
  'function POOL() view returns (address)',
  'function getUserAccountData(address user) view returns (uint256, uint256, uint256, uint256, uint256, uint256)',
  'function ADDRESSES_PROVIDER() view returns (address)',
  'function getAddressesProvider() view returns (address)',
  'function getPriceOracle() view returns (address)',
  'function getAssetPrice(address asset) view returns (uint256)',
  'function getDepositedShares(address staker) view returns (address[], uint256[])',
  'function getWithdrawableShares(address staker, address[] strategies) view returns (uint256[], uint256[])',
  'function underlyingToken() view returns (address)',
  'function sharesToUnderlyingView(uint256 shares) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function supportsInterface(bytes4 id) view returns (bool)',
]);

/** A throwaway address of digits only: `kind` tells what it stands for in a test, `n` which one. */
export const address = (kind: number, n = 1) => `0x${kind}${String(n).padStart(39, '0')}` as Address;

/** What `owner` has, 0 for anyone else: so a test sees whose holdings were asked for. */
export const only = <T,>(owner: Address, theirs: T, others: T) => (who: unknown) => (who === owner ? theirs : others);

/** A token's word on a wallet: `owner` has `has` of it there, and has allowed `spender` to take `may`. Nobody else has or allows any. */
export const inWallet = (owner: Address, spender: Address, has: bigint, may: bigint) => ({
  balanceOf: only(owner, has, 0n),
  allowance: (who: unknown, by: unknown) => (who === owner && by === spender ? may : 0n),
});

/** A market of Compound III in which `owner` has lent `lent` of `base` and laid `collaterals` down. */
export const cometOf = (owner: Address, base: Address, lent: bigint, collaterals: readonly (readonly [Address, bigint])[]) => ({
  baseToken: base,
  balanceOf: only(owner, lent, 0n),
  numAssets: collaterals.length,
  getAssetInfo: (i: unknown) => ({ offset: i, asset: collaterals[i as number][0], priceFeed: address(9, 9), scale: 10n ** 18n, borrowCollateralFactor: 8n * 10n ** 17n, liquidateCollateralFactor: 85n * 10n ** 16n, liquidationFactor: 95n * 10n ** 16n, supplyCap: 10n ** 27n }),
  userCollateral: (who: unknown, asset: unknown) => [who === owner ? collaterals.find(([a]) => a === asset)![1] : 0n, 0n],
});

/** An Aave pool with its debt token of `asset`, on whose prices `left` (in the pool's unit) could still be borrowed by `owner`. */
export const aaveOf = (owner: Address, debt: Address, asset: Address, { left, price, decimals = 18, v2 = false }: { left: bigint; price: bigint; decimals?: number; v2?: boolean }): Contracts => ({
  [debt]: { UNDERLYING_ASSET_ADDRESS: asset, POOL: address(8, 1) },
  [address(8, 1)]: { getUserAccountData: only(owner, [left * 2n, 0n, left, 8_300n, 8_000n, 2n ** 256n - 1n], [0n, 0n, 0n, 0n, 0n, 2n ** 256n - 1n]), [v2 ? 'getAddressesProvider' : 'ADDRESSES_PROVIDER']: address(8, 2) },
  [address(8, 2)]: { getPriceOracle: address(8, 3) },
  [address(8, 3)]: { getAssetPrice: (a: unknown) => (a === asset ? price : 0n) },
  [asset]: { decimals },
});

/** Where EigenLayer keeps ETH staked on the beacon chain. */
export const BEACON_STRATEGY = '0xbeaC0eeEeeeeEEeEeEEEEeeEEeEeeeEeeEEBEaC0' as Address;

/** EigenLayer's manager and strategies: `owner` has a deposit in each, of which `left` can be withdrawn; a share is worth `worth` / 1000 of its token. */
export const eigenOf = (owner: Address, manager: Address, deposits: readonly { strategy: Address; token?: Address; deposited: bigint; left?: bigint; worth?: bigint }[]): Contracts => ({
  [manager]: {
    getDepositedShares: only(owner, [deposits.map((d) => d.strategy), deposits.map((d) => d.deposited)], [[], []]),
    getWithdrawableShares: (who: unknown, strategies: unknown) => {
      const of = (strategies as Address[]).map((s) => deposits.find((d) => d.strategy === s)!);
      return [of.map((d) => (who === owner ? (d.left ?? d.deposited) : 0n)), of.map((d) => (who === owner ? d.deposited : 0n))];
    },
  },
  ...Object.fromEntries(
    deposits.filter((d) => d.token).map((d) => [d.strategy, { underlyingToken: d.token, sharesToUnderlyingView: (shares: unknown) => ((shares as bigint) * (d.worth ?? 1_000n)) / 1_000n }]),
  ),
});
