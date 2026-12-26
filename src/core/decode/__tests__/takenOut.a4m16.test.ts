/**
 * A4-M16 (the security review of 2026-12-23): a liquidity position at the exchanges made after Uniswap's V3 (PancakeSwap,
 * Aerodrome, QuickSwap and others) emptied to someone else by one call, with no allowance before it: the blue sheet of
 * any call not read, while the same at Uniswap's own contract was red. Tokens may also be left on the contract itself,
 * for the site to take a moment later; that is how the owner is paid the coin and not its wrapped form too, so which two
 * tokens the position has is asked of the chain.
 */
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf } from '../decode';
import { positionsToCheck, uniswapPayee, withPayee, withPositionOwners } from '../payee';

/** The app reads the whole call, and nobody takes a fee of it (the owner's decision D22). */
const NO_FEE = { share: 0n, to: [], of: [] };

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const ZERO = '0x0000000000000000000000000000000000000000' as const;
const PANCAKE = getAddress('0x46A15B0b27311cedF172AB29E4f4766fbE7F4364');
const AERODROME = getAddress('0x827922686190790b37229fd06084350E74485b72');
const QUICKSWAP = getAddress('0x8eF88E4c7CfbbaC1C163f7eddd4B578792201de6');
const UNISWAP = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const MAX = 2n ** 128n - 1n;

const abi = parseAbi([
  'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) p)',
  'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) p)',
  'function unwrapWETH9(uint256 least, address to)',
  'function unwrapWNativeToken(uint256 least, address to)',
  'function sweepToken(address token, uint256 least, address to)',
  'function multicall(bytes[] data)',
  'function multicall(uint256 deadline, bytes[] data)',
]);
const enc = (functionName: string, args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
const less = enc('decreaseLiquidity', [{ tokenId: 7n, liquidity: 9n, amount0Min: 0n, amount1Min: 0n, deadline: 99n }]);
const collect = (to: Hex, tokenId = 7n) => enc('collect', [{ tokenId, recipient: to, amount0Max: MAX, amount1Max: MAX }]);
const unwrap = (to: Hex) => enc('unwrapWETH9', [0n, to]);
const sweep = (to: Hex, token: Hex = USDC) => enc('sweepToken', [token, 0n, to]);
const all = (...calls: Hex[]) => enc('multicall', [calls]);

const read = (to: Hex, data: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const asked = (to: Hex, data: Hex) => positionsToCheck(read(to, data), { to, data }, ME);

describe('A4-M16: taken out of a position elsewhere', () => {
  it.each([PANCAKE, AERODROME, QUICKSWAP])('to someone else: red, with who that is (%s)', (to) => {
    for (const data of [collect(THIEF), all(less, collect(THIEF)), all(less, all(collect(THIEF)))]) {
      const d = read(to, data);
      expect(payoutsOf(d)).toEqual([{ payee: THIEF }]);
      expect(riskOf(d)).toBe('danger');
    }
    // To the owner: the ordinary sheet, and nothing to ask.
    for (const data of [collect(ME), all(less, collect(ME))]) {
      expect(read(to, data)).not.toHaveProperty('redFlag');
      expect(riskOf(read(to, data))).toBe('caution');
      expect(asked(to, data)).toBeNull();
    }
  });

  it('left on the contract, for whoever comes first: the contract is who receives', () => {
    for (const none of [ZERO, PANCAKE]) {
      for (const data of [collect(none), all(less, collect(none)), all(unwrap(ME), sweep(ME), less, collect(none))]) {
        expect(payoutsOf(read(PANCAKE, data))).toEqual([{ payee: PANCAKE }]);
        expect(riskOf(read(PANCAKE, data))).toBe('danger');
      }
    }
  });

  it('sent on from there to someone else, whole or in part: red', () => {
    for (const data of [all(less, collect(ZERO), unwrap(THIEF), sweep(THIEF)), all(less, collect(ZERO), unwrap(ME), sweep(THIEF)), all(less, collect(ZERO), enc('unwrapWNativeToken', [0n, THIEF]), sweep(ME))]) {
      expect(payoutsOf(read(PANCAKE, data))).toEqual([{ payee: THIEF }]);
      expect(riskOf(read(PANCAKE, data))).toBe('danger');
    }
  });

  it("sent on to the owner: the chain is asked whether both of the position's tokens are among them", () => {
    for (const data of [all(less, collect(ZERO), unwrap(ME), sweep(ME)), all(less, collect(PANCAKE), enc('unwrapWNativeToken', [0n, ME]), sweep(ME)), enc('multicall', [1n, [less, collect(ZERO), unwrap(ME), sweep(ME)]])]) {
      const d = read(PANCAKE, data);
      expect(riskOf(d)).toBe('caution');
      expect(asked(PANCAKE, data)).toEqual([{ tokenId: 7n, via: PANCAKE, router: false, sent: ['wrapped', USDC.toLowerCase()] }]);
      expect(withPositionOwners(d, { kind: 'mine' })).toBe(d);
      // No answer, or a token left behind: red, as what the app cannot read.
      const no = withPositionOwners(d, { kind: 'unknown' });
      expect(no).toMatchObject({ redFlag: 'unreadable' });
      expect(riskOf(no)).toBe('danger');
    }
  });

  it('each position with what was sent on after it, not before', () => {
    const data = all(collect(ZERO, 1n), sweep(ME), collect(ZERO, 2n), unwrap(ME));
    expect(asked(PANCAKE, data)).toEqual([
      { tokenId: 1n, via: PANCAKE, router: false, sent: [USDC.toLowerCase(), 'wrapped'] },
      { tokenId: 2n, via: PANCAKE, router: false, sent: ['wrapped'] },
    ]);
    // One of them with nothing after it: the contract receives.
    expect(read(PANCAKE, all(collect(ZERO, 1n), unwrap(ME), sweep(ME), collect(ZERO, 2n)))).toMatchObject({ redFlag: 'payee', payee: PANCAKE });
    // More than are asked about.
    const many = all(...[1n, 2n, 3n, 4n, 5n].map((id) => collect(ZERO, id)), unwrap(ME), sweep(ME));
    expect(read(PANCAKE, many)).toMatchObject({ redFlag: 'unreadable' });
    expect(asked(PANCAKE, many)).toBeNull();
  });

  it('without a collect too, a sweep or an unwrap says who gets what a swap left there (A4-J161)', () => {
    for (const data of [all(unwrap(THIEF), sweep(THIEF)), sweep(THIEF), unwrap(THIEF)]) expect(read(PANCAKE, data)).toMatchObject({ redFlag: 'payee', payee: THIEF });
    for (const data of [all(unwrap(ME), sweep(ME)), sweep(ME), unwrap(ME)]) expect(riskOf(read(PANCAKE, data))).toBe('caution');
  });

  it("at Uniswap's own contract the same is asked now, where it was red for the owner too", () => {
    const toMe = all(less, collect(ZERO), unwrap(ME), sweep(ME));
    const check = { tokenId: 7n, via: UNISWAP, router: false, sent: ['wrapped', USDC.toLowerCase()] };
    expect(uniswapPayee(UNISWAP, toMe, ME)).toEqual({ kind: 'ok', siteFee: NO_FEE, positions: [check] });
    expect(asked(UNISWAP, toMe)).toEqual([check]);
    expect(riskOf(read(UNISWAP, toMe))).toBe('caution');
    expect(withPositionOwners(read(UNISWAP, toMe), { kind: 'unknown' })).toMatchObject({ redFlag: 'router' });
    for (const data of [all(less, collect(ZERO)), collect(ZERO), all(unwrap(ME), sweep(ME), collect(ZERO))]) expect(read(UNISWAP, data)).toMatchObject({ redFlag: 'router' });
    expect(read(UNISWAP, all(less, collect(ZERO), unwrap(ME), sweep(THIEF)))).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });
});
