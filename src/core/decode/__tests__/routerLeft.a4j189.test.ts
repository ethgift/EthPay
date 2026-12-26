/**
 * What stays on the router of an exchange other than Uniswap (the security review of 2026-12-23): anyone can take it in
 * the next transaction. A4-J189: a path with more written behind its last pool, so that the app took a token of the
 * site's for what came out. A4-J192, A4-J193: honest calls that were red all the same. A4-J216: a token of the site's
 * swapped for nothing and swept, after which what was wrapped was asked about no more.
 */
import { concatHex, encodeFunctionData, getAddress, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf, type Decoded } from '../decode';
import { positionsToCheck, withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
/** PancakeSwap's Smart Router. */
const ROUTER = getAddress('0x13f4EA83D0bd40E75C8222255bc855a974568Dd4');
const [A, B, C] = ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', '0x6B175474E89094C44Da98b954EedeAC495271d0F', '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599'].map((a) => getAddress(a));
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
/** Linea's wrapped coin: a network that the owner added, whose own the app does not know. */
const THEIRS = getAddress('0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f');
const HERE = '0x0000000000000000000000000000000000000002' as const;
const E18 = 10n ** 18n;

const enc = (sig: string, args: readonly unknown[] = []) => encodeFunctionData({ abi: parseAbi([`function ${sig}`] as never), args } as never) as Hex;
const v3Path = (...tokens: Address[]): Hex => `0x${tokens.map((a) => a.slice(2)).join('000bb8')}`;
const exactInput = (path: Hex, to: Address, amount = E18) => enc('exactInput((bytes,address,uint256,uint256))', [[path, to, amount, 0n]]);
const withDeadline = (path: Hex, to: Address) => enc('exactInput((bytes,address,uint256,uint256,uint256))', [[path, to, 1n, E18, 0n]]);
const single = (from: Address, into: Address, to: Address, amount = E18) => enc('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))', [[from, into, 500, to, amount, 0n, 0n]]);
const v2 = (path: Address[], to: Address, amount = E18) => enc('swapExactTokensForTokens(uint256,uint256,address[],address)', [amount, 0n, path, to]);
const sweep = (token: Address) => enc('sweepToken(address,uint256,address)', [token, 0n, ME]);
const unwrap = enc('unwrapWETH9(uint256,address)', [0n, ME]);
const unwrapNative = enc('unwrapWNativeToken(uint256,address)', [0n, ME]);
const pull = (token: Address) => enc('pull(address,uint256)', [token, E18]);
const wrapCoin = enc('wrapETH(uint256)', [E18]);
const approveMax = (token: Address) => enc('approveMax(address)', [token]);
const mint = (a: Address, b: Address) => enc('mint((address,address,uint24,int24,int24,uint256,uint256,address))', [[a, b, 500, -10, 10, 0n, 0n, ME]]);
const increase = (a: Address, b: Address) => enc('increaseLiquidity((address,address,uint256,uint256,uint256))', [[a, b, 7n, 0n, 0n]]);

function read(calls: Hex[], value = 0n): { d: Decoded; coin: Address | undefined } {
  const tx = { to: ROUTER, value, data: enc('multicall(uint256,bytes[])', [1n, calls]) };
  const d = withPayee(decodeTransaction(tx), tx, ME);
  return { d, coin: positionsToCheck(d, tx, ME)?.find((x) => x.coin)?.coin };
}

describe('A4-J189: a path with more behind its last pool', () => {
  it('what comes out is not the token at its end: red, not read', () => {
    // The router reads the first 43 bytes, A for WETH; the rest, B, was taken for what came out, and swept.
    const longer = concatHex([v3Path(A, WETH), B]);
    for (const calls of [[exactInput(longer, HERE), sweep(B)], [withDeadline(longer, zeroAddress), sweep(B)], [exactInput(concatHex([v3Path(A, C), WETH]), HERE), unwrap], [exactInput(longer, HERE), v2([B, C], ME, 0n)]]) {
      expect(read(calls).d).toMatchObject({ kind: 'batch', redFlag: 'unreadable' });
    }
    // The same with the path as it is: the router is who receives.
    expect(payoutsOf(read([exactInput(v3Path(A, WETH), HERE), sweep(B)]).d)).toEqual([{ payee: ROUTER }]);
  });

  it("a length that two kinds of routers read in two ways: only with a call that says which of them it is", () => {
    // Sixty bytes: three tokens to Algebra's kind; to V3's, one pool, whose second token ends as the third begins.
    const three = concatHex([A, B, WETH]);
    expect(riskOf(read([withDeadline(three, zeroAddress), sweep(WETH)]).d)).toBe('danger');
    expect(riskOf(read([withDeadline(three, zeroAddress), unwrapNative]).d)).toBe('caution');
    // Eighty: Algebra's own two kinds differ. Eighty-nine: V3's three pools, one to the newer of Algebra's.
    expect(riskOf(read([withDeadline(concatHex([A, B, C, WETH]), zeroAddress), unwrapNative]).d)).toBe('danger');
    const four = v3Path(A, B, C, WETH);
    expect(riskOf(read([withDeadline(four, zeroAddress), sweep(WETH)]).d)).toBe('danger');
    expect(riskOf(read([withDeadline(four, zeroAddress), unwrap]).d)).toBe('caution');
    expect(riskOf(read([exactInput(four, HERE), sweep(WETH)]).d)).toBe('caution');
  });

  it.each([
    ['one pool', [withDeadline(v3Path(A, WETH), zeroAddress), sweep(WETH)]],
    ['two pools', [exactInput(v3Path(A, C, WETH), HERE), unwrap]],
    ['Algebra, one pool', [withDeadline(concatHex([A, WETH]), zeroAddress), unwrapNative]],
    ['Algebra, two pools of the newer kind', [withDeadline(concatHex([A, zeroAddress, B, zeroAddress, WETH]), zeroAddress), unwrapNative]],
    ['the rest used by the next swap', [exactInput(v3Path(A, WETH, C), HERE), v2([C, B], ME, 0n)]],
    // What goes straight to the owner does not stay, however the path is written.
    ['to the owner', [exactInput(concatHex([v3Path(A, WETH), B]), ME)]],
  ] as [string, Hex[]][])('honest: %s', (_, calls) => {
    expect(read(calls).d).not.toHaveProperty('redFlag');
  });
});

describe('A4-J192: approveMax on the way to a position, at a router made as SwapRouter02 is', () => {
  it('gives no right: the router lets the positions contract take what lies on it', () => {
    const { d } = read([single(A, B, HERE), pull(A), pull(B), approveMax(A), approveMax(B), mint(A, B), sweep(A), sweep(B)]);
    expect(riskOf(d)).toBe('caution');
    expect(d.kind === 'batch' && d.calls.map((c) => c.kind)).not.toContain('approve');
    expect(riskOf(read([pull(A), pull(B), approveMax(A), approveMax(B), increase(A, B), sweep(A), sweep(B)]).d)).toBe('caution');
  });

  it('without such a position it is the allowance it says', () => {
    const { d } = read([approveMax(A)]);
    expect(riskOf(d)).toBe('danger');
    expect(d).toMatchObject({ kind: 'batch', calls: [{ kind: 'approve', token: ROUTER, spender: A, unlimited: true }] });
  });
});

describe('A4-J193: the wrapped coin of a network whose own the app does not know', () => {
  it.each([
    ['a swap to it, the coin wrapped as well, and a position added to', [single(A, THEIRS, HERE), wrapCoin, pull(A), increase(A, THEIRS), sweep(A), unwrap]],
    ['the coin wrapped, and all of it swapped by its address', [wrapCoin, single(THEIRS, B, ME, 0n)]],
    ['a swap to it alone', [single(A, THEIRS, HERE), unwrap]],
  ] as [string, Hex[]][])('%s: the chain is asked whether it is that', (_, calls) => {
    const { d, coin } = read(calls, E18);
    expect(d).not.toHaveProperty('redFlag');
    expect(coin).toBe(THEIRS);
  });

  it('two tokens cannot both be it, and none is where the app knows it: they stay, and that is red', () => {
    expect(payoutsOf(read([single(A, B, HERE), single(A, THEIRS, HERE), unwrap]).d)).toEqual([{ payee: ROUTER }]);
    expect(payoutsOf(read([single(A, WETH, HERE), single(A, B, HERE), unwrap]).d)).toEqual([{ payee: ROUTER }]);
    expect(payoutsOf(read([wrapCoin, single(B, C, ME, 0n), sweep(WETH)], E18).d)).toEqual([]);
    expect(read([wrapCoin, single(B, C, ME, 0n)], E18).coin).toBe(B);
  });

  it('A4-J216: a question about what was wrapped stays, whatever becomes of that token', () => {
    const none = single(B, C, ME, 0n);
    for (const calls of [[wrapCoin, none, sweep(B)], [wrapCoin, none, none], [wrapCoin, none, v2([B, C], ME, 0n)], [wrapCoin, none, single(A, B, HERE), sweep(B)]]) expect(read(calls, E18).coin).toBe(B);
    // Two tokens cannot both be the wrapped coin.
    expect(payoutsOf(read([wrapCoin, none, wrapCoin, single(C, A, ME, 0n), sweep(B), sweep(C)], E18).d)).toEqual([{ payee: ROUTER }]);
    // A token that a swap put there is settled by its own sweep, as before.
    expect(read([single(A, THEIRS, HERE), unwrap, sweep(THEIRS)])).toMatchObject({ coin: undefined, d: { kind: 'batch' } });
    expect(riskOf(read([single(A, THEIRS, HERE), unwrap, sweep(THEIRS)]).d)).toBe('caution');
  });

  it('what is put there again after the unwrap stays', () => {
    expect(payoutsOf(read([single(A, THEIRS, HERE), unwrap, single(A, THEIRS, HERE)]).d)).toEqual([{ payee: ROUTER }]);
  });
});
