/**
 * Audit 3 findings in payee.ts (PoCs docs/security/poc/2026-12-13/sign/payee.poc.test.ts and vaultMulticall.poc.test.ts,
 * turned around): what the fixed reading says.
 */
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '@/core/decode/decode';
import { positionsToCheck, uniswapPayee, withPayee, withPositionOwners } from '@/core/decode/payee';

/** The app reads the whole call, and nobody takes a fee of it (the owner's decision D22). */
const NO_FEE = { share: 0n, to: [], of: [] };

const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const NPM = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const SWAP02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const ALL_JPYC = 10n ** 24n;
const POSITION = 123456n;
const ETH = 10n ** 18n;

const read = (to: Hex, data: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);

const npm = parseAbi([
  'function increaseLiquidity((uint256 tokenId, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)',
  'function multicall(bytes[] data)',
  'function refundETH()',
]);
const r02 = parseAbi([
  'function pull(address token, uint256 value)',
  'function approveMax(address token)',
  'function increaseLiquidity((address token0, address token1, uint256 tokenId, uint256 amount0Min, uint256 amount1Min) params)',
  'function sweepToken(address token, uint256 amountMinimum)',
  'function multicall(uint256 deadline, bytes[] data)',
]);
const npmIncrease = (tokenId = POSITION) =>
  encodeFunctionData({ abi: npm, functionName: 'increaseLiquidity', args: [{ tokenId, amount0Desired: ALL_JPYC, amount1Desired: ALL_JPYC, amount0Min: 0n, amount1Min: 0n, deadline: 9999999999n }] });
const r02Increase = (tokenId = POSITION) =>
  encodeFunctionData({ abi: r02, functionName: 'increaseLiquidity', args: [{ token0: JPYC, token1: USDC, tokenId, amount0Min: 0n, amount1Min: 0n }] });
const r02Multicall = (calls: Hex[]) => encodeFunctionData({ abi: r02, functionName: 'multicall', args: [9999999999n, calls] });

const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const SENDER = '0x0000000000000000000000000000000000000001';
const UNREAD = { kind: 'unread' };
const r02more = parseAbi([
  'function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Min, uint256 amount1Min, address recipient) params)',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)',
  'function sweepToken(address token, uint256 amountMinimum, address recipient)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient)',
  'function unwrapWETH9(uint256 amountMinimum)',
  'function wrapETH(uint256 value)',
  'function refundETH()',
]);
const pull = (token: Hex, amount: bigint) => encodeFunctionData({ abi: r02, functionName: 'pull', args: [token, amount] });
const sweepMine = (token: Hex) => encodeFunctionData({ abi: r02, functionName: 'sweepToken', args: [token, 0n] });
const swapIn = (tokenIn: Hex, amountIn: bigint, sqrtPriceLimitX96: bigint) =>
  encodeFunctionData({ abi: r02more, functionName: 'exactInputSingle', args: [{ tokenIn, tokenOut: USDC, fee: 500, recipient: SENDER, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96 }] });
const r02mint = (recipient: Hex) =>
  encodeFunctionData({ abi: r02more, functionName: 'mint', args: [{ token0: JPYC, token1: USDC, fee: 500, tickLower: 887000, tickUpper: 887270, amount0Min: 0n, amount1Min: 0n, recipient }] });

describe('A3-L1 what a swap with a price limit or a router mint leaves on the router', () => {
  it('exact in from what the router holds, with a price limit: left there unless swept back (red)', () => {
    const limit = 79228162514264337593543950336n;
    expect(uniswapPayee(SWAP02, r02Multicall([pull(JPYC, ALL_JPYC), swapIn(JPYC, 0n, limit)]), ME)).toEqual(UNREAD);
    expect(riskOf(read(SWAP02, r02Multicall([pull(JPYC, ALL_JPYC), swapIn(JPYC, 0n, limit)])))).toBe('danger');
    expect(uniswapPayee(SWAP02, r02Multicall([pull(JPYC, ALL_JPYC), swapIn(JPYC, 0n, limit), sweepMine(JPYC)]), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    // As Uniswap's interface swaps (no limit): as before.
    expect(uniswapPayee(SWAP02, r02Multicall([pull(JPYC, ALL_JPYC), swapIn(JPYC, 0n, 0n)]), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });

  it('ETH sent, swapped as WETH with a price limit: red unless refundETH', () => {
    const limit = 1461446703485210103287273052203988822378723970341n;
    expect(uniswapPayee(SWAP02, r02Multicall([swapIn(WETH, ETH, limit)]), ME, ETH)).toEqual(UNREAD);
    const refund = encodeFunctionData({ abi: r02more, functionName: 'refundETH' });
    expect(uniswapPayee(SWAP02, r02Multicall([swapIn(WETH, ETH, limit), refund]), ME, ETH)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(uniswapPayee(SWAP02, r02Multicall([swapIn(WETH, ETH, 0n)]), ME, ETH)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });

  it('SwapRouter02 mint: red unless both tokens are swept or unwrapped to the owner afterwards (as router-sdk does)', () => {
    const base = [pull(JPYC, ALL_JPYC), pull(USDC, 1n), encodeFunctionData({ abi: r02, functionName: 'approveMax', args: [JPYC] }), r02mint(ME)];
    expect(uniswapPayee(SWAP02, r02Multicall(base), ME)).toEqual(UNREAD);
    expect(uniswapPayee(SWAP02, r02Multicall([...base, sweepMine(JPYC)]), ME)).toEqual(UNREAD);
    const whole = r02Multicall([...base, sweepMine(JPYC), sweepMine(USDC)]);
    expect(uniswapPayee(SWAP02, whole, ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    // Its approveMax names a token, for the positions contract: no allowance of the owner's (audit A4-J87).
    expect(riskOf(read(SWAP02, whole))).toBe('caution');
    expect(read(JPYC, base[2])).toMatchObject({ kind: 'approve', unlimited: true });
    // With ETH: wrapped onto the router, the rest unwrapped back.
    const unwrap = encodeFunctionData({ abi: r02more, functionName: 'unwrapWETH9', args: [0n] });
    const withEth = [encodeFunctionData({ abi: r02more, functionName: 'wrapETH', args: [ETH] }), pull(USDC, 1n), encodeFunctionData({ abi: r02more, functionName: 'mint', args: [{ token0: USDC, token1: WETH, fee: 500, tickLower: -10, tickUpper: 10, amount0Min: 0n, amount1Min: 0n, recipient: ME }] })];
    expect(uniswapPayee(SWAP02, r02Multicall(withEth), ME, ETH)).toEqual(UNREAD);
    expect(uniswapPayee(SWAP02, r02Multicall([...withEth, unwrap, sweepMine(USDC)]), ME, ETH)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });

  it('SwapRouter02 increaseLiquidity: the same (and its position asked of the chain)', () => {
    const base = [pull(JPYC, ALL_JPYC), r02Increase()];
    expect(uniswapPayee(SWAP02, r02Multicall(base), ME)).toEqual(UNREAD);
    expect(uniswapPayee(SWAP02, r02Multicall([...base, sweepMine(JPYC), sweepMine(USDC)]), ME)).toMatchObject({ kind: 'ok' });
  });
});

describe('A3-L2 1 and 2 are read as placeholders only where the contract reads them so', () => {
  const UR = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
  const ADDRESS_ONE = getAddress(SENDER);
  const urExecute = (commands: Hex, inputs: Hex[]) =>
    encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']), functionName: 'execute', args: [commands, inputs, 9999999999n] });
  const batch = (to: Hex) => encodeAbiParameters(parseAbiParameters('(address from, address to, uint160 amount, address token)[]'), [[{ from: ME, to, amount: ALL_JPYC, token: JPYC }]]);

  it('Universal Router PERMIT2_TRANSFER_FROM_BATCH to 0x…01: a payout to that address (red)', () => {
    expect(uniswapPayee(UR, urExecute('0x0d', [batch(SENDER)]), ME)).toEqual({ kind: 'other', payee: ADDRESS_ONE });
    expect(riskOf(read(UR, urExecute('0x0d', [batch(SENDER)])))).toBe('danger');
    // To the owner written out: as before.
    expect(uniswapPayee(UR, urExecute('0x0d', [batch(ME)]), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });

  it('SwapRouter02 sweepToken / unwrapWETH9 with a recipient, and mint, to 0x…01: red', () => {
    const swp = r02Multicall([pull(JPYC, ALL_JPYC), encodeFunctionData({ abi: r02more, functionName: 'sweepToken', args: [JPYC, 0n, SENDER] })]);
    expect(uniswapPayee(SWAP02, swp, ME)).toEqual({ kind: 'other', payee: ADDRESS_ONE });
    const unwrap = r02Multicall([encodeFunctionData({ abi: r02more, functionName: 'wrapETH', args: [ETH] }), encodeFunctionData({ abi: r02more, functionName: 'unwrapWETH9', args: [0n, SENDER] })]);
    expect(uniswapPayee(SWAP02, unwrap, ME, ETH)).toEqual({ kind: 'other', payee: ADDRESS_ONE });
    const mint = encodeFunctionData({ abi: r02more, functionName: 'mint', args: [{ token0: JPYC, token1: USDC, fee: 500, tickLower: -10, tickUpper: 10, amount0Min: 0n, amount1Min: 0n, recipient: SENDER }] });
    expect(uniswapPayee(SWAP02, mint, ME)).toEqual({ kind: 'other', payee: ADDRESS_ONE });
    // 2 written out is the address 0x…02, not the router.
    const two = r02Multicall([pull(JPYC, ALL_JPYC), encodeFunctionData({ abi: r02more, functionName: 'sweepToken', args: [JPYC, 0n, '0x0000000000000000000000000000000000000002'] })]);
    expect(uniswapPayee(SWAP02, two, ME)).toMatchObject({ kind: 'other' });
  });

  it('as router-sdk writes them (no recipient, or the owner written out), and a swap to 1: as before', () => {
    expect(uniswapPayee(SWAP02, r02Multicall([pull(JPYC, ALL_JPYC), sweepMine(JPYC)]), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    const toMe = r02Multicall([pull(JPYC, ALL_JPYC), encodeFunctionData({ abi: r02more, functionName: 'sweepToken', args: [JPYC, 0n, ME] })]);
    expect(uniswapPayee(SWAP02, toMe, ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(uniswapPayee(SWAP02, r02Multicall([swapIn(USDC, 1n, 0n)]), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });
});

describe('A3-M1 increaseLiquidity on a position: whose it is is asked of the chain', () => {
  it('NonfungiblePositionManager, alone and in its multicall (with ETH and refundETH): the position to ask about', () => {
    const data = npmIncrease();
    expect(uniswapPayee(NPM, data, ME)).toEqual({ kind: 'ok', siteFee: NO_FEE, positions: [{ tokenId: POSITION, via: NPM, router: false }] });
    expect(positionsToCheck(read(NPM, data), { to: NPM, data }, ME)).toEqual([{ tokenId: POSITION, via: NPM, router: false }]);
    const mc = encodeFunctionData({ abi: npm, functionName: 'multicall', args: [[data, encodeFunctionData({ abi: npm, functionName: 'refundETH' })]] });
    expect(positionsToCheck(read(NPM, mc, ETH), { to: NPM, data: mc, value: ETH }, ME)).toEqual([{ tokenId: POSITION, via: NPM, router: false }]);
  });

  it('SwapRouter02: the position, through the router', () => {
    const data = r02Multicall([
      encodeFunctionData({ abi: r02, functionName: 'pull', args: [JPYC, ALL_JPYC] }),
      encodeFunctionData({ abi: r02, functionName: 'approveMax', args: [JPYC] }),
      r02Increase(),
      encodeFunctionData({ abi: r02, functionName: 'sweepToken', args: [JPYC, 0n] }),
      encodeFunctionData({ abi: r02, functionName: 'sweepToken', args: [USDC, 0n] }),
    ]);
    expect(positionsToCheck(read(SWAP02, data), { to: SWAP02, data }, ME)).toEqual([{ tokenId: POSITION, via: SWAP02, router: true }]);
  });

  it("the owner's own position: as it was read (the yellow sheet of today)", () => {
    const d = read(NPM, npmIncrease());
    expect(withPositionOwners(d, { kind: 'mine' })).toBe(d);
    expect(riskOf(d)).toBe('caution');
  });

  it("someone else's position: red, its owner as the payee; no answer: red as not read", () => {
    const d = read(NPM, npmIncrease());
    const other = withPositionOwners(d, { kind: 'other', owner: THIEF });
    expect(other).toMatchObject({ kind: 'contract-call', to: NPM, redFlag: 'payee', payee: THIEF });
    expect(riskOf(other)).toBe('danger');
    const unknown = withPositionOwners(d, { kind: 'unknown' });
    expect(unknown).toMatchObject({ redFlag: 'router' });
    expect(riskOf(unknown)).toBe('danger');
  });

  it('nothing to ask for a call with no increase, or one red already', () => {
    const swp = r02Multicall([encodeFunctionData({ abi: r02, functionName: 'sweepToken', args: [JPYC, 0n] })]);
    expect(positionsToCheck(read(SWAP02, swp), { to: SWAP02, data: swp }, ME)).toBeNull();
    // An increase with ETH sent and nothing giving it back: red already, not asked.
    const data = npmIncrease();
    const red = read(NPM, data, ETH);
    expect(riskOf(red)).toBe('danger');
    expect(positionsToCheck(red, { to: NPM, data, value: ETH }, ME)).toBeNull();
    expect(withPositionOwners(red, { kind: 'mine' })).toBe(red);
  });

  it('more than 4 positions in one call: not read (red), never asked one by one', () => {
    const many = encodeFunctionData({ abi: npm, functionName: 'multicall', args: [[1n, 2n, 3n, 4n, 5n].map((id) => npmIncrease(id))] });
    expect(uniswapPayee(NPM, many, ME)).toEqual({ kind: 'unread' });
    expect(read(NPM, many)).toMatchObject({ redFlag: 'router' });
    const four = encodeFunctionData({ abi: npm, functionName: 'multicall', args: [[1n, 2n, 3n, 4n].map((id) => npmIncrease(id))] });
    expect(positionsToCheck(read(NPM, four), { to: NPM, data: four }, ME)).toHaveLength(4);
  });
});

describe("A3-L3 a vault's redeem or withdraw to someone else, inside the vault's multicall", () => {
  const VAULT = getAddress('0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB');
  const abi = parseAbi([
    'function redeem(uint256 shares, address receiver, address owner)',
    'function withdraw(uint256 assets, address receiver, address owner)',
    'function multicall(bytes[] data)',
  ]);
  const at = (data: Hex) => withPayee(decodeTransaction({ to: VAULT, value: 0n, data }), { to: VAULT, value: 0n, data }, ME);
  const redeem = (to: Hex, shares = 10n ** 24n) => encodeFunctionData({ abi, functionName: 'redeem', args: [shares, to, ME] });
  const withdraw = (to: Hex) => encodeFunctionData({ abi, functionName: 'withdraw', args: [10n ** 24n, to, ME] });
  const mc = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });

  it('red, as alone: the receiver named, the shares of every such redeem counted', () => {
    const d = at(mc([redeem(THIEF, 3n), withdraw(THIEF), redeem(THIEF, 4n)]));
    expect(d).toMatchObject({ kind: 'batch', to: VAULT, redFlag: 'payee', payee: THIEF, shares: 7n });
    expect(riskOf(d)).toBe('danger');
    expect(at(mc([withdraw(THIEF)]))).toMatchObject({ redFlag: 'payee', payee: THIEF });
    expect(at(mc([withdraw(THIEF)]))).not.toHaveProperty('shares');
  });

  it('nested one more multicall deep: red too', () => {
    expect(at(mc([mc([redeem(THIEF)])]))).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });

  it('to the owner: the batch as before', () => {
    const d = at(mc([redeem(ME), withdraw(ME)]));
    expect(d.kind).toBe('batch');
    expect(riskOf(d)).toBe('caution');
  });
});
