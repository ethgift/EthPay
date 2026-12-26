/**
 * The owner's decision D8 of 2026-12-24 (every request sheet says the amount it touches): what one server reads of a
 * deposit in Compound III, of what an Aave debt token still lets anyone borrow, and of a deposit in EigenLayer. The real
 * client over a played fetch: nothing is asked outside.
 */
import { decodeFunctionData, encodeFunctionData, multicall3Abi, toFunctionSelector, zeroAddress, type Address, type Hex } from 'viem';

import { createChainClient } from '@/core/chain/client';
import { customNetwork, NETWORKS, type Network } from '@/core/chain/networks';
import { aaveOf, address, BEACON_STRATEGY, cometOf, contractCalls, eigenOf, inWallet, MULTICALL3, raw, REVERTS, servicesAbi, type Contracts } from '@/test/fakeContracts';
import { fakeFetch, fakeRpc } from '@/test/fakeRpc';

import { askAll, COIN, readHeld, readLent } from '../deposits';

// Public development addresses (Hardhat/Foundry): nothing is sent anywhere.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const SERVICE = address(1);
const [USDC, WETH, WBTC, STETH] = [address(2, 1), address(2, 2), address(2, 3), address(2, 4)];

let net: { restore(): void } | null = null;
afterEach(() => {
  net?.restore();
  net = null;
});

const added = (chainId: number) => customNetwork({ chainId, name: 'Added', rpc: 'https://rpc.added.example', symbol: 'ETH' });

/**
 * A client on one server that has these contracts; it `stops` after so many requests (nothing is reached from then on),
 * or has no time for one function of theirs (`busy`: over its limit, which says nothing of the contract).
 */
function on(contracts: Contracts, { network = NETWORKS.ethereum, stops = Infinity, busy }: { network?: Network; stops?: number; busy?: string } = {}) {
  const asked: { requests: number; to: Set<string>; functions: string[] } = { requests: 0, to: new Set(), functions: [] };
  const rpc = fakeRpc();
  const call = contractCalls(servicesAbi, contracts, (_to, name) => asked.functions.push(name));
  rpc.handlers.eth_call = (params) => {
    asked.requests += 1;
    const { to, data } = params[0] as { to: string; data: string };
    asked.to.add(to.toLowerCase());
    if (busy && data.startsWith(toFunctionSelector(busy))) return { error: { code: -32005, message: 'limit exceeded' } };
    return asked.requests > stops ? { httpStatus: 503 } : call(params);
  };
  net?.restore();
  net = fakeFetch(() => rpc);
  return { client: createChainClient(network), asked, rpc };
}

const amounts = async (held: Promise<{ amounts: Map<unknown, bigint> }>) => [...(await held).amounts];

describe('Compound III', () => {
  const market = { [SERVICE]: cometOf(ME, USDC, 52_592_228_256n, [[WBTC, 30_616_697n], [address(2, 9), 0n], [WETH, 3_200_000_000_000_000_000n]]) };

  it('reads what is lent and every collateral that is there, in the order of the market', async () => {
    const { client, asked } = on(market);
    const held = await readHeld(client, 'comet', SERVICE, ME);
    expect([...held.amounts]).toEqual([[USDC, 52_592_228_256n], [WBTC, 30_616_697n], [WETH, 3_200_000_000_000_000_000n]]);
    expect(held.unread).toBe(0);
    // One request a round, whatever the number of collaterals.
    expect(asked.requests).toBe(3);
    expect([...asked.to]).toEqual([MULTICALL3.toLowerCase()]);
  });

  it('is empty for one who has nothing there', async () => {
    const { client } = on(market);
    expect((await readHeld(client, 'comet', SERVICE, address(7))).amounts.size).toBe(0);
  });

  it('counts a collateral that is listed twice once, and one that is the base token as well besides what is lent', async () => {
    const { client } = on({ [SERVICE]: cometOf(ME, USDC, 5n, [[WETH, 3n], [WETH, 3n], [USDC, 2n]]) });
    expect(await amounts(readHeld(client, 'comet', SERVICE, ME))).toEqual([[USDC, 7n], [WETH, 3n]]);
  });

  it('reads what the market may still take out of the wallet as well: the holder of the right can have it taken (supplyFrom)', async () => {
    const wallet = { [USDC]: inWallet(ME, SERVICE, 1_000n, 2n ** 256n - 1n), [WBTC]: inWallet(ME, SERVICE, 9n, 4n), [address(2, 9)]: inWallet(ME, SERVICE, 5n, 0n), [WETH]: inWallet(ME, SERVICE, 0n, 7n) };
    const { client, asked } = on({ ...market, ...wallet });
    const held = await readHeld(client, 'comet', SERVICE, ME);
    // What is there or what is allowed, whichever is less.
    expect([...held.wallet!]).toEqual([[USDC, 1_000n], [WBTC, 4n], [address(2, 9), 0n], [WETH, 0n]]);
    // It is not mixed with the deposit, and costs no request more.
    expect([...held.amounts]).toEqual([[USDC, 52_592_228_256n], [WBTC, 30_616_697n], [WETH, 3_200_000_000_000_000_000n]]);
    expect(asked.requests).toBe(3);
  });

  it('says when the market may take more than is in the wallet now: what comes in later is within its reach as well', async () => {
    const later = async (has: bigint, may: bigint) => (await readHeld(on({ ...market, [WETH]: inWallet(ME, SERVICE, has, may) }).client, 'comet', SERVICE, ME)).walletLater;
    expect(await later(0n, 2n ** 256n - 1n)).toBe(true);
    expect(await later(5n, 6n)).toBe(true);
    // All that it may take is there now, or it may take nothing.
    expect(await later(5n, 5n)).toBeUndefined();
    expect(await later(5n, 0n)).toBeUndefined();
  });

  it('a token that will not say how much of the wallet can be taken is told apart from none, and hides no deposit', async () => {
    const { client } = on({ ...market, [USDC]: { balanceOf: 5n, allowance: REVERTS }, [WBTC]: { balanceOf: REVERTS, allowance: 5n }, [address(2, 9)]: { balanceOf: 0n, allowance: REVERTS }, [WETH]: { balanceOf: REVERTS, allowance: 0n } });
    const held = await readHeld(client, 'comet', SERVICE, ME);
    expect([...held.wallet!]).toEqual([[USDC, null], [WBTC, null], [address(2, 9), 0n], [WETH, 0n]]);
    expect(held.amounts.size).toBe(3);
  });

  it('has no word when a part of it cannot be read: never the rest as if it were all', async () => {
    const comet = market[SERVICE];
    const without = (broken: Record<string, unknown>) => readHeld(on({ [SERVICE]: { ...comet, ...broken } }).client, 'comet', SERVICE, ME);
    await expect(without({ userCollateral: (who: unknown, asset: unknown) => (asset === WETH ? REVERTS : comet.userCollateral(who, asset)) })).rejects.toThrow();
    await expect(without({ getAssetInfo: (i: unknown) => (i === 2 ? REVERTS : comet.getAssetInfo(i)) })).rejects.toThrow();
    await expect(without({ balanceOf: REVERTS })).rejects.toThrow();
    // The server stops answering after the first round, or after the second.
    for (const stops of [1, 2]) await expect(readHeld(on(market, { stops }).client, 'comet', SERVICE, ME)).rejects.toThrow();
  });

  it('has no word on a contract that is not what it says', async () => {
    const says = (contract: Record<string, unknown>) => readHeld(on({ [SERVICE]: contract }).client, 'comet', SERVICE, ME);
    const comet = market[SERVICE];
    // 200 collaterals; a count larger than any uint8; an asset or a base token at no address; words that are no answer.
    await expect(says(cometOf(ME, USDC, 1n, Array.from({ length: 200 }, (_, i) => [address(3, i + 1), 1n] as const)))).rejects.toThrow();
    await expect(says({ ...comet, numAssets: raw(`0x${'ff'.repeat(32)}`) })).rejects.toThrow();
    await expect(says(cometOf(ME, USDC, 1n, [[zeroAddress, 1n]]))).rejects.toThrow();
    await expect(says({ ...comet, baseToken: zeroAddress })).rejects.toThrow();
    await expect(says({ ...comet, getAssetInfo: raw('0x1234') })).rejects.toThrow();
    // A token, a wallet without code, a contract that turns every call back.
    await expect(says({ balanceOf: 5n, symbol: 'USDC', decimals: 6 })).rejects.toThrow();
    await expect(readHeld(on({}).client, 'comet', SERVICE, ME)).rejects.toThrow();
    await expect(says({})).rejects.toThrow();
  });
});

describe('Aave', () => {
  it('turns what is left to borrow into the asset, rounded down', async () => {
    // 2,500 dollars left (8 decimals); one USDC at 0.99980021 dollars: 2,500.49957481…
    const { client, asked } = on(aaveOf(ME, SERVICE, USDC, { left: 250_000_000_000n, price: 99_980_021n, decimals: 6 }));
    expect(await amounts(readHeld(client, 'aave-debt', SERVICE, ME))).toEqual([[USDC, 2_500_499_574n]]);
    expect(asked.requests).toBe(4);
  });

  it('reads a pool of V2 as well: its own name for where the prices are, and ETH as the unit', async () => {
    // 1 ETH left; one USDC at 0.00025 ETH: 4,000 USDC.
    const { client } = on(aaveOf(ME, SERVICE, USDC, { left: 10n ** 18n, price: 250_000_000_000_000n, decimals: 6, v2: true }));
    expect(await amounts(readHeld(client, 'aave-debt', SERVICE, ME))).toEqual([[USDC, 4_000_000_000n]]);
  });

  it('is empty for one with nothing laid down, and for less than the smallest unit', async () => {
    expect(await amounts(readHeld(on(aaveOf(ME, SERVICE, USDC, { left: 5n, price: 1n })).client, 'aave-debt', SERVICE, address(7)))).toEqual([]);
    expect(await amounts(readHeld(on(aaveOf(ME, SERVICE, WBTC, { left: 1n, price: 10n ** 13n, decimals: 8 })).client, 'aave-debt', SERVICE, ME))).toEqual([]);
  });

  it('has no word without a price, or on an asset with more decimals than a token has', async () => {
    await expect(readHeld(on(aaveOf(ME, SERVICE, USDC, { left: 5n, price: 0n })).client, 'aave-debt', SERVICE, ME)).rejects.toThrow();
    await expect(readHeld(on(aaveOf(ME, SERVICE, USDC, { left: 5n, price: 1n, decimals: 77 })).client, 'aave-debt', SERVICE, ME)).rejects.toThrow();
  });

  it('has no word on an amount that nobody can have (2^128 and more): 75 digits here, and one that is just too much', async () => {
    const left = 2n ** 128n - 1n;
    const said = (decimals: number, more = 0n) => readHeld(on(aaveOf(ME, SERVICE, USDC, { left: left + more, price: 1n, decimals })).client, 'aave-debt', SERVICE, ME);
    expect(await amounts(said(0))).toEqual([[USDC, left]]);
    await expect(said(36)).rejects.toThrow('Nobody can have this amount.');
    await expect(said(0, 1n)).rejects.toThrow('Nobody can have this amount.');
  });

  it('has no word when the server stops at any round, or the contract is no debt token', async () => {
    const aave = aaveOf(ME, SERVICE, USDC, { left: 5n, price: 1n });
    for (const stops of [0, 1, 2, 3]) await expect(readHeld(on(aave, { stops }).client, 'aave-debt', SERVICE, ME)).rejects.toThrow();
    await expect(readHeld(on({ [SERVICE]: { balanceOf: 5n } }).client, 'aave-debt', SERVICE, ME)).rejects.toThrow();
  });

  it('readLent: the token a debt token lends; fails where there is none', async () => {
    expect(await readLent(on(aaveOf(ME, SERVICE, USDC, { left: 5n, price: 1n })).client, SERVICE)).toBe(USDC);
    await expect(readLent(on({ [SERVICE]: { UNDERLYING_ASSET_ADDRESS: zeroAddress } }).client, SERVICE)).rejects.toThrow();
    await expect(readLent(on({}).client, SERVICE)).rejects.toThrow();
  });
});

describe('EigenLayer', () => {
  const [A, B] = [address(4, 1), address(4, 2)];

  it('reads what can still be withdrawn, in the tokens under the strategies, and the ETH on the beacon chain as the coin', async () => {
    const { client, asked } = on(
      eigenOf(ME, SERVICE, [
        { strategy: A, token: STETH, deposited: 4_000n, left: 2_000n, worth: 1_250n },
        { strategy: BEACON_STRATEGY, deposited: 32n * 10n ** 18n },
      ]),
    );
    const held = await readHeld(client, 'eigenlayer', SERVICE, ME);
    expect([...held.amounts]).toEqual([[STETH, 2_500n], [COIN, 32n * 10n ** 18n]]);
    expect(held.unread).toBe(0);
    expect(asked.requests).toBe(3);
  });

  it('adds up two strategies over one token, and leaves out one that was slashed to nothing, whatever it says', async () => {
    const held = await readHeld(on(eigenOf(ME, SERVICE, [{ strategy: A, token: STETH, deposited: 5n }, { strategy: B, token: STETH, deposited: 6n }, { strategy: address(4, 3), deposited: 7n, left: 0n }])).client, 'eigenlayer', SERVICE, ME);
    expect([...held.amounts]).toEqual([[STETH, 11n]]);
    expect(held.unread).toBe(0);
  });

  it('counts a strategy whose token or amount it would not say', async () => {
    const eigen = eigenOf(ME, SERVICE, [{ strategy: A, token: STETH, deposited: 5n }, { strategy: B, token: WETH, deposited: 6n }]);
    for (const broken of [{ ...eigen[B], underlyingToken: REVERTS }, { ...eigen[B], sharesToUnderlyingView: REVERTS }, { ...eigen[B], underlyingToken: zeroAddress }]) {
      const held = await readHeld(on({ ...eigen, [B]: broken }).client, 'eigenlayer', SERVICE, ME);
      expect([...held.amounts]).toEqual([[STETH, 5n]]);
      expect(held.unread).toBe(1);
    }
  });

  it('goes by the deposited shares where the manager has no word on withdrawable ones', async () => {
    const eigen = eigenOf(ME, SERVICE, [{ strategy: A, token: STETH, deposited: 5n, left: 1n }]);
    const { getDepositedShares } = eigen[SERVICE];
    expect(await amounts(readHeld(on({ ...eigen, [SERVICE]: { getDepositedShares } }).client, 'eigenlayer', SERVICE, ME))).toEqual([[STETH, 5n]]);
    expect(await amounts(readHeld(on({ ...eigen, [SERVICE]: { getDepositedShares, getWithdrawableShares: [[], []] } }).client, 'eigenlayer', SERVICE, ME))).toEqual([[STETH, 5n]]);
  });

  it('is empty for one who has nothing there, with one request', async () => {
    const { client, asked } = on(eigenOf(ME, SERVICE, [{ strategy: A, token: STETH, deposited: 5n }]));
    const held = await readHeld(client, 'eigenlayer', SERVICE, address(7));
    expect(held).toEqual({ amounts: new Map(), unread: 0 });
    expect(asked.requests).toBe(1);
  });

  it('has no word when the server stops at any round, on lists that do not match, or on 200 strategies', async () => {
    const eigen = eigenOf(ME, SERVICE, [{ strategy: A, token: STETH, deposited: 5n }, { strategy: B, token: WETH, deposited: 6n }]);
    for (const stops of [0, 1, 2]) await expect(readHeld(on(eigen, { stops }).client, 'eigenlayer', SERVICE, ME)).rejects.toThrow();
    await expect(readHeld(on({ ...eigen, [SERVICE]: { getDepositedShares: [[A, B], [1n]] } }).client, 'eigenlayer', SERVICE, ME)).rejects.toThrow();
    const many = Array.from({ length: 200 }, (_, i) => ({ strategy: address(5, i + 1), token: STETH, deposited: 1n }));
    await expect(readHeld(on(eigenOf(ME, SERVICE, many)).client, 'eigenlayer', SERVICE, ME)).rejects.toThrow();
  });
});

describe('where each read is a request of its own (no Multicall3)', () => {
  const network = added(777);
  const eigen = eigenOf(ME, SERVICE, [{ strategy: address(4, 1), token: STETH, deposited: 5n, left: 4n }]);
  const aave = aaveOf(ME, SERVICE, USDC, { left: 7n, price: 1n, decimals: 0 });

  it('reads the same', async () => {
    expect(await amounts(readHeld(on({ [SERVICE]: cometOf(ME, USDC, 5n, [[WETH, 3n]]) }, { network }).client, 'comet', SERVICE, ME))).toEqual([[USDC, 5n], [WETH, 3n]]);
    expect(await amounts(readHeld(on(aave, { network }).client, 'aave-debt', SERVICE, ME))).toEqual([[USDC, 7n]]);
    expect(await amounts(readHeld(on(eigen, { network }).client, 'eigenlayer', SERVICE, ME))).toEqual([[STETH, 4n]]);
  });

  it('a read the server had no time for is not taken for a contract without that function', async () => {
    for (const busy of ['getWithdrawableShares(address,address[])', 'underlyingToken()', 'sharesToUnderlyingView(uint256)']) await expect(readHeld(on(eigen, { network, busy }).client, 'eigenlayer', SERVICE, ME)).rejects.toThrow();
    await expect(readHeld(on(aave, { network, busy: 'ADDRESSES_PROVIDER()' }).client, 'aave-debt', SERVICE, ME)).rejects.toThrow();
  });
});

describe('askAll', () => {
  const symbols = { [USDC]: { symbol: 'USDC', decimals: 6 }, [WETH]: { decimals: 18 } };
  const asks = [
    { address: USDC, functionName: 'symbol' as const },
    { address: WETH, functionName: 'symbol' as const },
    { address: WETH, functionName: 'decimals' as const },
  ];

  it('asks many contracts in one request, each able to fail alone', async () => {
    const { client, asked } = on(symbols);
    const said = await askAll(client, asks);
    expect(said.map((s) => s.value)).toEqual(['USDC', undefined, 18]);
    expect(said[1].error).toBeTruthy();
    expect(asked.requests).toBe(1);
  });

  it('asks them one by one where the chain has no Multicall3, and through it on Arbitrum added by hand', async () => {
    const plain = on(symbols, { network: added(777) });
    expect((await askAll(plain.client, asks)).map((s) => s.value)).toEqual(['USDC', undefined, 18]);
    expect(plain.asked.requests).toBe(3);
    expect([...plain.asked.to]).toEqual([USDC, WETH]);
    const arbitrum = on(symbols, { network: added(42161) });
    expect((await askAll(arbitrum.client, asks)).map((s) => s.value)).toEqual(['USDC', undefined, 18]);
    expect([...arbitrum.asked.to]).toEqual([MULTICALL3.toLowerCase()]);
  });

  it('fails when its one request did, or has not an answer for each: the server has said nothing of any of the contracts', async () => {
    await expect(askAll(on(symbols, { stops: 0 }).client, asks)).rejects.toThrow();
    const { client, rpc } = on(symbols);
    const call = rpc.handlers.eth_call;
    rpc.handlers.eth_call = (params) => {
      const { to, data } = params[0] as { to: Address; data: Hex };
      const [calls] = decodeFunctionData({ abi: multicall3Abi, data }).args as unknown as [readonly { target: Address; allowFailure: boolean; callData: Hex }[]];
      return call([{ to, data: encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls.slice(1)] }) }]);
    };
    await expect(askAll(client, asks)).rejects.toThrow();
  });

  it('does not read an answer of megabytes, which would hold the app while it is read', async () => {
    const long = { [USDC]: { symbol: 'x'.repeat(1_000_000), decimals: 6 }, [WETH]: { decimals: 18 } };
    await expect(askAll(on(long).client, asks)).rejects.toThrow();
    // Alone, only that read fails.
    const said = await askAll(on(long, { network: added(777) }).client, [asks[0], asks[2]]);
    expect(said.map((s) => s.value)).toEqual([undefined, 18]);
  });

  it('asks nothing when there is nothing to ask', async () => {
    const { client, asked } = on(symbols);
    expect(await askAll(client, [])).toEqual([]);
    expect(asked.requests).toBe(0);
  });
});
