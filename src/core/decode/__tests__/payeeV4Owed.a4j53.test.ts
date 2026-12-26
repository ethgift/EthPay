/**
 * A4-J53 (the check of the fixes of the security review of 2026-12-23): what is owed after a V4 swap was read only for
 * the network's coin. A token put on the router (by SwapProxy, A4-L130) and paid in with 「all that is owed」, the form
 * Uniswap's own API writes, was taken as left there: every such swap, paid to the owner, was red as one not read.
 */
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { uniswapPayee, withPayee } from '../payee';

/** The app reads the whole call, and nobody takes a fee of it (the owner's decision D22). */
const NO_FEE = { share: 0n, to: [], of: [] };

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const ROUTER_SELF = '0x0000000000000000000000000000000000000002';
const COIN = '0x0000000000000000000000000000000000000000';
const PROXY = '0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9';
const V20 = '0x66a9893cc07d91d95644aedd05d03f95e1dba8af';
/** From V2.1 on a limit for every hop stands before the amount (each version's verified source, 2026-12-23). */
const LATER: [string, string][] = [
  ['2.1.1', '0x4C82D1fBFe28C977cBB58D8C7FF8FCF9F70a2cCA'],
  ['2.1.2', '0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85'],
  ['2.2', '0xab863E752Bf67D8DCDD929EaAe9Be9dc83Fb3BbB'],
  ['2.3.1', '0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8'],
];
const V212 = LATER[1][1];
const V231 = LATER[3][1];
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const USDS = '0xdC035D45d973E3EC169d2276DDab16f1e407384F';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
/** As in the real call 0x53b3d379… to SwapProxy (2026-12-23): USDT for USDS through one pool. */
const AMOUNT = 6464039402n;

const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;
const hop = (currency: string) => ({ currency, fee: 5, tickSpacing: 1, hooks: COIN, hookData: '0x' });
const PATH = '(address currency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path';
const pathIn = (from: string, path: string[], amountIn: bigint) => ({ is: '07', data: enc(`(address from, ${PATH}, uint256[] perHop, uint128 amountIn, uint128 least) p`, [{ from, path: path.map(hop), perHop: [], amountIn, least: 1n }]) });
const pathIn20 = (from: string, path: string[], amountIn: bigint, least = 1n) => ({ is: '07', data: enc(`(address from, ${PATH}, uint128 amountIn, uint128 least) p`, [{ from, path: path.map(hop), amountIn, least }]) });
const poolIn = (from: string, to: string, amountIn: bigint) => {
  const zeroForOne = from.toLowerCase() < to.toLowerCase();
  const [c0, c1] = zeroForOne ? [from, to] : [to, from];
  return { is: '06', data: enc('((address c0, address c1, uint24 fee, int24 tickSpacing, address hooks) key, bool zeroForOne, uint128 amountIn, uint128 least, uint256 price, bytes hookData) p', [{ key: { c0, c1, fee: 5, tickSpacing: 1, hooks: COIN }, zeroForOne, amountIn, least: 1n, price: 0n, hookData: '0x' }]) };
};
const pathOut = (to: string, path: string[], amountOut: bigint) => ({ is: '09', data: enc(`(address to, ${PATH}, uint256[] perHop, uint128 amountOut, uint128 most) p`, [{ to, path: path.map(hop), perHop: [], amountOut, most: AMOUNT }]) });
const settle = (currency: string, amount: bigint, byCaller = false) => ({ is: '0b', data: enc('address, uint256, bool', [currency, amount, byCaller]) });
const take = (currency: string, to: string, amount = 0n) => ({ is: '0e', data: enc('address, address, uint256', [currency, to, amount]) });
type Step = { is: string; data: Hex };
const v4 = (...steps: Step[]) => enc('bytes, bytes[]', [`0x${steps.map((s) => s.is).join('')}`, steps.map((s) => s.data)]);

const proxied = (router: string, amount: bigint, commands: Hex, inputs: Hex[]) =>
  encodeFunctionData({
    abi: parseAbi(['function execute(address router, address token, uint256 amount, bytes commands, bytes[] inputs, uint256 deadline)']),
    functionName: 'execute',
    args: [getAddress(router.toLowerCase()), USDT, amount, commands, inputs, 9999999999n],
  });
const direct = (commands: Hex, inputs: Hex[]) =>
  encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']), functionName: 'execute', args: [commands, inputs, 9999999999n] });
const swap = (router: string, amount: bigint, ...steps: Step[]) => uniswapPayee(PROXY, proxied(router, amount, '0x10', [v4(...steps)]), ME);
const ok = { kind: 'ok', siteFee: NO_FEE };
const unread = { kind: 'unread' };

describe('A4-J53: a token on the router, paid in with 「all that is owed」', () => {
  it.each(LATER)('Universal Router %s: a swap to the owner is the ordinary sheet, through a path and through one pool', (_name, router) => {
    expect(swap(router, AMOUNT, pathIn(USDT, [USDS], AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(ok);
    expect(swap(router, AMOUNT, pathIn(USDT, [USDC, USDS], AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(ok);
    expect(swap(router, AMOUNT, poolIn(USDT, USDS, AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(ok);
    const data = proxied(router, AMOUNT, '0x10', [v4(pathIn(USDT, [USDS], AMOUNT), settle(USDT, 0n), take(USDS, ME))]);
    const tx = { to: getAddress(PROXY), value: 0n, data };
    expect(riskOf(withPayee(decodeTransaction(tx), tx, ME))).toBe('caution');
  });

  it('two routes of one token: what both take', () => {
    const half = AMOUNT / 2n;
    expect(swap(V212, 2n * half, pathIn(USDT, [USDS], half), poolIn(USDT, USDS, half), settle(USDT, 0n), take(USDS, ME))).toEqual(ok);
  });

  it('paid to someone else it is red, and they are named', () => {
    expect(swap(V212, AMOUNT, pathIn(USDT, [USDS], AMOUNT), settle(USDT, 0n), take(USDS, THIEF))).toMatchObject({ kind: 'other', payee: THIEF });
  });

  it('what the swap does not take stays on the router for anyone: red', () => {
    expect(swap(V212, AMOUNT + 1n, pathIn(USDT, [USDS], AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
    expect(swap(V212, AMOUNT, pathIn(USDT, [USDS], 1n), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
    // No swap at all takes nothing, whatever amount it names.
    expect(swap(V212, AMOUNT, pathIn(USDT, [], AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
  });

  it('what is owed is paid once: a part of it paid before is not counted again', () => {
    // 2 × AMOUNT on the router, AMOUNT owed: nearly all of it paid by its amount, then 「all that is owed」, one unit.
    expect(swap(V212, 2n * AMOUNT - 1n, pathIn(USDT, [USDS], AMOUNT), settle(USDT, AMOUNT - 1n), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
    expect(swap(V212, AMOUNT, pathIn(USDT, [USDS], AMOUNT), settle(USDT, AMOUNT - 1n), settle(USDT, 0n), take(USDS, ME))).toEqual(ok);
    expect(swap(V212, 2n * AMOUNT, pathIn(USDT, [USDS], AMOUNT), settle(USDT, 0n), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
    // Paid by the caller's own allowance: the router's stays.
    expect(swap(V212, AMOUNT, pathIn(USDT, [USDS], AMOUNT), settle(USDT, 0n, true), take(USDS, ME))).toEqual(unread);
    // The same of the coin sent along.
    const coin = (value: bigint, ...steps: Step[]) => uniswapPayee(V212, direct('0x10', [v4(...steps)]), ME, value);
    expect(coin(2n * AMOUNT - 1n, poolIn(COIN, USDS, AMOUNT), settle(COIN, AMOUNT - 1n), settle(COIN, 0n), take(USDS, ME))).toEqual(unread);
    expect(coin(AMOUNT, poolIn(COIN, USDS, AMOUNT), settle(COIN, 0n), take(USDS, ME))).toEqual(ok);
  });

  it('a token the plan also brings in is owed less than its swap takes: not known, red unless it goes back', () => {
    const steps = [pathIn(USDC, [USDT], AMOUNT), pathIn(USDT, [USDS], AMOUNT), settle(USDC, 0n, true), settle(USDT, 0n), take(USDS, ME)];
    expect(swap(V212, AMOUNT, ...steps)).toEqual(unread);
    expect(swap(V212, AMOUNT, steps[1], steps[0], ...steps.slice(2))).toEqual(unread);
    const back = enc('address, address, uint256', [USDT, ME, 0n]);
    expect(uniswapPayee(PROXY, proxied(V212, AMOUNT, '0x1004', [v4(...steps), back]), ME)).toEqual(ok);
  });

  it('an amount that is not written is not known: the credit left over, exact out, one looked up (2.3)', () => {
    expect(swap(V212, AMOUNT, pathIn(USDT, [USDS], 0n), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
    expect(swap(V212, AMOUNT, pathOut(USDS, [USDT], AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
    expect(swap(V231, AMOUNT, pathIn(USDT, [USDS], 2n ** 128n - 1n), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
  });

  it('the first V4 router (2.0) has no limits for each hop: the amount is read from its own place', () => {
    expect(swap(V20, AMOUNT, pathIn20(USDT, [USDS], AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(ok);
    // What stands where the later ones have the amount does not speak for it.
    expect(swap(V20, AMOUNT, pathIn20(USDT, [USDS], 1n, AMOUNT), settle(USDT, 0n), take(USDS, ME))).toEqual(unread);
  });

  it('the coin sent along through more than one pool needs no way back any more, as long as all of it is swapped', () => {
    const coin = (router: string, value: bigint, ...steps: Step[]) => uniswapPayee(router, direct('0x10', [v4(...steps)]), ME, value);
    expect(coin(V212, AMOUNT, pathIn(COIN, [USDC, USDS], AMOUNT), settle(COIN, 0n), take(USDS, ME))).toEqual(ok);
    expect(coin(V20, AMOUNT, pathIn20(COIN, [USDC, USDS], AMOUNT), settle(COIN, 0n), take(USDS, ME))).toEqual(ok);
    expect(coin(V212, AMOUNT + 1n, pathIn(COIN, [USDC, USDS], AMOUNT), settle(COIN, 0n), take(USDS, ME))).toEqual(unread);
    expect(uniswapPayee(V212, direct('0x1004', [v4(pathIn(COIN, [USDC, USDS], AMOUNT), settle(COIN, 0n), take(USDS, ROUTER_SELF)), enc('address, address, uint256', [USDS, ME, 0n])]), ME, AMOUNT)).toEqual(ok);
  });
});
