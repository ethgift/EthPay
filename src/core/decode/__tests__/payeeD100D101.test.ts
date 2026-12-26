/**
 * D100 (audit A2-M7) and D101 (audit A2-M8), the owner's decisions of 2026-12-13: a call to Uniswap's routers or
 * positions that pays someone other than the owner is red ('payee', its recipient named), as is one the app does not
 * read, or one that leaves tokens on the router or the position manager for anyone to take afterwards ('router', the
 * review of b81a300: probes A–E). An ordinary swap to the owner stays as it was (yellow). A fee to anyone else is a
 * payout past 1 % (FEE_SHARE_MAX; the owner's decision D22 of 2026-12-25; siteFee.d22.test.ts). A vault's redeem or
 * withdraw (ERC-4626) to someone else is red the same way, a redeem with its shares.
 */
import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { FEE_SHARE_MAX, isUniswap, uniswapPayee, vaultPayee, withPayee } from '../payee';

/** The app reads the whole call, and nobody takes a fee of it (the owner's decision D22). */
const NO_FEE = { share: 0n, to: [], of: [] };

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const THIEF = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const FEE = getAddress('0x000000000000000000000000000000000000fee5');
const SENDER = '0x0000000000000000000000000000000000000001';
const ROUTER_SELF = '0x0000000000000000000000000000000000000002';
const ZERO = '0x0000000000000000000000000000000000000000';
const ALL = 2n ** 255n;
// Uniswap's contracts on Ethereum, and two tokens (WETH, USDC) whose V2 pair is known.
const UR = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
const UR_V1 = getAddress('0xEf1c6E67703c7BD7107eed8303Fbe6EC2554BF6B');
const SWAP01 = getAddress('0xE592427A0AEce92De3Edee1F18E0157C05861564');
const SWAP02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
const NPM = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const PM4 = getAddress('0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e');
const PM4_BASE = getAddress('0x7c5f5a4bbd8fd63184577525326123b519429bdc');
const V2 = getAddress('0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const WETH_USDC_PAIR = getAddress('0xB4e16d0168e52d35CaCD2c6185b44281Ec28C9Dc');
const VAULT = getAddress('0x83F20F44975D03b1b09e64809B757c47f942BEeA');

const UR_ABI = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)', 'function execute(bytes commands, bytes[] inputs)']);
const hexOf = (list: number[]) => `0x${list.map((c) => c.toString(16).padStart(2, '0')).join('')}` as Hex;
const execute = (cmds: number[], inputs: Hex[], to = UR) => ({
  to,
  value: 0n,
  data: encodeFunctionData({ abi: UR_ABI, functionName: 'execute', args: [hexOf(cmds), inputs, 9999999999n] }),
});
const v3path = (a: Hex, b: Hex) => encodePacked(['address', 'uint24', 'address'], [a, 500, b]);
const v3In = (recipient: string, amountIn = 10n ** 18n, payerIsUser = true, from: Hex = WETH, to: Hex = USDC) =>
  encodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), [recipient as Hex, amountIn, 1n, v3path(from, to), payerIsUser]);
// Exact out: its path runs from what is bought to what is paid.
const v3Out = (recipient: string, payerIsUser = true, bought: Hex = USDC, paid: Hex = WETH) =>
  encodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), [recipient as Hex, 1000n, 10n ** 18n, v3path(bought, paid), payerIsUser]);
const v2In = (recipient: string, amountIn: bigint, tokens: Hex[], payerIsUser = false) =>
  encodeAbiParameters(parseAbiParameters('address, uint256, uint256, address[], bool'), [recipient as Hex, amountIn, 1n, tokens, payerIsUser]);
const v2Out = (recipient: string, tokens: Hex[], payerIsUser = true) =>
  encodeAbiParameters(parseAbiParameters('address, uint256, uint256, address[], bool'), [recipient as Hex, 1000n, 10n ** 18n, tokens, payerIsUser]);
const three = (a: Hex, b: string, c: bigint) => encodeAbiParameters(parseAbiParameters('address, address, uint256'), [a, b as Hex, c]);
const sweep = (recipient: string, token: Hex = USDC) => three(token, recipient, 1n);
const portion = (recipient: string, bips: bigint) => three(USDC, recipient, bips);
const permit2From = (recipient: string, amount: bigint, token: Hex = USDC) => encodeAbiParameters(parseAbiParameters('address, address, uint160'), [token, recipient as Hex, amount]);
const two = (recipient: string, amount: bigint) => encodeAbiParameters(parseAbiParameters('address, uint256'), [recipient as Hex, amount]);
const plan = (actions: number[], params: Hex[]) => encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [hexOf(actions), params]);
const settleAll = encodeAbiParameters(parseAbiParameters('address, uint256'), [WETH, 10n ** 18n]);
const takeAll = (c: Hex = USDC) => encodeAbiParameters(parseAbiParameters('address, uint256'), [c, 1n]);
const settle = (c: Hex, amount: bigint, payerIsUser: boolean) => encodeAbiParameters(parseAbiParameters('address, uint256, bool'), [c, amount, payerIsUser]);
const takePair = (recipient: string) => encodeAbiParameters(parseAbiParameters('address, address, address'), [USDC, WETH, recipient as Hex]);

// V4's single-pool swaps: (poolKey, zeroForOne, amount, limit, hookData), encoded as one struct.
const POOL_KEY = { type: 'tuple', components: [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }] } as const;
const SINGLE = [{ type: 'tuple', components: [POOL_KEY, { type: 'bool' }, { type: 'uint128' }, { type: 'uint128' }, { type: 'bytes' }] }] as const;
/** A single-pool swap from `from` (the coin is 0) to USDC; exact in by default. */
const v4Single = (from: Hex, amount: bigint, limit = 1n) => {
  const [c0, c1] = from.toLowerCase() < USDC.toLowerCase() ? [from, USDC] : [USDC, from];
  return encodeAbiParameters(SINGLE, [[[c0, c1, 500, 10, ZERO], c0 === from, amount, limit, '0x']]);
};
const EXACT_IN_MULTI = [{ type: 'tuple', components: [{ type: 'address' }, { type: 'tuple[]', components: [{ type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }, { type: 'bytes' }] }, { type: 'uint128' }, { type: 'uint128' }] }] as const;
const v4Multi = (from: Hex, amount: bigint) => encodeAbiParameters(EXACT_IN_MULTI, [[from, [[DAI, 500, 10, ZERO, '0x'], [USDC, 500, 10, ZERO, '0x']], amount, 1n]]);
const settleAllOf = (c: Hex, max: bigint) => encodeAbiParameters(parseAbiParameters('address, uint256'), [c, max]);

const payee = (tx: { to: string; value?: bigint; data: Hex }) => uniswapPayee(tx.to, tx.data, ME, tx.value);
const read = (tx: { to: Hex; value: bigint; data: Hex }) => withPayee(decodeTransaction(tx), tx, ME);
const OK = { kind: 'ok', siteFee: NO_FEE };
/** The owner's alone, but whether a pool's own code takes a part does not stand in the call: which pool it is does not (D22). */
const OK_UNTOLD = { kind: 'ok' };
const UNREAD = { kind: 'unread' };
const other = (p: string) => ({ kind: 'other', payee: getAddress(p) });

describe('D100: the review of b81a300, probes A–E (all were yellow)', () => {
  it('A: a 1-wei V2 swap, then a Permit2 transfer of everything to its pair (skim takes it): a payout', () => {
    const tx = execute([0x08, 0x02], [v2In(SENDER, 1n, [USDC, WETH], true), permit2From(WETH_USDC_PAIR, 10n ** 12n)]);
    expect(payee(tx)).toEqual(other(WETH_USDC_PAIR));
    expect(riskOf(read(tx))).toBe('danger');
    // Never to a pair by TRANSFER or SWEEP either; by PAY_PORTION it is somebody's fee, red past 1 % as any other.
    expect(payee(execute([0x05], [three(USDC, WETH_USDC_PAIR, 1n)]))).toEqual(other(WETH_USDC_PAIR));
    expect(payee(execute([0x04], [sweep(WETH_USDC_PAIR)]))).toEqual(other(WETH_USDC_PAIR));
    expect(payee(execute([0x06], [portion(WETH_USDC_PAIR, 101n)]))).toMatchObject({ ...other(WETH_USDC_PAIR), fee: 101n * 10n ** 14n });
  });

  it('B, B2: a Permit2 transfer, or a swap, to the router with nothing after: left for anyone, red', () => {
    expect(payee(execute([0x02], [permit2From(ROUTER_SELF, 10n ** 12n)]))).toEqual(UNREAD);
    expect(payee(execute([0x02], [permit2From(UR, 10n ** 12n)]))).toEqual(UNREAD);
    expect(payee(execute([0x00], [v3In(ROUTER_SELF)]))).toEqual(UNREAD);
    const d = read(execute([0x00], [v3In(ROUTER_SELF)]));
    expect(d).toMatchObject({ kind: 'contract-call', to: UR, redFlag: 'router' });
    expect(riskOf(d)).toBe('danger');
  });

  it('C: SwapRouter02 pull alone', () => {
    const pull = encodeFunctionData({ abi: parseAbi(['function pull(address token, uint256 value)']), functionName: 'pull', args: [USDC, 10n ** 12n] });
    expect(payee({ to: SWAP02, data: pull })).toEqual(UNREAD);
  });

  it('D: a position emptied and collected to the manager itself (0), with no sweep', () => {
    const abi = parseAbi([
      'function decreaseLiquidity((uint256 tokenId, uint128 liquidity, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)',
      'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params)',
      'function multicall(bytes[] data)',
    ]);
    const dec = encodeFunctionData({ abi, functionName: 'decreaseLiquidity', args: [{ tokenId: 1n, liquidity: 2n ** 128n - 1n, amount0Min: 0n, amount1Min: 0n, deadline: 1n }] });
    const col = encodeFunctionData({ abi, functionName: 'collect', args: [{ tokenId: 1n, recipient: ZERO, amount0Max: 2n ** 128n - 1n, amount1Max: 2n ** 128n - 1n }] });
    expect(payee({ to: NPM, data: encodeFunctionData({ abi, functionName: 'multicall', args: [[dec, col]] }) })).toEqual(UNREAD);
  });

  it('E: V4 positions: DECREASE_LIQUIDITY, then TAKE_PAIR to the manager (2)', () => {
    const abi = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']);
    const m = (actions: number[], p: Hex[]) => encodeFunctionData({ abi, functionName: 'modifyLiquidities', args: [plan(actions, p), 1n] });
    expect(payee({ to: PM4, data: m([0x01, 0x11], ['0x', takePair(ROUTER_SELF)]) })).toEqual(UNREAD);
    expect(payee({ to: PM4, data: m([0x01, 0x11], ['0x', takePair(THIEF)]) })).toEqual(other(THIEF));
    // To the owner (1): as before. Then swept to the owner: fine too.
    expect(payee({ to: PM4, data: m([0x01, 0x11], ['0x', takePair(SENDER)]) })).toEqual(OK_UNTOLD);
    const sweepTo = (c: Hex) => encodeAbiParameters(parseAbiParameters('address, address'), [c, SENDER]);
    expect(payee({ to: PM4, data: m([0x01, 0x11, 0x14, 0x14], ['0x', takePair(ROUTER_SELF), sweepTo(USDC), sweepTo(WETH)]) })).toEqual(OK_UNTOLD);
    expect(payee({ to: PM4, data: m([0x01, 0x11, 0x14], ['0x', takePair(ROUTER_SELF), sweepTo(USDC)]) })).toEqual(UNREAD);
    // Base's V4 positions too.
    expect(payee({ to: PM4_BASE, data: m([0x01, 0x11], ['0x', takePair(ROUTER_SELF)]) })).toEqual(UNREAD);
  });
});

describe('D100: what is put on the router must leave it, token by token', () => {
  it('used up by a later swap the router pays for: only all of it, or a known amount', () => {
    expect(payee(execute([0x02, 0x00], [permit2From(ROUTER_SELF, 1000n), v3In(SENDER, 1000n, false, USDC, WETH)]))).toEqual(OK);
    // 1 of 1000: the rest is left.
    expect(payee(execute([0x02, 0x00], [permit2From(ROUTER_SELF, 1000n), v3In(SENDER, 1n, false, USDC, WETH)]))).toEqual(UNREAD);
    // A swap the user pays for uses none of it.
    expect(payee(execute([0x02, 0x00], [permit2From(ROUTER_SELF, 1000n), v3In(SENDER, 1000n, true, USDC, WETH)]))).toEqual(UNREAD);
    // Another token swept does not take it away.
    expect(payee(execute([0x00, 0x04], [v3In(ROUTER_SELF), sweep(SENDER, DAI)]))).toEqual(UNREAD);
  });

  it('a sweep allowed to fail could fail on purpose: not read', () => {
    expect(payee(execute([0x00, 0x84], [v3In(ROUTER_SELF), sweep(SENDER)]))).toEqual(UNREAD);
    expect(payee(execute([0x84], [sweep(THIEF)]))).toEqual(UNREAD);
  });

  it('a V2 pair: only for a swap step followed at once by a V2 swap from it that the step paid for', () => {
    expect(payee(execute([0x00, 0x08], [v3In(WETH_USDC_PAIR, 10n ** 18n, true, DAI, WETH), v2In(SENDER, 0n, [WETH, USDC])]))).toEqual(OK);
    // Not paid for (an amountIn), another pair, or not next.
    expect(payee(execute([0x00, 0x08], [v3In(WETH_USDC_PAIR, 10n ** 18n, true, DAI, WETH), v2In(SENDER, 5n, [WETH, USDC])]))).toEqual(other(WETH_USDC_PAIR));
    expect(payee(execute([0x00, 0x08], [v3In(WETH_USDC_PAIR, 10n ** 18n, true, DAI, WETH), v2In(SENDER, 0n, [WETH, DAI])]))).toEqual(other(WETH_USDC_PAIR));
    expect(payee(execute([0x00, 0x0e, 0x08], [v3In(WETH_USDC_PAIR, 10n ** 18n, true, DAI, WETH), '0x', v2In(SENDER, 0n, [WETH, USDC])]))).toEqual(other(WETH_USDC_PAIR));
    expect(payee(execute([0x00], [v3In(WETH_USDC_PAIR)]))).toEqual(other(WETH_USDC_PAIR));
  });

  it('SwapRouter02: kept, then swept or unwrapped to the owner; or left', () => {
    const abi = parseAbi([
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
      'function multicall(uint256 deadline, bytes[] data)',
      'function sweepToken(address token, uint256 amountMinimum)',
    ]);
    const single = (recipient: Hex, tokenOut: Hex = USDC) => encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut, fee: 500, recipient, amountIn: 1n, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    const mc = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [1n, calls] });
    const sweepMine = encodeFunctionData({ abi, functionName: 'sweepToken', args: [USDC, 1n] });
    expect(payee({ to: SWAP02, data: mc([single(ROUTER_SELF), sweepMine]) })).toEqual(OK);
    expect(payee({ to: SWAP02, data: mc([single(ROUTER_SELF)]) })).toEqual(UNREAD);
    expect(payee({ to: SWAP02, data: mc([single(SWAP02)]) })).toEqual(UNREAD);
  });
});

describe('D100: honest Uniswap swaps stay yellow', () => {
  it('Universal Router, V3: exact in and exact out to the owner', () => {
    expect(payee(execute([0x0a, 0x00], ['0x', v3In(SENDER)]))).toEqual(OK);
    expect(payee(execute([0x00], [v3In(ME)]))).toEqual(OK);
    expect(payee(execute([0x01], [v3Out(SENDER)]))).toEqual(OK);
    expect(riskOf(read(execute([0x00], [v3In(SENDER)])))).toBe('caution');
  });

  it('with ETH in: wrapped onto the router and swapped from there (exact in; exact out with the rest unwrapped back)', () => {
    expect(payee({ ...execute([0x0b, 0x00], [two(ROUTER_SELF, 10n ** 18n), v3In(SENDER, 10n ** 18n, false)]), value: 10n ** 18n })).toEqual(OK);
    expect(payee({ ...execute([0x0b, 0x00], [two(ROUTER_SELF, ALL), v3In(SENDER, 10n ** 18n, false)]), value: 10n ** 18n })).toEqual(OK);
    expect(payee({ ...execute([0x0b, 0x01, 0x0c], [two(ROUTER_SELF, 10n ** 18n), v3Out(SENDER, false), two(SENDER, 0n)]), value: 10n ** 18n })).toEqual(OK);
    // Exact out without giving back the rest: left on the router.
    expect(payee({ ...execute([0x0b, 0x01], [two(ROUTER_SELF, 10n ** 18n), v3Out(SENDER, false)]), value: 10n ** 18n })).toEqual(UNREAD);
  });

  it('with ETH out: swapped onto the router and unwrapped to the owner (V3 and V2, exact in and out)', () => {
    expect(payee(execute([0x00, 0x0c], [v3In(ROUTER_SELF, 1000n, true, USDC, WETH), two(SENDER, 1n)]))).toEqual(OK);
    expect(payee(execute([0x01, 0x0c], [v3Out(ROUTER_SELF, true, WETH, USDC), two(SENDER, 1n)]))).toEqual(OK);
    expect(payee(execute([0x09, 0x0c], [v2Out(ROUTER_SELF, [USDC, WETH]), two(SENDER, 1n)]))).toEqual(OK);
    expect(payee(execute([0x00, 0x0c], [v3In(ROUTER_SELF, 1000n, true, USDC, WETH), two(THIEF, 1n)]))).toEqual(other(THIEF));
  });

  it('V2 to the owner; V2 then V3 through the router; with a sweep', () => {
    expect(payee(execute([0x08], [v2In(SENDER, 1000n, [USDC, WETH], true)]))).toEqual(OK);
    expect(payee(execute([0x09], [v2Out(SENDER, [USDC, WETH])]))).toEqual(OK);
    expect(payee(execute([0x08, 0x00], [v2In(ROUTER_SELF, 1000n, [USDC, WETH], true), v3In(SENDER, ALL, false, WETH, DAI)]))).toEqual(OK);
    expect(payee(execute([0x00, 0x04], [v3In(ROUTER_SELF), sweep(SENDER)]))).toEqual(OK);
  });

  it('V4: SETTLE_ALL and TAKE_ALL; ETH out; V3 then V4 paid from the router', () => {
    expect(payee(execute([0x10], [plan([0x06, 0x0c, 0x0f], [v4Single(WETH, 10n ** 18n), settleAll, takeAll()])]))).toEqual(OK);
    expect(payee(execute([0x10], [plan([0x06, 0x0c, 0x0f], [v4Single(WETH, 10n ** 18n), settleAll, takeAll(ZERO)])]))).toEqual(OK);
    expect(payee(execute([0x10], [plan([0x0e], [three(USDC, SENDER, 0n)])]))).toEqual(OK);
    expect(payee(execute([0x00, 0x10], [v3In(ROUTER_SELF), plan([0x06, 0x0b, 0x0f], [v4Single(USDC, 0n), settle(USDC, ALL, false), takeAll(DAI)])]))).toEqual(OK);
    expect(payee(execute([0x00, 0x10], [v3In(ROUTER_SELF), plan([0x06, 0x0b, 0x0f], [v4Single(USDC, 0n), settle(USDC, ALL, true), takeAll(DAI)])]))).toEqual(UNREAD);
    expect(payee(execute([0x10], [plan([0x06, 0x0c, 0x0e], [v4Single(WETH, 10n ** 18n), settleAll, three(USDC, THIEF, 0n)])]))).toEqual(other(THIEF));
  });

  it('SwapRouter (with its 0 for itself) and SwapRouter02, to the owner or unwrapped to them', () => {
    const v1 = parseAbi([
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
      'function multicall(bytes[] data)',
      'function unwrapWETH9(uint256 amountMinimum, address recipient)',
    ]);
    const s1 = (recipient: Hex) => encodeFunctionData({ abi: v1, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient, deadline: 1n, amountIn: 1n, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    const un = (r: Hex) => encodeFunctionData({ abi: v1, functionName: 'unwrapWETH9', args: [1n, r] });
    const mc1 = (calls: Hex[]) => encodeFunctionData({ abi: v1, functionName: 'multicall', args: [calls] });
    expect(payee({ to: SWAP01, data: s1(ME) })).toEqual(OK);
    expect(payee({ to: SWAP01, data: mc1([s1(ZERO), un(ME)]) })).toEqual(OK);
    expect(payee({ to: SWAP01, data: mc1([s1(ZERO)]) })).toEqual(UNREAD);
    expect(payee({ to: SWAP01, data: mc1([s1(ZERO), un(THIEF)]) })).toEqual(other(THIEF));
    // In SwapRouter, 1 is no placeholder: an address like any.
    expect(payee({ to: SWAP01, data: s1(SENDER) })).toEqual(other(SENDER));

    const r02 = parseAbi([
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
      'function multicall(uint256 deadline, bytes[] data)',
      'function unwrapWETH9(uint256 amountMinimum, address recipient)',
    ]);
    const single = (recipient: Hex) => encodeFunctionData({ abi: r02, functionName: 'exactInputSingle', args: [{ tokenIn: USDC, tokenOut: WETH, fee: 500, recipient, amountIn: 1n, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    const mc = (calls: Hex[]) => encodeFunctionData({ abi: r02, functionName: 'multicall', args: [1n, calls] });
    const unwrapTo = (r: Hex) => encodeFunctionData({ abi: r02, functionName: 'unwrapWETH9', args: [1n, r] });
    expect(payee({ to: SWAP02, data: single(ME) })).toEqual(OK);
    expect(payee({ to: SWAP02, data: single(SENDER) })).toEqual(OK);
    expect(payee({ to: SWAP02, data: single(THIEF) })).toEqual(other(THIEF));
    expect(payee({ to: SWAP02, data: mc([single(ROUTER_SELF), unwrapTo(ME)]) })).toEqual(OK);
    const tx = { to: SWAP02, value: 0n, data: mc([single(ROUTER_SELF), unwrapTo(THIEF)]) };
    expect(payee(tx)).toEqual(other(THIEF));
    // The decoder reads this multicall as a batch: it stays one, red (audit A4-C280).
    expect(read(tx)).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF });
  });

  it("positions: a V3 collect to the owner; to someone else red; a V4 mint to the owner", () => {
    const abi = parseAbi(['function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params)']);
    const c = (recipient: Hex) => encodeFunctionData({ abi, functionName: 'collect', args: [{ tokenId: 1n, recipient, amount0Max: 1n, amount1Max: 1n }] });
    expect(payee({ to: NPM, data: c(ME) })).toEqual(OK);
    expect(payee({ to: NPM, data: c(THIEF) })).toEqual(other(THIEF));
    const m = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']);
    const mint = (owner: Hex) =>
      encodeAbiParameters(parseAbiParameters('address, address, uint24, int24, address, int24, int24, uint256, uint128, uint128, address, bytes'), [USDC, WETH, 500, 10, ZERO, -10, 10, 1n, 1n, 1n, owner, '0x']);
    const pair = encodeAbiParameters(parseAbiParameters('address, address'), [USDC, WETH]);
    const mod = (owner: Hex) => encodeFunctionData({ abi: m, functionName: 'modifyLiquidities', args: [plan([0x02, 0x0d], [mint(owner), pair]), 1n] });
    expect(payee({ to: PM4, data: mod(SENDER) })).toEqual(OK);
    expect(payee({ to: PM4, data: mod(THIEF) })).toEqual(other(THIEF));
  });

  it('V2 Router02', () => {
    const abi = parseAbi(['function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)']);
    const s = (to: Hex) => encodeFunctionData({ abi, functionName: 'swapExactTokensForTokens', args: [1n, 1n, [WETH, USDC], to, 1n] });
    expect(payee({ to: V2, data: s(ME) })).toEqual(OK);
    expect(payee({ to: V2, data: s(THIEF) })).toEqual(other(THIEF));
    expect(payee({ to: V2, data: s(V2) })).toEqual(other(V2));
  });
});

describe('D100: the coin sent along is held until it is used up or sent back (review of f9c318a)', () => {
  const ETH = 10n ** 18n;
  const v4 = (actions: number[], p: Hex[], after: { cmds: number[]; inputs: Hex[] } = { cmds: [], inputs: [] }) => ({
    ...execute([0x10, ...after.cmds], [plan(actions, p), ...after.inputs]),
    value: ETH,
  });
  const sweepCoin = { cmds: [0x04], inputs: [three(ZERO, SENDER, 0n)] };

  it('the probe: all the coin sent, a 1-wei swap, nothing sending the rest back: red', () => {
    expect(payee({ ...execute([0x0b, 0x00], [two(ROUTER_SELF, 1n), v3In(SENDER, 1n, false)]), value: ETH })).toEqual(UNREAD);
    expect(payee(v4([0x06, 0x0c, 0x0f], [v4Single(ZERO, 1n), settleAllOf(ZERO, ETH), takeAll()]))).toEqual(UNREAD);
    // Commands that use none of it at all.
    expect(payee({ ...execute([0x00], [v3In(SENDER)]), value: ETH })).toEqual(UNREAD);
    const d = read({ ...execute([0x00], [v3In(SENDER)]), value: ETH });
    expect(d).toMatchObject({ redFlag: 'router' });
    expect(riskOf(d)).toBe('danger');
  });

  it('Universal Router, V2/V3: wrapped, all of it or at least the value', () => {
    expect(payee({ ...execute([0x0b, 0x00], [two(ROUTER_SELF, ETH), v3In(SENDER, ETH, false)]), value: ETH })).toEqual(OK);
    expect(payee({ ...execute([0x0b, 0x00], [two(ROUTER_SELF, ALL), v3In(SENDER, ALL, false)]), value: ETH })).toEqual(OK);
    expect(payee({ ...execute([0x0b, 0x08], [two(ROUTER_SELF, ETH), v2In(SENDER, ETH, [WETH, USDC])]), value: ETH })).toEqual(OK);
    // Wrapped and left on the router as WETH.
    expect(payee({ ...execute([0x0b], [two(ROUTER_SELF, ALL)]), value: ETH })).toEqual(UNREAD);
    // Less than was sent, nothing sweeping the rest.
    expect(payee({ ...execute([0x0b, 0x00], [two(ROUTER_SELF, ETH / 2n), v3In(SENDER, ETH / 2n, false)]), value: ETH })).toEqual(UNREAD);
    // ...or the rest swept back to the owner.
    expect(payee({ ...execute([0x0b, 0x00, 0x04], [two(ROUTER_SELF, ETH / 2n), v3In(SENDER, ETH / 2n, false), three(ZERO, SENDER, 0n)]), value: ETH })).toEqual(OK);
    expect(payee({ ...execute([0x0b, 0x00, 0x04], [two(ROUTER_SELF, ETH / 2n), v3In(SENDER, ETH / 2n, false), three(ZERO, THIEF, 0n)]), value: ETH })).toEqual(other(THIEF));
  });

  it('Universal Router, V4 from the coin: exact in for the value; exact out with the final sweep', () => {
    expect(payee(v4([0x06, 0x0c, 0x0f], [v4Single(ZERO, ETH), settleAllOf(ZERO, ETH), takeAll()]))).toEqual(OK);
    expect(payee(v4([0x06, 0x0b, 0x0f], [v4Single(ZERO, ETH), settle(ZERO, 0n, true), takeAll()]))).toEqual(OK);
    expect(payee(v4([0x06, 0x0b, 0x0f], [v4Single(ZERO, 1n), settle(ZERO, ALL, true), takeAll()]))).toEqual(OK);
    expect(payee(v4([0x08, 0x0c, 0x0f], [v4Single(ZERO, 1000n, ETH), settleAllOf(ZERO, ETH), takeAll()], sweepCoin))).toEqual(OK);
    expect(payee(v4([0x08, 0x0c, 0x0f], [v4Single(ZERO, 1000n, ETH), settleAllOf(ZERO, ETH), takeAll()]))).toEqual(UNREAD);
    // A path from the coin: its amount is read in its place, by the router's version (audit A4-J53; unread before that).
    expect(payee(v4([0x07, 0x0c, 0x0f], [v4Multi(ZERO, ETH), settleAllOf(ZERO, ETH), takeAll()]))).toEqual(OK);
    expect(payee(v4([0x07, 0x0c, 0x0f], [v4Multi(ZERO, ETH - 1n), settleAllOf(ZERO, ETH), takeAll()]))).toEqual(UNREAD);
    expect(payee(v4([0x07, 0x0c, 0x0f], [v4Multi(ZERO, ETH), settleAllOf(ZERO, ETH), takeAll()], sweepCoin))).toEqual(OK);
  });

  it('SwapRouter02 and SwapRouter: paid in WETH from the coin when it is enough; exact out with refundETH', () => {
    const r02 = parseAbi([
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
      'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) params)',
      'function multicall(uint256 deadline, bytes[] data)',
      'function refundETH()',
    ]);
    const inSingle = (amountIn: bigint) => encodeFunctionData({ abi: r02, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: ME, amountIn, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    const outSingle = encodeFunctionData({ abi: r02, functionName: 'exactOutputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: ME, amountOut: 1n, amountInMaximum: ETH, sqrtPriceLimitX96: 0n }] });
    const refund = encodeFunctionData({ abi: r02, functionName: 'refundETH' });
    const mc = (calls: Hex[]) => encodeFunctionData({ abi: r02, functionName: 'multicall', args: [1n, calls] });
    expect(payee({ to: SWAP02, data: inSingle(ETH), value: ETH })).toEqual(OK);
    expect(payee({ to: SWAP02, data: inSingle(1n), value: ETH })).toEqual(UNREAD);
    // More than the coin: the router takes the caller's WETH instead, and the coin stays.
    expect(payee({ to: SWAP02, data: inSingle(2n * ETH), value: ETH })).toEqual(UNREAD);
    expect(payee({ to: SWAP02, data: mc([outSingle, refund]), value: ETH })).toEqual(OK);
    expect(payee({ to: SWAP02, data: mc([outSingle]), value: ETH })).toEqual(UNREAD);
    const v1 = parseAbi(['function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)']);
    const s1 = (amountIn: bigint) => encodeFunctionData({ abi: v1, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: ME, deadline: 1n, amountIn, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    expect(payee({ to: SWAP01, data: s1(ETH), value: ETH })).toEqual(OK);
    expect(payee({ to: SWAP01, data: s1(1n), value: ETH })).toEqual(UNREAD);
  });

  it('positions: a V3 mint with refundETH; a V4 mint with the final sweep of the coin', () => {
    const npm = parseAbi([
      'function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params)',
      'function multicall(bytes[] data)',
      'function refundETH()',
    ]);
    const mint = encodeFunctionData({ abi: npm, functionName: 'mint', args: [{ token0: USDC, token1: WETH, fee: 500, tickLower: -10, tickUpper: 10, amount0Desired: 1n, amount1Desired: ETH, amount0Min: 0n, amount1Min: 0n, recipient: ME, deadline: 1n }] });
    const refund = encodeFunctionData({ abi: npm, functionName: 'refundETH' });
    expect(payee({ to: NPM, data: encodeFunctionData({ abi: npm, functionName: 'multicall', args: [[mint, refund]] }), value: ETH })).toEqual(OK);
    expect(payee({ to: NPM, data: encodeFunctionData({ abi: npm, functionName: 'multicall', args: [[mint]] }), value: ETH })).toEqual(UNREAD);
    expect(payee({ to: NPM, data: mint, value: 0n })).toEqual(OK);

    const m = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']);
    const pos = encodeAbiParameters(parseAbiParameters('address, address, uint24, int24, address, int24, int24, uint256, uint128, uint128, address, bytes'), [ZERO, USDC, 500, 10, ZERO, -10, 10, 1n, ETH, 1n, SENDER, '0x']);
    const pair = encodeAbiParameters(parseAbiParameters('address, address'), [ZERO, USDC]);
    const sweepTo = encodeAbiParameters(parseAbiParameters('address, address'), [ZERO, SENDER]);
    const mod = (actions: number[], p: Hex[]) => encodeFunctionData({ abi: m, functionName: 'modifyLiquidities', args: [plan(actions, p), 1n] });
    expect(payee({ to: PM4, data: mod([0x02, 0x0d, 0x14], [pos, pair, sweepTo]), value: ETH })).toEqual(OK);
    expect(payee({ to: PM4, data: mod([0x02, 0x0d], [pos, pair]), value: ETH })).toEqual(UNREAD);
  });

  it("V2's router spends it all or gives the rest back itself", () => {
    const abi = parseAbi(['function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline)']);
    expect(payee({ to: V2, data: encodeFunctionData({ abi, functionName: 'swapExactETHForTokens', args: [1n, [WETH, USDC], ME, 1n] }), value: ETH })).toEqual(OK);
  });
});

describe('D100: fees, and what is not read', () => {
  it('a fee to anyone but the owner is said, and a payout past 1 % (D22)', () => {
    expect(FEE_SHARE_MAX).toBe(10n ** 16n);
    const siteFee = (bips: bigint) => ({ share: bips * 10n ** 14n, to: [FEE], of: [USDC] });
    const swap = (bips: bigint, to: string = FEE) => payee(execute([0x00, 0x06, 0x04], [v3In(ROUTER_SELF), portion(to, bips), sweep(SENDER)]));
    expect(swap(1n)).toEqual({ kind: 'ok', siteFee: siteFee(1n) });
    expect(swap(101n)).toEqual({ ...other(FEE), fee: 101n * 10n ** 14n, siteFee: siteFee(101n) });
    expect(swap(0n)).toEqual(OK);
    expect(swap(25n, SENDER)).toEqual(OK);
    const v4 = (bips: bigint) => payee(execute([0x10], [plan([0x06, 0x0c, 0x10, 0x0f], [v4Single(WETH, 10n ** 18n), settleAll, three(USDC, FEE, bips), takeAll()])]));
    expect(v4(25n)).toEqual({ kind: 'ok', siteFee: siteFee(25n) });
    expect(v4(101n)).toEqual({ ...other(FEE), fee: 101n * 10n ** 14n, siteFee: siteFee(101n) });
  });

  it('what is not read is red: an unknown command, a broken input, a command list that does not match', () => {
    expect(payee(execute([0x11], ['0x']))).toEqual(UNREAD);
    expect(payee(execute([0x04], ['0x1234']))).toEqual(UNREAD);
    expect(payee(execute([0x04, 0x04], [sweep(SENDER)]))).toEqual(UNREAD);
    expect(payee({ to: UR, data: '0xdeadbeef' })).toEqual(UNREAD);
    // The position managers' calls through the router (migrations).
    expect(payee(execute([0x12], ['0x']))).toEqual(UNREAD);
    expect(payee(execute([0x14], ['0x']))).toEqual(UNREAD);
    // v1 has no V4 swap: 0x10 was an NFT market there.
    expect(payee(execute([0x10], [plan([0x0f], [takeAll()])], UR_V1))).toEqual(UNREAD);
    const sub = plan([0x04], [sweep(THIEF)]);
    expect(payee(execute([0x21], [sub]))).toEqual(other(THIEF));
  });

  it('only Uniswap is read: another contract is as before', () => {
    expect(isUniswap(UR)).toBe(true);
    expect(isUniswap(PM4_BASE)).toBe(true);
    expect(isUniswap(THIEF)).toBe(false);
    expect(uniswapPayee(THIEF, execute([0x04], [sweep(THIEF)]).data, ME)).toBeNull();
    const tx = { ...execute([0x04], [sweep(THIEF)]), to: THIEF };
    expect(riskOf(read(tx))).toBe('caution');
  });
});

describe('D101: a vault redeem or withdraw', () => {
  const abi = parseAbi(['function redeem(uint256 shares, address receiver, address owner)', 'function withdraw(uint256 assets, address receiver, address owner)']);
  const redeem = (to: Hex) => ({ to: VAULT, value: 0n, data: encodeFunctionData({ abi, functionName: 'redeem', args: [5n * 10n ** 18n, to, ME] }) });
  const withdraw = (to: Hex) => ({ to: VAULT, value: 0n, data: encodeFunctionData({ abi, functionName: 'withdraw', args: [7n, to, ME] }) });

  it('to the owner: as before', () => {
    expect(vaultPayee(redeem(ME).data, ME)).toBeNull();
    expect(riskOf(read(redeem(ME)))).toBe('caution');
    expect(riskOf(read(withdraw(ME)))).toBe('caution');
  });

  it('to someone else: red, its receiver named, a redeem with its shares', () => {
    expect(read(redeem(THIEF))).toEqual({ kind: 'contract-call', to: VAULT, value: 0n, selector: redeem(THIEF).data.slice(0, 10), redFlag: 'payee', payee: THIEF, shares: 5n * 10n ** 18n });
    const w = read(withdraw(THIEF));
    expect(w).toMatchObject({ redFlag: 'payee', payee: THIEF });
    expect(w).not.toHaveProperty('shares');
    expect(riskOf(w)).toBe('danger');
  });

  // A4-M3 (2026-12-23): viem's own reader minds the case of the first four bytes, so these were ordinary calls, blue.
  it('however its hex is written, or its words filled: read as the contract reads it (audit A4-M3)', () => {
    for (const tx of [redeem(THIEF), withdraw(THIEF)]) {
      const at = tx.data.toLowerCase().indexOf(THIEF.slice(2).toLowerCase());
      const forms: string[] = [
        `0x${tx.data.slice(2).toUpperCase()}`,
        // One letter of the function's number: 0xBa087652, 0xB460af94.
        `0xB${tx.data.slice(3)}`,
        // The twelve bytes in front of the address are not zero.
        `${tx.data.slice(0, at - 24)}${'ff'.repeat(12)}${tx.data.slice(at)}`,
        // The last word (the owner) cut short.
        tx.data.slice(0, -2),
        `${tx.data}deadbeef`,
      ];
      for (const data of forms) {
        const d = read({ ...tx, data: data as Hex });
        expect([data.slice(0, 10), d]).toEqual([data.slice(0, 10), expect.objectContaining({ redFlag: 'payee', payee: THIEF })]);
        expect(riskOf(d)).toBe('danger');
      }
      expect(read({ ...redeem(THIEF), data: `0x${redeem(THIEF).data.slice(2).toUpperCase()}` as Hex })).toMatchObject({ shares: 5n * 10n ** 18n });
      const mine = `0x${redeem(ME).data.slice(2).toUpperCase()}` as Hex;
      expect(read({ ...redeem(ME), data: mine })).not.toHaveProperty('redFlag');
    }
  });

  it('what is red already is left as it was read', () => {
    const d = { kind: 'contract-call' as const, to: VAULT, value: 0n, selector: '0xba087652' as Hex, redFlag: 'owner' as const };
    expect(withPayee(d, redeem(THIEF), ME)).toBe(d);
  });
});
