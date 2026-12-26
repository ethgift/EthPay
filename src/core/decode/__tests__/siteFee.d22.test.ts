/**
 * D22 (the owner's decision of 2026-12-25): what a site takes as its fee stands on every sheet of a transaction, and past
 * 1 % the sheet is red. Here: how much a call says that is, who gets it and of what, when that is no share of the trade,
 * and when the app cannot tell. The sheet's side is swapFee.a4j54.test.tsx.
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, getCreate2Address, keccak256, numberToHex, parseAbi, parseAbiParameters, toFunctionSelector, type Address, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf, type Decoded, type SiteFee } from '../decode';
import { FEE_ALL, FEE_SHARE_MAX, positionsToCheck, siteFeeOf, uniswapPayee, withPayee, withPositionOwners } from '../payee';

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SERVICE = getAddress('0x000000000000000000000000000000000000fee5');
const OTHER = getAddress('0x000000000000000000000000000000000000fee6');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const [SENDER, ROUTER_SELF, ZERO] = [1, 2, 0].map((n) => numberToHex(n, { size: 20 }));
const UR = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
/** The newest of them (V2.3), which reads V4's paths another way. */
const UR23 = getAddress('0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8');
const PM4 = getAddress('0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e');
const SWAP01 = getAddress('0xE592427A0AEce92De3Edee1F18E0157C05861564');
const SWAP02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
const V2 = getAddress('0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D');
/** Some other exchange's router, made as Uniswap's is. */
const FORK = getAddress('0x13f4EA83D0bd40E75C8222255bc855a974568Dd4');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const E18 = 10n ** 18n;
/** A basis point, of the router's own scale. */
const BIP = FEE_ALL / 10_000n;
const NONE: SiteFee = { share: 0n, to: [], of: [] };

const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;
const hexOf = (list: number[]) => concatHex(list.map((c) => numberToHex(c, { size: 1 })));
type Step = [command: number, input: Hex];
const execute = (...steps: Step[]) =>
  encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']), functionName: 'execute', args: [hexOf(steps.map(([c]) => c)), steps.map(([, x]) => x), 9999999999n] });
const path = (a: Hex, b: Hex) => encodePacked(['address', 'uint24', 'address'], [a, 500, b]);
/** A V3 path over several pools. */
const longPath = (...tokens: Hex[]): Hex => concatHex(tokens.flatMap((x, i) => (i ? [numberToHex(500, { size: 3 }), x] : [x])));
/** All that lies on the router, through several pools. */
const v3Through = (tokens: Hex[], to: Hex = SENDER): Step => [0x00, enc('address, uint256, uint256, bytes, bool', [to, 2n ** 255n, 1n, longPath(...tokens), false])];
/** V3 and V2, exact in and exact out; paid by the owner, or out of what lies on the router. */
const v3In = (from: Hex, into: Hex, to: Hex = ROUTER_SELF, byOwner = true, amount = E18): Step => [0x00, enc('address, uint256, uint256, bytes, bool', [to, amount, 1n, path(from, into), byOwner])];
const v3Out = (from: Hex, into: Hex, to: Hex = ROUTER_SELF, byOwner = true): Step => [0x01, enc('address, uint256, uint256, bytes, bool', [to, 1000n, E18, path(into, from), byOwner])];
const v2In = (from: Hex, into: Hex, to: Hex = ROUTER_SELF): Step => [0x08, enc('address, uint256, uint256, address[], bool', [to, E18, 1n, [from, into], true])];
const v2Out = (from: Hex, into: Hex, to: Hex = ROUTER_SELF): Step => [0x09, enc('address, uint256, uint256, address[], bool', [to, 1000n, E18, [from, into], true])];
const three = (a: Hex, b: Hex, c: bigint) => enc('address, address, uint256', [a, b, c]);
const portion = (token: Hex, to: Hex, bips: bigint): Step => [0x06, three(token, to, bips)];
const exactPortion = (token: Hex, to: Hex, share: bigint): Step => [0x07, three(token, to, share)];
const sweep = (token: Hex, to: Hex = SENDER): Step => [0x04, three(token, to, 1n)];
const transfer = (token: Hex, to: Hex, amount: bigint): Step => [0x05, three(token, to, amount)];
const fromOwner = (token: Hex, amount: bigint, to: Hex = ROUTER_SELF): Step => [0x02, enc('address, address, uint160', [token, to, amount])];
const wrap = (amount: bigint, to: Hex = ROUTER_SELF): Step => [0x0b, enc('address, uint256', [to, amount])];
const unwrap = (to: Hex = SENDER): Step => [0x0c, enc('address, uint256', [to, 1n])];

/** V4: a plan's steps, one swap of each kind, and what settles them. */
const v4Plan = (actions: Step[]) => enc('bytes, bytes[]', [hexOf(actions.map(([a]) => a)), actions.map(([, x]) => x)]);
const v4 = (...actions: Step[]): Step => [0x10, v4Plan(actions)];
const KEY = '(address,address,uint24,int24,address)';
const PATH = '(address,uint24,int24,address,bytes)[]';
/** A pool's five words, its tokens in order; and whether `from` is the first of them. */
const keyOf = (from: Hex, into: Hex, hook: Hex = ZERO): [unknown[], boolean] => {
  const first = BigInt(from) < BigInt(into);
  return [[...(first ? [from, into] : [into, from]), 500, 10, hook], first];
};
const oneIn = (from: Hex, into: Hex, amount: bigint, hook?: Hex): Step => {
  const [key, first] = keyOf(from, into, hook);
  return [0x06, enc(`(${KEY},bool,uint128,uint128,bytes)`, [[key, first, amount, 0n, '0x']])];
};
const oneOut = (from: Hex, into: Hex, amount: bigint, hook?: Hex): Step => {
  const [key, first] = keyOf(from, into, hook);
  return [0x08, enc(`(${KEY},bool,uint128,uint128,bytes)`, [[key, first, amount, E18, '0x']])];
};
/** Through these tokens, one after the other: exact in is written from what is bought first, exact out from what is paid with. (From V2.1 on a limit for every hop stands before the amount.) */
const hop = (token: Hex, hook: Hex = ZERO) => [token, 500, 10, hook, '0x'];
const pathIn = (from: Hex, amount: bigint, ...hops: unknown[]): Step => [0x07, enc(`(address,${PATH},uint128,uint128)`, [[from, hops, amount, 0n]])];
const pathIn23 = (from: Hex, amount: bigint, ...hops: unknown[]): Step => [0x07, enc(`(address,${PATH},uint256[],uint128,uint128)`, [[from, hops, [], amount, 0n]])];
const pathOut = (into: Hex, amount: bigint, ...hops: unknown[]): Step => [0x09, enc(`(address,${PATH},uint128,uint128)`, [[into, hops, amount, E18]])];
const settle = (token: Hex, amount: bigint, byOwner = true): Step => [0x0b, enc('address, uint256, bool', [token, amount, byOwner])];
const settleAll = (token: Hex): Step => [0x0c, enc('address, uint256', [token, E18])];
const takeOne = (token: Hex, to: Hex = SENDER, amount = 0n): Step => [0x0e, enc('address, address, uint256', [token, to, amount])];
const takeAll = (token: Hex): Step => [0x0f, enc('address, uint256', [token, 0n])];
const takePart = (token: Hex, to: Hex, bips: bigint): Step => [0x10, three(token, to, bips)];
const takePair = (a: Hex, b: Hex, to: Hex = SENDER): Step => [0x11, enc('address, address, address', [a, b, to])];
/** All that the router holds. */
const ALL = 2n ** 255n;

const uni = (data: Hex, value = 0n, to: Address = UR) => uniswapPayee(to, data, ME, value);
const read = (data: Hex, value = 0n, to: Address = UR): Decoded => withPayee(decodeTransaction({ to, data, value: value.toString() }), { to, data, value: value.toString() }, ME);
const fee = (share: bigint, to: Address[] = [SERVICE], of: Address[] = [USDC]): SiteFee => ({ share, to, of });

describe('D22: a fee that is a share of the trade', () => {
  const swap = (share: bigint) => execute(v3In(WETH, USDC), exactPortion(USDC, SERVICE, share), sweep(USDC));

  it('up to 1 %: said, and not red', () => {
    expect(FEE_SHARE_MAX).toBe(100n * BIP);
    for (const share of [1n, BIP / 3n, 25n * BIP, 100n * BIP]) {
      expect(uni(swap(share))).toEqual({ kind: 'ok', siteFee: fee(share) });
      const d = read(swap(share));
      expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['caution', [], fee(share)]);
    }
  });

  it('past 1 %, by the least there is: red for the fee alone, up to 5 %', () => {
    for (const share of [100n * BIP + 1n, 101n * BIP, 500n * BIP]) {
      expect(uni(swap(share))).toEqual({ kind: 'other', payee: SERVICE, fee: share, siteFee: fee(share) });
      const d = read(swap(share));
      expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['danger', [{ payee: SERVICE, fee: share }], fee(share)]);
    }
  });

  it('past 5 %: who gets it is one who receives, and the fee is said all the same', () => {
    const share = 500n * BIP + 1n;
    expect(uni(swap(share))).toEqual({ kind: 'other', payee: SERVICE, bigFee: [SERVICE], siteFee: fee(share) });
    expect(payoutsOf(read(swap(share)))).toEqual([{ payee: SERVICE, bigFee: true }]);
    expect(siteFeeOf(read(swap(share)))).toEqual(fee(share));
  });

  it('several are added up, each receiver and each token once', () => {
    const run = (...fees: Step[]) => siteFeeOf(read(execute(v3In(WETH, USDC), v3In(WETH, DAI), ...fees, sweep(USDC), sweep(DAI))));
    // The second is a share of what the first has left: 0.3 % of 99.7 %.
    const both = (one: bigint, two: bigint) => one * BIP + (two * BIP * (FEE_ALL - one * BIP)) / FEE_ALL;
    expect(run(portion(USDC, SERVICE, 30n), portion(USDC, OTHER, 30n))).toEqual(fee(both(30n, 30n), [SERVICE, OTHER]));
    expect(run(portion(USDC, SERVICE, 30n), portion(USDC, SERVICE, 30n))).toEqual(fee(both(30n, 30n)));
    expect(run(portion(USDC, SERVICE, 30n), portion(DAI, SERVICE, 30n))).toEqual(fee(both(30n, 30n), [SERVICE], [USDC, DAI]));
    // Together past 1 %, though each is under it.
    const two = execute(v3In(WETH, USDC), portion(USDC, SERVICE, 60n), portion(USDC, OTHER, 60n), sweep(USDC));
    expect(payoutsOf(read(two))).toEqual([SERVICE, OTHER].map((payee) => ({ payee, fee: both(60n, 60n) })));
    // More than all of it nobody takes, whatever the call says.
    expect(run(portion(USDC, SERVICE, 20_000n), portion(USDC, OTHER, 20_000n))).toEqual(fee(FEE_ALL, [SERVICE, OTHER]));
  });

  it("1 % split between two as Uniswap's SDK splits it is no more than 1 %", () => {
    // 0.85 % to one, and 0.15 % of the whole to the other, which is so much more of what is left.
    for (const [one, two] of [[85n, 15n], [50n, 50n], [1n, 99n], [99n, 1n]]) {
      const later = (two * BIP * FEE_ALL) / (FEE_ALL - one * BIP);
      const read1 = uni(execute(v3In(WETH, USDC), exactPortion(USDC, SERVICE, one * BIP), exactPortion(USDC, OTHER, later), sweep(USDC)));
      expect(read1).toMatchObject({ kind: 'ok', siteFee: { to: [SERVICE, OTHER], of: [USDC] } });
      const { share } = (read1 as { siteFee: SiteFee }).siteFee;
      expect(share <= FEE_SHARE_MAX && share > FEE_SHARE_MAX - 10n).toBe(true);
    }
    expect(uni(execute(v3In(WETH, USDC), portion(USDC, SERVICE, 50n), portion(USDC, OTHER, 51n), sweep(USDC)))).toMatchObject({ kind: 'other' });
  });

  it('nor is 1 % split between more, by any weights: the SDK rounds each part down, and so does the app', () => {
    const gcd = (a: bigint, b: bigint): bigint => (b ? gcd(b, a % b) : a);
    /** Fractions, in their lowest terms, as the SDK has them. */
    const fraction = (n: bigint, d: bigint): [bigint, bigint] => [n / gcd(n, d), d / gcd(n, d)];
    const parts = (weights: readonly bigint[]) => {
      const all = weights.reduce((a, b) => a + b, 0n);
      let left: [bigint, bigint] = [1n, 1n];
      return weights.map((w) => {
        const [n, d] = fraction(w, all * 100n);
        const share = (n * left[1] * FEE_ALL) / (d * left[0]);
        left = fraction(left[0] * d - n * left[1], left[1] * d);
        return share;
      });
    };
    // Those with which each part rounded up came out a trace over 1 %, and every split between two to four up to 5.
    const splits: bigint[][] = [[3n, 1n, 2n], [4n, 2n, 3n], [5n, 3n, 3n]];
    for (let a = 1n; a <= 5n; a++) for (let b = 1n; b <= 5n; b++) for (let c = 0n; c <= 5n; c++) for (let d = 0n; d <= (c ? 5n : 0n); d++) splits.push([a, b, c, d].filter((x) => x > 0n));
    for (const weights of splits) {
      const shares = parts(weights);
      const said = uni(execute(v3In(WETH, USDC), ...shares.map((share, i) => exactPortion(USDC, getAddress(numberToHex(0xfee0 + i, { size: 20 })), share)), sweep(USDC)));
      expect([weights, said?.kind]).toEqual([weights, 'ok']);
      const { share } = (said as { siteFee: SiteFee }).siteFee;
      expect([weights, share <= FEE_SHARE_MAX && share > FEE_SHARE_MAX - 10n]).toEqual([weights, true]);
    }
  });

  it('none: nobody takes one, or the owner does', () => {
    for (const steps of [[v3In(WETH, USDC, SENDER)], [v3In(WETH, USDC), sweep(USDC)], [v3In(WETH, USDC), portion(USDC, SERVICE, 0n), sweep(USDC)], [v3In(WETH, USDC), portion(USDC, ME, 9_000n), sweep(USDC)]]) {
      expect(uni(execute(...steps))).toEqual({ kind: 'ok', siteFee: NONE });
      expect(siteFeeOf(read(execute(...steps)))).toEqual(NONE);
    }
    expect(uni(encodeFunctionData({ abi: parseAbi(['function swapExactETHForTokens(uint256 least, address[] path, address to, uint256 deadline)']), functionName: 'swapExactETHForTokens', args: [1n, [WETH, USDC], ME, 1n] }), E18, V2)).toEqual({ kind: 'ok', siteFee: NONE });
  });

  it('of what is paid with, or of what is bought, by any kind of swap', () => {
    for (const steps of [
      // Taken first, and the rest swapped.
      [fromOwner(USDC, E18), portion(USDC, SERVICE, 25n), v3In(USDC, WETH, SENDER, false, 2n ** 255n)],
      [v3Out(WETH, USDC), portion(USDC, SERVICE, 25n), sweep(USDC)],
      [v2In(WETH, USDC), portion(USDC, SERVICE, 25n), sweep(USDC)],
      [v2Out(WETH, USDC), portion(USDC, SERVICE, 25n), sweep(USDC)],
    ])
      expect(uni(execute(...steps))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP) });
    // Of the coin: what is bought is unwrapped first, or the fee is of its wrapped form.
    expect(uni(execute(v3In(USDC, WETH), unwrap(ROUTER_SELF), portion(ZERO, SERVICE, 25n), sweep(ZERO)))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP, [SERVICE], [ZERO]) });
    expect(uni(execute(v3In(USDC, WETH), portion(WETH, SERVICE, 25n), unwrap()))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP, [SERVICE], [WETH]) });
    // Paid with the coin, of an exact output: what is left of it goes back, and the fee is of the other one.
    expect(uni(execute(wrap(E18), v3Out(WETH, USDC, ROUTER_SELF, false), portion(USDC, SERVICE, 25n), sweep(USDC), unwrap()), E18)).toEqual({ kind: 'ok', siteFee: fee(25n * BIP) });
  });

  it('by SwapRouter and SwapRouter02', () => {
    const abi = parseAbi([
      'function multicall(bytes[] data)',
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) p)',
      'function sweepTokenWithFee(address token, uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
      'function unwrapWETH9WithFee(uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
    ]);
    const run = (from: Address, into: Address, take: (bips: bigint) => Hex) => (bips: bigint) =>
      uni(
        encodeFunctionData({ abi, functionName: 'multicall', args: [[encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: from, tokenOut: into, fee: 500, recipient: ZERO, deadline: 1n, amountIn: E18, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] }), take(bips)]] }),
        0n,
        SWAP01,
      );
    const swept = run(WETH, USDC, (bips) => encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [USDC, 1n, ME, bips, SERVICE] }));
    const unwrapped = run(USDC, WETH, (bips) => encodeFunctionData({ abi, functionName: 'unwrapWETH9WithFee', args: [1n, ME, bips, SERVICE] }));
    expect(swept(100n)).toEqual({ kind: 'ok', siteFee: fee(100n * BIP) });
    expect(unwrapped(100n)).toEqual({ kind: 'ok', siteFee: fee(100n * BIP, [SERVICE], [ZERO]) });
    expect(swept(101n)).toEqual({ kind: 'other', payee: SERVICE, fee: 101n * BIP, siteFee: fee(101n * BIP) });
  });
});

describe('D22: a share that is not one of the trade says nothing of how much is taken', () => {
  /** Red, whoever gets it named as any other, and no share said. */
  const named = (data: Hex, value = 0n, to: Address = UR) => {
    expect(uni(data, value, to)).toEqual({ kind: 'other', payee: SERVICE });
    const d = read(data, value, to);
    expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['danger', [{ payee: SERVICE }], null]);
  };

  it('more than is swapped lies on the router: of all of it, though the most is only sent back', () => {
    // 1 % of ten thousand, beside a swap of a hundred.
    named(execute(fromOwner(USDC, 10_000n), portion(USDC, SERVICE, 100n), v3In(USDC, WETH, SENDER, false, 100n), sweep(USDC)));
    // And with what is bought: the owner's own is put with it.
    named(execute(fromOwner(WETH, 10_000n), v3In(USDC, WETH), portion(WETH, SERVICE, 1n), sweep(WETH)));
    // The coin, and its wrapped form, which are the same money.
    named(execute(portion(ZERO, SERVICE, 100n), wrap(100n), v3In(WETH, USDC, SENDER, false, 2n ** 255n), sweep(ZERO)), E18);
    named(execute(wrap(2n ** 255n), portion(WETH, SERVICE, 100n), v3In(WETH, USDC, SENDER, false, 100n), unwrap()), E18);
    named(execute(v3In(USDC, WETH), wrap(2n ** 255n), portion(WETH, SERVICE, 1n), unwrap()), E18);
  });

  it('what is bought is what was paid with, round in a circle', () => {
    named(execute(v3In(USDC, WETH), v3In(WETH, USDC, ROUTER_SELF, false, 2n ** 255n), portion(USDC, SERVICE, 100n), sweep(USDC)));
    // Without a fee there is none, by whatever way.
    expect(uni(execute(v3In(USDC, WETH), v3In(WETH, USDC, SENDER, false, 2n ** 255n)))).toEqual({ kind: 'ok', siteFee: NONE });
  });

  it('pulled to SwapRouter02', () => {
    const abi = parseAbi(['function multicall(bytes[] data)', 'function pull(address token, uint256 value)', 'function sweepTokenWithFee(address token, uint256 least, uint256 feeBips, address feeRecipient)']);
    named(encodeFunctionData({ abi, functionName: 'multicall', args: [[encodeFunctionData({ abi, functionName: 'pull', args: [USDC, E18] }), encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [USDC, 1n, 1n, SERVICE] })]] }), 0n, SWAP02);
  });
});

describe('D22: what makes a share no share of the trade, way by way', () => {
  const PROXY = getAddress('0x0000000085E102724e78eCd2F45DC9cA239Affad');
  const batch = (token: Hex, amount: bigint): Step => [0x0d, enc('(address, address, uint160, address)[]', [[[ME, UR, amount, token]]])];
  const proxied = (token: Hex, ...steps: Step[]) =>
    encodeFunctionData({ abi: parseAbi(['function execute(address router, address token, uint256 amount, bytes commands, bytes[] inputs, uint256 deadline)']), functionName: 'execute', args: [UR, token as Address, E18, hexOf(steps.map(([c]) => c)), steps.map(([, x]) => x), 9999999999n] });
  const red = (data: Hex, value = 0n, to: Address = UR) => {
    expect(uni(data, value, to)).toEqual({ kind: 'other', payee: SERVICE });
    expect(siteFeeOf(read(data, value, to))).toBeNull();
  };

  // The owner pays with USDC in every way there is, for DAI. Of that DAI a share is one of the trade; of USDC bought with it again it is none.
  const pays: [string, (...rest: Step[]) => Hex, Address?][] = [
    ['V3, exact in', (...rest) => execute(v3In(USDC, DAI), ...rest)],
    ['V3, exact out', (...rest) => execute(v3Out(USDC, DAI), ...rest)],
    ['V2, exact in', (...rest) => execute(v2In(USDC, DAI), ...rest)],
    ['V2, exact out', (...rest) => execute(v2Out(USDC, DAI), ...rest)],
    ['Permit2, then a swap of all', (...rest) => execute(fromOwner(USDC, E18), v3In(USDC, DAI, ROUTER_SELF, false, ALL), ...rest)],
    ['Permit2, a batch', (...rest) => execute(batch(USDC, E18), v3In(USDC, DAI, ROUTER_SELF, false, ALL), ...rest)],
    ['V4, what is owed', (...rest) => execute(v4(oneIn(USDC, DAI, E18), settleAll(USDC), takeOne(DAI, ROUTER_SELF)), ...rest)],
    ['V4, an amount', (...rest) => execute(v4(settle(USDC, E18), pathIn(USDC, E18, hop(DAI)), takeOne(DAI, ROUTER_SELF)), ...rest)],
    ['SwapProxy', (...rest) => proxied(USDC, v3In(USDC, DAI, ROUTER_SELF, false, ALL), ...rest), PROXY],
  ];
  it.each(pays)('paid with by %s', (_, call, to = UR) => {
    // (To the owner by their address: through SwapProxy the caller is that contract.)
    expect(uni(call(portion(DAI, SERVICE, 100n), sweep(DAI, ME)), 0n, to)).toEqual({ kind: 'ok', siteFee: fee(100n * BIP, [SERVICE], [DAI]) });
    red(call(v3In(DAI, USDC, ROUTER_SELF, false, ALL), portion(USDC, SERVICE, 100n), sweep(USDC, ME)), 0n, to);
  });

  it('through SwapProxy, what goes to that contract itself stays there: not read, as at the router', () => {
    const all = (...rest: Step[]) => uni(proxied(USDC, v3In(USDC, DAI, ROUTER_SELF, false, ALL), ...rest), 0n, PROXY);
    expect(all(portion(DAI, SERVICE, 25n), sweep(DAI, ME))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP, [SERVICE], [DAI]) });
    for (const to of [PROXY, SENDER]) {
      expect(all(portion(DAI, to, 25n), sweep(DAI, ME))).toEqual({ kind: 'unread' });
      expect(all(sweep(DAI, to))).toEqual({ kind: 'unread' });
    }
    expect(uni(proxied(USDC, v3In(USDC, DAI, PROXY, false, ALL)), 0n, PROXY)).toEqual({ kind: 'unread' });
    expect(uni(proxied(USDC, v4(settle(USDC, ALL, false), oneIn(USDC, DAI, 0n), takeOne(DAI, PROXY))), 0n, PROXY)).toEqual({ kind: 'unread' });
    // Called by itself, the router knows nothing of that contract: anyone else, who receives.
    expect(uni(execute(v3In(USDC, DAI, PROXY)))).toEqual({ kind: 'other', payee: PROXY });
  });

  it('the coin, and its wrapped form', () => {
    const back = [v3In(DAI, WETH, ROUTER_SELF, false, ALL), portion(WETH, SERVICE, 100n), unwrap()];
    red(execute(wrap(ALL), v3In(WETH, DAI, ROUTER_SELF, false, ALL), ...back), E18);
    red(execute(v3In(WETH, DAI), ...back));
    red(execute(v4(oneIn(ZERO, DAI, E18), settleAll(ZERO), takeOne(DAI, ROUTER_SELF)), ...back), E18);
  });

  // Far more than is swapped is put there, 1 % of it is taken, and the rest comes back to the owner in every way there is.
  const put = fromOwner(USDC, 10_000n);
  const some = v3In(USDC, WETH, SENDER, false, 100n);
  const inV4 = (...rest: Step[]) => execute(v4(settle(USDC, 10_000n), takePart(USDC, SERVICE, 100n), oneIn(USDC, WETH, 100n), takeAll(WETH), ...rest));
  const coin = (...rest: Step[]) => execute(portion(ZERO, SERVICE, 100n), wrap(100n), v3In(WETH, DAI, SENDER, false, 100n), ...rest);
  const wrapped = (...rest: Step[]) => execute(fromOwner(WETH, 10_000n), portion(WETH, SERVICE, 100n), v3In(WETH, DAI, SENDER, false, 100n), ...rest);
  it.each<[string, Hex, bigint?, Address?]>([
    ['a sweep', execute(put, portion(USDC, SERVICE, 100n), some, sweep(USDC))],
    ['a sweep of what a swap that stopped part way has left', execute(put, portion(USDC, SERVICE, 100n), v3In(USDC, WETH, SENDER, false, ALL), sweep(USDC))],
    ['a share, by the hundredth of a percent', execute(put, portion(USDC, SERVICE, 100n), portion(USDC, ME, 9_900n), v3In(USDC, WETH, SENDER, false, ALL))],
    ['a share, by its full precision', execute(put, exactPortion(USDC, SERVICE, 100n * BIP), exactPortion(USDC, SENDER, 9_900n * BIP), v3In(USDC, WETH, SENDER, false, ALL))],
    ["V4's TAKE", inV4(takeOne(USDC))],
    ["V4's TAKE_ALL", inV4(takeAll(USDC))],
    ["V4's TAKE_PAIR", inV4(takePair(DAI, USDC))],
    ["V4's TAKE_PORTION", inV4(takePart(USDC, ME, 10_000n))],
    ['the coin, swept', coin(sweep(ZERO)), E18],
    ['the coin, wrapped for the owner', coin([0x0b, enc('address, uint256', [SENDER, ALL])]), E18],
    ['the wrapped coin, unwrapped', wrapped(unwrap())],
  ])('comes back by %s', (_, data, value = 0n, to = UR) => red(data, value, to));

  it('is bought again on the way of a path, where the next pool may stop and leave it', () => {
    const take = [v3In(USDC, WETH), portion(WETH, SERVICE, 100n)];
    red(execute(...take, v3Through([WETH, USDC, DAI]), sweep(USDC)));
    // By way of another token, or of the coin's two forms, it is the trade's.
    expect(uni(execute(...take, v3Through([WETH, FORK, DAI])))).toEqual({ kind: 'ok', siteFee: fee(100n * BIP, [SERVICE], [WETH]) });
    for (const [at, way] of [[UR, pathIn], [UR23, pathIn23]] as const) {
      const ends = [settleAll(ZERO), takePart(USDC, SERVICE, 25n), takeAll(USDC)];
      expect(uni(execute(v4(way(ZERO, E18, hop(WETH), hop(USDC)), ...ends)), E18, at)).toEqual({ kind: 'ok', siteFee: fee(25n * BIP) });
      red(execute(v4(way(ZERO, E18, hop(DAI), hop(WETH), hop(USDC)), ...ends)), E18, at);
    }
  });

  it('SwapRouter02: by the way of a path, or as a share that is called a fee and goes to the owner', () => {
    const abi = parseAbi([
      'function multicall(bytes[] data)',
      'function pull(address token, uint256 value)',
      'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) p)',
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) p)',
      'function sweepTokenWithFee(address token, uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
    ]);
    const all = (...calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
    const share = (token: Address, bips: bigint, to: Address) => encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [token, 0n, SWAP02, bips, to] });
    const one = (from: Address, into: Address, to: Address, amountIn: bigint) => encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: from, tokenOut: into, fee: 500, recipient: to, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] });
    const through = (...tokens: Address[]) => encodeFunctionData({ abi, functionName: 'exactInput', args: [{ path: longPath(...tokens), recipient: ME, amountIn: 0n, amountOutMinimum: 0n }] });
    const first = [one(USDC, WETH, SWAP02, E18), share(WETH, 100n, SERVICE)];
    red(all(...first, through(WETH, USDC, DAI)), 0n, SWAP02);
    expect(uni(all(...first, through(WETH, FORK, DAI)), 0n, SWAP02)).toEqual({ kind: 'ok', siteFee: fee(100n * BIP, [SERVICE], [WETH]) });
    // 1 % of ten thousand; then 99 % of the rest to the owner, and what little is left swapped.
    const pull = encodeFunctionData({ abi, functionName: 'pull', args: [USDC, 10_000n] });
    red(all(pull, share(USDC, 100n, SERVICE), share(USDC, 9_900n, ME), one(USDC, WETH, ME, 0n)), 0n, SWAP02);
    expect(uni(all(pull, share(USDC, 100n, SERVICE), one(USDC, WETH, ME, 0n)), 0n, SWAP02)).toEqual({ kind: 'ok', siteFee: fee(100n * BIP) });
  });

  it('comes back by an amount of the wrapped coin unwrapped (V2.3 has that)', () => {
    red(execute(fromOwner(WETH, 10_000n), portion(WETH, SERVICE, 100n), v3In(WETH, DAI, SENDER, false, 100n), [0x0f, enc('address, uint256', [SENDER, 9_800n])], unwrap()), 0n, UR23);
  });

  it('the amounts are not looked at: a trade that uses all of it, and leaves nothing to send back, is told', () => {
    expect(uni(execute(put, portion(USDC, SERVICE, 100n), v3In(USDC, WETH, SENDER, false, ALL)))).toEqual({ kind: 'ok', siteFee: fee(100n * BIP) });
    expect(uni(execute(put, portion(USDC, SERVICE, 100n), portion(USDC, ME, 0n), v3In(USDC, WETH, SENDER, false, ALL)))).toEqual({ kind: 'ok', siteFee: fee(100n * BIP) });
  });
});

describe('D22: V4 is paid only when its plan ends: a share of what is bought on credit', () => {
  const red = (...actions: Step[]) => {
    expect(uni(execute(v4(...actions)))).toEqual({ kind: 'other', payee: SERVICE });
    expect(siteFeeOf(read(execute(v4(...actions))))).toBeNull();
  };
  const told = (bips: bigint, of: Address, ...actions: Step[]) => expect(uni(execute(v4(...actions)))).toEqual({ kind: 'ok', siteFee: fee(bips * BIP, [SERVICE], [of]) });
  /** The owner's 100 DAI for USDC; far more USDC sold on credit for WETH, of which a share is taken; the rest of it back into USDC. */
  const [own, lent, part, back] = [oneIn(DAI, USDC, 100n), oneIn(USDC, WETH, 500_000n), takePart(WETH, SERVICE, 100n), oneIn(WETH, USDC, 0n)];
  const ends = [settleAll(DAI), takeAll(USDC)];

  it('round in a circle, by any kind of swap, in any order', () => {
    red(own, lent, part, back, ...ends);
    red(lent, part, back, own, ...ends);
    for (const out of [oneOut(USDC, WETH, 100_000n), pathIn(USDC, 500_000n, hop(WETH)), pathOut(WETH, 100_000n, hop(USDC))]) red(own, out, part, back, ...ends);
    for (const home of [oneOut(WETH, USDC, 400_000n), pathIn(WETH, 0n, hop(USDC)), pathOut(USDC, 400_000n, hop(WETH)), pathOut(USDC, 400_000n, hop(WETH), hop(ZERO))]) red(own, lent, part, home, ...ends);
    // Of any token on the way round, and by a longer way.
    red(own, oneIn(USDC, WETH, 500_000n), oneIn(WETH, ZERO, 0n), takePart(ZERO, SERVICE, 100n), oneIn(ZERO, USDC, 0n), ...ends);
    red(own, takePart(USDC, SERVICE, 100n), lent, back, ...ends);
    // Past 1 % whoever gets it receives, with no share said.
    red(own, lent, takePart(WETH, SERVICE, 200n), back, ...ends);
    // Over several pools in one step, each is a swap: the token on the way is what the share is taken of, or what it is sold back by.
    for (const far of [pathIn(USDC, 500_000n, hop(WETH), hop(FORK)), pathOut(FORK, 100_000n, hop(USDC), hop(WETH))]) red(own, far, part, back, ...ends);
    red(own, lent, part, pathIn(WETH, 0n, hop(USDC), hop(FORK)), ...ends);
  });

  it('an honest plan goes no way twice: told as ever', () => {
    told(100n, USDC, own, takePart(USDC, SERVICE, 100n), ...ends);
    // Two steps, two ways side by side, and a step from the wrapped coin to the coin, which are the same money.
    told(25n, USDC, oneIn(DAI, WETH, 100n), oneIn(WETH, USDC, 0n), takePart(USDC, SERVICE, 25n), ...ends);
    told(25n, USDC, oneIn(DAI, WETH, 50n), oneIn(DAI, ZERO, 50n), oneIn(WETH, USDC, 0n), oneIn(ZERO, USDC, 0n), takePart(USDC, SERVICE, 25n), ...ends);
    told(25n, getAddress(ZERO), oneIn(DAI, WETH, 100n), oneIn(WETH, ZERO, 0n), takePart(ZERO, SERVICE, 25n), settleAll(DAI), takeAll(ZERO));
    // Two ways that cross: what a share is taken of is on no circle, and all of it is paid with the owner's.
    told(25n, USDC, oneIn(DAI, WETH, 50n), oneIn(WETH, FORK, 0n), oneIn(FORK, USDC, 0n), oneIn(DAI, FORK, 50n), oneIn(FORK, WETH, 0n), oneIn(WETH, USDC, 0n), takePart(USDC, SERVICE, 25n), ...ends);
    // Without a share for somebody else a circle takes nothing.
    expect(uni(execute(v4(own, lent, back, ...ends)))).toEqual({ kind: 'ok', siteFee: NONE });
    expect(uni(execute(v4(own, lent, takePart(WETH, SERVICE, 0n), back, ...ends)))).toEqual({ kind: 'ok', siteFee: NONE });
  });

  it('a plan of many ways is read at once', () => {
    // 60 swaps between seven tokens, both ways: as many ways to go as there are ways to put them in order.
    const seven = Array.from({ length: 7 }, (_, i) => numberToHex(0xa0 + i, { size: 20 }));
    const many = Array.from({ length: 60 }, (_, i) => oneIn(seven[i % 7], seven[(i * 3 + 1 + (i % 5)) % 7], 1n));
    const at = performance.now();
    uni(execute(v4(...many, takePart(DAI, SERVICE, 100n))));
    expect(performance.now() - at).toBeLessThan(1_000);
  });
});

describe('D22: others receive besides', () => {
  it('a share is said still, beside who receives', () => {
    const d = read(execute(v3In(WETH, USDC), portion(USDC, SERVICE, 25n), transfer(USDC, THIEF, 5n), sweep(USDC)));
    expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['danger', [{ payee: THIEF }], fee(25n * BIP)]);
    // Past 1 % they receive both, and it is red for more than the fee.
    expect(payoutsOf(read(execute(v3In(WETH, USDC), portion(USDC, SERVICE, 200n), transfer(USDC, THIEF, 5n), sweep(USDC))))).toEqual([{ payee: THIEF }, { payee: SERVICE }]);
  });

  it.each([25n, 200n, 600n])('the one who takes the fee (%s) is paid something else too: not only a fee, and how much is not read', (bips) => {
    const paid = (...more: Step[]) => payoutsOf(read(execute(v3In(WETH, USDC), portion(USDC, SERVICE, bips), ...more)));
    // All that another swap buys, an amount of the same token, and all that is left of it.
    for (const more of [[sweep(USDC), v3In(WETH, DAI, SERVICE)], [transfer(USDC, SERVICE, 5n), sweep(USDC)], [sweep(USDC, SERVICE)]]) {
      expect(paid(...more)).toEqual([{ payee: SERVICE }]);
      expect(siteFeeOf(read(execute(v3In(WETH, USDC), portion(USDC, SERVICE, bips), ...more)))).toEqual(fee(bips * BIP));
    }
    // Beside others too: only who gets nothing but the fee is marked so.
    const two = paid(portion(USDC, OTHER, 1n), sweep(USDC), v3In(WETH, DAI, SERVICE));
    expect(two).toEqual(bips === 25n ? [{ payee: SERVICE }] : [{ payee: SERVICE }, { payee: OTHER, ...(bips === 600n ? { bigFee: true } : null) }]);
  });

  it.each([25n, 200n, 600n])('and where a position of theirs is added to, by what the chain says (a fee of %s)', (bips) => {
    const abi = parseAbi([
      'function multicall(bytes[] data)',
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) p)',
      'function sweepTokenWithFee(address token, uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
      'function pull(address token, uint256 value)',
      'function increaseLiquidity((address token0, address token1, uint256 tokenId, uint256 amount0Min, uint256 amount1Min) p)',
      'function sweepToken(address token, uint256 least)',
    ]);
    const data = encodeFunctionData({
      abi,
      functionName: 'multicall',
      args: [
        [
          encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: getAddress(ROUTER_SELF), amountIn: E18, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] }),
          encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [USDC, 1n, ME, bips, SERVICE] }),
          encodeFunctionData({ abi, functionName: 'pull', args: [DAI, 1000n] }),
          encodeFunctionData({ abi, functionName: 'increaseLiquidity', args: [{ token0: DAI, token1: THIEF, tokenId: 7n, amount0Min: 0n, amount1Min: 0n }] }),
          encodeFunctionData({ abi, functionName: 'sweepToken', args: [DAI, 0n] }),
        ],
      ],
    });
    const tx = { to: SWAP02, data, value: '0' };
    const d = read(data, 0n, SWAP02);
    expect(positionsToCheck(d, tx, ME)).toHaveLength(1);
    const alone = bips === 25n ? [] : [{ payee: SERVICE, ...(bips === 600n ? { bigFee: true } : { fee: bips * BIP }) }];
    expect(payoutsOf(withPositionOwners(d, { kind: 'mine' }))).toEqual(alone);
    expect(payoutsOf(withPositionOwners(d, { kind: 'other', owner: SERVICE }))).toEqual([{ payee: SERVICE, ...(bips === 25n ? null : { more: true }) }]);
    // Nobody answered: the share was read all the same, and has nothing to do with that question.
    for (const silent of [true, undefined] as const) {
      const open = withPositionOwners(d, { kind: 'unknown', ...(silent ? { silent } : null) });
      expect([riskOf(open), siteFeeOf(open)]).toEqual(['danger', silent ? fee(bips * BIP) : null]);
    }
  });

  it('that nobody takes a fee is not said while nobody answers who else receives', () => {
    const d = read(execute(v3In(WETH, USDC, SENDER)));
    expect(siteFeeOf(d)).toEqual(NONE);
    expect(siteFeeOf(withPositionOwners(d, { kind: 'unknown', silent: true }))).toBeNull();
  });

  it('where the call names no share, nobody can say that there is none: an amount of its own may be one', () => {
    const d = read(execute(v3In(WETH, USDC), transfer(USDC, SERVICE, 5n), sweep(USDC)));
    expect([riskOf(d), siteFeeOf(d)]).toEqual(['danger', null]);
  });
});

describe("D22: a V4 pool's own code may take a part, and how much does not stand in the call", () => {
  const [paid, got] = [settleAll(WETH), takeAll(USDC)];
  const [plain, plainOut]: Hex[] = [`0x${'0'.repeat(40)}`, `0x${'0'.repeat(36)}3ff0`];
  /** Any of the last bits of the hook's address that let it take of a swap (Hooks.sol): before it, after it, or both. */
  const takers: Hex[] = [8, 4, 12, 0x3fff].map((n) => numberToHex((0xabcdn << 16n) | BigInt(n), { size: 20 }));
  const swaps: Record<string, (hook: Hex) => Step> = {
    'exact in, one pool': (hook) => oneIn(WETH, USDC, E18, hook),
    'exact in, a path': (hook) => pathIn(WETH, E18, hop(DAI), hop(USDC, hook)),
    'exact in, the first of a path': (hook) => pathIn(WETH, E18, hop(DAI, hook), hop(USDC)),
    'exact out, one pool': (hook) => oneOut(WETH, USDC, 1000n, hook),
    'exact out, a path': (hook) => pathOut(USDC, 1000n, hop(WETH, hook), hop(DAI)),
    'exact out, the last of a path': (hook) => pathOut(USDC, 1000n, hop(WETH), hop(DAI, hook)),
  };
  const run = (...actions: Step[]) => execute(v4(...actions));

  it.each(Object.entries(swaps))('%s', (_, step) => {
    for (const hook of [plain, plainOut]) expect(uni(run(step(hook), paid, got))).toEqual({ kind: 'ok', siteFee: NONE });
    for (const hook of takers) {
      expect(uni(run(step(hook), paid, got))).toEqual({ kind: 'ok' });
      const d = read(run(step(hook), paid, got));
      // Not red for it, as before: an exchange's own pools have such code too. But never 「なし」.
      expect([riskOf(d), siteFeeOf(d)]).toEqual(['caution', null]);
    }
  });

  it("a site's own share is said beside it", () => {
    const portionOf = takePart(USDC, SERVICE, 25n);
    expect(uni(run(swaps['exact in, one pool'](takers[0]), paid, portionOf, got))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP) });
    expect(uni(run(swaps['exact in, one pool'](plain), paid, portionOf, got))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP) });
  });

  it('of what is put into a position, by the pool that the call names; and never told of one it names by its number', () => {
    const modify = (...actions: Step[]) => encodeFunctionData({ abi: parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']), functionName: 'modifyLiquidities', args: [v4Plan(actions), 1n] });
    const mint = (hook: Hex): Step => [0x02, enc(`address, address, uint24, int24, address, int24, int24, uint256, uint128, uint128, address, bytes`, [USDC, WETH, 500, 10, hook, -10, 10, E18, E18, E18, ME, '0x'])];
    const settlePair: Step = [0x0d, enc('address, address', [USDC, WETH])];
    const at = (n: number): Hex => numberToHex((0xabcdn << 16n) | BigInt(n), { size: 20 });
    expect(uni(modify(mint(plain), settlePair), 0n, PM4)).toEqual({ kind: 'ok', siteFee: NONE });
    // (The bits of a swap say nothing of what is put in.)
    expect(uni(modify(mint(at(12)), settlePair), 0n, PM4)).toEqual({ kind: 'ok', siteFee: NONE });
    expect(uni(modify(mint(at(2)), settlePair), 0n, PM4)).toEqual({ kind: 'ok' });
    const byNumber = (action: number): Step => [action, enc('uint256, uint256, uint128, uint128, bytes', [7n, E18, 0n, 0n, '0x'])];
    // Taken out of, or given up.
    for (const action of [0x01, 0x03]) expect(uni(modify(byNumber(action), takePair(USDC, WETH)), 0n, PM4)).toEqual({ kind: 'ok' });
    // Added to: whose it is, is asked besides.
    for (const action of [0x00, 0x04]) expect(uni(modify(byNumber(action), settlePair), 0n, PM4)).toEqual({ kind: 'ok', positions: [{ tokenId: 7n, via: PM4, router: false }] });
  });
});

describe('D22: 「なし」 only where nothing goes astray', () => {
  /** V2's pair of two tokens, on Ethereum. */
  const pair = (a: Address, b: Address) => {
    const [x, y] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
    return getCreate2Address({ from: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f', salt: keccak256(encodePacked(['address', 'address'], [x, y])), bytecodeHash: '0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f' });
  };
  const paid = (a: Address, b: Address): Step => [0x08, enc('address, uint256, uint256, address[], bool', [SENDER, 0n, 1n, [a, b], false])];

  it('a swap that pays the V2 pair the next one swaps from; not one that pays a pair of other tokens', () => {
    expect(uni(execute(v3In(USDC, WETH, pair(WETH, DAI)), paid(WETH, DAI)))).toEqual({ kind: 'ok', siteFee: NONE });
    // The pair holds more WETH than it knows of, for anyone to take out: a swap of THIEF's own token does not use it.
    expect(uni(execute(v3In(USDC, WETH, pair(THIEF, WETH)), paid(THIEF, WETH)))).toEqual({ kind: 'other', payee: pair(THIEF, WETH) });
    expect(siteFeeOf(read(execute(v3In(USDC, WETH, pair(THIEF, WETH)), paid(THIEF, WETH))))).toBeNull();
  });

  it("a route over V4 or V3, then V2, as Uniswap's SDK writes it: the pair is paid directly, and nobody receives", () => {
    const next = (amount: bigint, a: Address, b: Address, to: Hex = SENDER, byOwner = false): Step => [0x08, enc('address, uint256, uint256, address[], bool', [to, amount, 1n, [a, b], byOwner])];
    const inV4 = (to: Hex, way = pathIn) => v4(settle(USDC, E18), way(USDC, 0n, hop(WETH), hop(DAI)), takeOne(DAI, to));
    expect(uni(execute(inV4(pair(DAI, FORK), pathIn23), next(0n, DAI, FORK)), 0n, UR23)).toEqual({ kind: 'ok', siteFee: NONE });
    const taken = [portion(FORK, SERVICE, 25n), sweep(FORK)];
    // 0, 「paid already」, or all that the router holds, as older ones wrote it.
    for (const first of [inV4(pair(DAI, FORK)), v3In(USDC, DAI, pair(DAI, FORK))])
      for (const amount of [0n, ALL]) {
        expect(uni(execute(first, next(amount, DAI, FORK)))).toEqual({ kind: 'ok', siteFee: NONE });
        expect(uni(execute(first, next(amount, DAI, FORK, ROUTER_SELF), ...taken))).toEqual({ kind: 'ok', siteFee: fee(25n * BIP, [SERVICE], [FORK]) });
        const d = read(execute(first, next(amount, DAI, FORK)));
        expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['caution', [], NONE]);
      }
    // Not to a pair of other tokens, nor with another step between, nor where the owner pays the next one, nor the coin.
    const lost = (...steps: Step[]) => expect(uni(execute(...steps))).toMatchObject({ kind: 'other', payee: expect.any(String) });
    lost(inV4(pair(DAI, WETH)), next(0n, DAI, FORK));
    lost(inV4(pair(DAI, FORK)), next(0n, FORK, DAI));
    lost(inV4(pair(DAI, FORK)), sweep(DAI), next(0n, DAI, FORK));
    lost(inV4(pair(DAI, FORK)));
    lost(inV4(pair(DAI, FORK)), next(ALL, DAI, FORK, SENDER, true));
    lost(v4(oneIn(USDC, ZERO, E18), settleAll(USDC), takeOne(ZERO, pair(WETH, FORK))), next(0n, WETH, FORK));
    // To somebody else in the end: they receive, and not the pair.
    expect(uni(execute(inV4(pair(DAI, FORK)), next(0n, DAI, FORK, THIEF)))).toEqual({ kind: 'other', payee: THIEF });
  });

  it('what is paid before it is owed is a credit: 「all that is owed」 then uses up nothing', () => {
    const plan = v4(settle(ZERO, 100n, false), oneIn(ZERO, USDC, 100n), settle(ZERO, 0n, false), takeAll(USDC));
    expect(uni(execute(plan), 100n)).toEqual({ kind: 'ok', siteFee: NONE });
    // The other half stays on the router, for anyone.
    expect(uni(execute(plan), 200n)).toEqual({ kind: 'unread' });
    expect(uni(execute(plan, sweep(ZERO)), 200n)).toEqual({ kind: 'ok', siteFee: NONE });
    // Paid as it falls due.
    const due = v4(oneIn(ZERO, USDC, 100n), settle(ZERO, 100n, false), oneIn(ZERO, USDC, 100n), settle(ZERO, 0n, false), takeAll(USDC));
    expect(uni(execute(due), 200n)).toEqual({ kind: 'ok', siteFee: NONE });
  });

  it("SwapRouter pays the wrapped coin out of the coin that lies there, and the wrapped coin stays", () => {
    const abi = parseAbi([
      'function multicall(bytes[] data)',
      'function pull(address token, uint256 value)',
      'function refundETH()',
      'function unwrapWETH9(uint256 least, address recipient)',
      'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) p)',
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) p)',
      'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96) p)',
    ]);
    const run = (value: bigint, ...calls: Hex[]) => uni(encodeFunctionData({ abi, functionName: 'multicall', args: [calls] }), value, SWAP02);
    const one = (amountIn: bigint) => encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: ME, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }] });
    const some = encodeFunctionData({ abi, functionName: 'exactOutputSingle', args: [{ tokenIn: WETH, tokenOut: USDC, fee: 500, recipient: ME, amountOut: 5n, amountInMaximum: 200n, sqrtPriceLimitX96: 0n }] });
    const through = encodeFunctionData({ abi, functionName: 'exactInput', args: [{ path: longPath(USDC, WETH, DAI), recipient: ME, amountIn: 100n, amountOutMinimum: 0n }] });
    const pull = encodeFunctionData({ abi, functionName: 'pull', args: [WETH, 100n] });
    const refund = encodeFunctionData({ abi, functionName: 'refundETH' });
    const unwrapped = encodeFunctionData({ abi, functionName: 'unwrapWETH9', args: [0n, ME] });
    const none = { kind: 'ok', siteFee: NONE };
    // The owner's own wrapped coin put there and swapped, with the coin beside it: it is the coin that pays.
    expect(run(200n, pull, one(0n), refund)).toEqual({ kind: 'unread' });
    expect(run(200n, pull, one(0n), refund, unwrapped)).toEqual(none);
    expect(run(0n, pull, one(0n))).toEqual(none);
    // The same on the way of a path.
    expect(run(200n, through, refund)).toEqual({ kind: 'unread' });
    expect(run(200n, through, refund, unwrapped)).toEqual(none);
    expect(run(0n, through)).toEqual(none);
    // As Uniswap's own site pays with the coin: exact in uses all of it, and exact out sends back the rest.
    expect(run(100n, one(100n))).toEqual(none);
    expect(run(200n, one(100n), one(100n))).toEqual(none);
    expect(run(200n, some, refund)).toEqual(none);
    expect(run(200n, some)).toEqual({ kind: 'unread' });
  });

  it("a fee sent to SwapRouter itself stays there, for whoever sweeps next: read as what is left on it", () => {
    const abi = parseAbi([
      'function multicall(bytes[] data)',
      'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) p)',
      'function sweepTokenWithFee(address token, uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
      'function unwrapWETH9WithFee(uint256 least, address recipient, uint256 feeBips, address feeRecipient)',
    ]);
    const swap = (into: Address) => encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [{ tokenIn: DAI, tokenOut: into, fee: 500, recipient: getAddress(ROUTER_SELF), amountIn: E18, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    const run = (...calls: Hex[]) => uni(encodeFunctionData({ abi, functionName: 'multicall', args: [calls] }), 0n, SWAP02);
    const [swept, unwrapped] = [(to: Address, bips = 100n) => encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [USDC, 1n, ME, bips, to] }), (to: Address, bips = 100n) => encodeFunctionData({ abi, functionName: 'unwrapWETH9WithFee', args: [1n, ME, bips, to] })];
    for (const [into, end] of [[USDC, swept], [WETH, unwrapped]] as const) {
      expect(run(swap(into), end(SWAP02))).toEqual({ kind: 'unread' });
      expect(run(swap(into), end(SWAP02, 0n))).toEqual({ kind: 'ok', siteFee: NONE });
      expect(run(swap(into), end(ME))).toEqual({ kind: 'ok', siteFee: NONE });
      expect(run(swap(into), end(SERVICE))).toEqual({ kind: 'ok', siteFee: fee(100n * BIP, [SERVICE], [into === WETH ? getAddress(ZERO) : USDC]) });
    }
    // Swept once more, nothing is left.
    expect(run(swap(USDC), swept(SWAP02), swept(ME))).toEqual({ kind: 'ok', siteFee: NONE });
  });
});

describe('D22: the routers of other exchanges, made as Uniswap’s', () => {
  const call = (signature: string, args: unknown[]) => {
    const types = signature.slice(signature.indexOf('(') + 1, -1);
    return concatHex([toFunctionSelector(`function ${signature}`), enc(types, args)]);
  };
  const HERE = ROUTER_SELF;
  const swap = (into: Address, to: Hex = HERE) => call('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))', [[DAI, into, 500, to, E18, 0n, 0n]]);
  const multicall = (...calls: Hex[]) => call('multicall(uint256,bytes[])', [1n, calls]);
  const forms: [string, Address, Address, (bips: bigint, to?: Address) => Hex][] = [
    ['unwrapWETH9WithFee, to a named one', WETH, getAddress(ZERO), (bips, to = SERVICE) => call('unwrapWETH9WithFee(uint256,address,uint256,address)', [0n, ME, bips, to])],
    ['unwrapWNativeTokenWithFee', WETH, getAddress(ZERO), (bips, to = SERVICE) => call('unwrapWNativeTokenWithFee(uint256,address,uint256,address)', [0n, ME, bips, to])],
    ['sweepTokenWithFee, to a named one', USDC, USDC, (bips, to = SERVICE) => call('sweepTokenWithFee(address,uint256,address,uint256,address)', [USDC, 0n, ME, bips, to])],
    ['unwrapWETH9WithFee', WETH, getAddress(ZERO), (bips, to = SERVICE) => call('unwrapWETH9WithFee(uint256,uint256,address)', [0n, bips, to])],
    ['sweepTokenWithFee', USDC, USDC, (bips, to = SERVICE) => call('sweepTokenWithFee(address,uint256,uint256,address)', [USDC, 0n, bips, to])],
  ];

  it.each(forms)('%s: the share that the call names', (_, into, of, take) => {
    const run = (bips: bigint, to?: Address) => read(multicall(swap(into), take(bips, to)), 0n, FORK);
    for (const bips of [1n, 100n]) expect([riskOf(run(bips)), payoutsOf(run(bips)), siteFeeOf(run(bips))]).toEqual(['caution', [], fee(bips * BIP, [SERVICE], [of])]);
    expect([riskOf(run(101n)), payoutsOf(run(101n)), siteFeeOf(run(101n))]).toEqual(['danger', [{ payee: SERVICE, fee: 101n * BIP }], fee(101n * BIP, [SERVICE], [of])]);
    expect([riskOf(run(501n)), payoutsOf(run(501n)), siteFeeOf(run(501n))]).toEqual(['danger', [{ payee: SERVICE, bigFee: true }], fee(501n * BIP, [SERVICE], [of])]);
    // The owner's own is nobody's fee; and that nobody takes one is not said of a contract whose code nobody has read.
    expect([riskOf(run(100n, ME)), siteFeeOf(run(100n, ME))]).toEqual(['caution', null]);
  });

  it('also where it is the whole of the call', () => {
    expect(siteFeeOf(read(forms[4][3](30n), 0n, FORK))).toEqual(fee(30n * BIP));
    expect(payoutsOf(read(forms[4][3](200n), 0n, FORK))).toEqual([{ payee: SERVICE, fee: 200n * BIP }]);
  });

  it('beside somebody who receives: both', () => {
    const d = read(multicall(swap(USDC), forms[4][3](200n), swap(WETH, THIEF)), 0n, FORK);
    expect([riskOf(d), payoutsOf(d).map((x) => x.payee).sort(), siteFeeOf(d)]).toEqual(['danger', [THIEF, SERVICE].sort(), fee(200n * BIP)]);
    expect(payoutsOf(d).every((x) => x.fee === undefined)).toBe(true);
  });

  it.each([100n, 200n, 600n])('the one who takes the fee (%s) is paid something else too', (bips) => {
    expect(payoutsOf(read(multicall(swap(USDC), forms[4][3](bips), swap(WETH, SERVICE)), 0n, FORK))).toEqual([{ payee: SERVICE, ...(bips === 600n ? { more: true } : null) }]);
  });

  it('what is bought is what was paid with, round in a circle: no share of the trade, as at Uniswap', () => {
    const one = (from: Address, into: Address, amount = E18, to: Hex = HERE) => call('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))', [[from, into, 500, to, amount, 0n, 0n]]);
    const many = (name: string, bytes: Hex, to: Hex = HERE) => call(`${name}((bytes,address,uint256,uint256))`, [[bytes, to, E18, 0n]]);
    const list = (name: string, tokens: Address[], amount = E18) => call(`${name}(uint256,uint256,address[],address)`, [amount, 0n, tokens, HERE]);
    const stable = (tokens: Address[], amount = E18) => call('exactInputStableSwap(address[],uint256[],uint256,uint256,address)', [tokens, tokens.map(() => 0n), amount, 0n, HERE]);
    const through = (...tokens: Address[]) => encodePacked(['address', 'uint24', 'address', 'uint24', 'address'], [tokens[0], 500, tokens[1], 500, tokens[2]]);
    const [swept, unwrapped] = [forms[4][3](100n), forms[3][3](100n)];
    /** To the owner, who pays for each: the second pool stops part way, and what it was to take is swept with the fee. */
    const past = (...tokens: Address[]) => many('exactInput', through(...tokens), ME);
    const sweptOf = (token: Address) => call('sweepTokenWithFee(address,uint256,uint256,address)', [token, 0n, 100n, SERVICE]);
    const circles: Hex[][] = [
      [past(USDC, DAI, WETH), sweptOf(DAI), past(DAI, USDC, FORK), call('sweepToken(address,uint256)', [USDC, 0n])],
      // A byte, or a token of the site's own, behind the last pool: the router passes over it, and it hides what is paid with.
      ...(['0x00', THIEF] as Hex[]).map((more) => [many('exactOutput', concatHex([path(DAI, USDC), more])), sweptOf(DAI), many('exactOutput', concatHex([path(USDC, DAI), more]), ME)]),
      [one(USDC, WETH), one(WETH, USDC, 0n), swept],
      [one(USDC, DAI), one(DAI, WETH, 0n), one(WETH, USDC, 0n), swept],
      [many('exactInput', through(USDC, WETH, USDC)), swept],
      [many('exactOutput', through(USDC, WETH, USDC)), swept],
      [list('swapExactTokensForTokens', [USDC, WETH, USDC]), swept],
      [list('swapTokensForExactTokens', [USDC, WETH, USDC]), swept],
      [stable([USDC, DAI]), stable([DAI, USDC], 0n), swept],
      [one(WETH, USDC), one(USDC, WETH, 0n), unwrapped],
    ];
    for (const calls of circles) {
      const d = read(multicall(...calls), 0n, FORK);
      expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['danger', [{ payee: SERVICE }], null]);
    }
    // One way only, in one step or several, also by the way back of an exact output's path.
    const honest: Hex[][] = [
      // (Algebra's kind: with who made the pool, or without.)
      [many('exactOutput', concatHex([USDC, DAI])), swept],
      [many('exactOutput', concatHex([USDC, THIEF, DAI])), swept, forms[1][3](0n)],
      [one(DAI, WETH), one(WETH, USDC, 0n), swept],
      [many('exactInput', through(DAI, WETH, USDC)), swept],
      [many('exactOutput', through(USDC, WETH, DAI)), swept],
      [list('swapExactTokensForTokens', [DAI, WETH, USDC]), swept],
      [one(DAI, USDC), one(WETH, USDC), swept],
    ];
    for (const calls of honest) {
      const d = read(multicall(...calls), 0n, FORK);
      expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['caution', [], fee(100n * BIP)]);
    }
  });

  it('the coin sent along is paid with too: such a router pays the wrapped coin out of it, and what was meant for that stays there', () => {
    const one = (from: Address, into: Address, amount = E18) => call('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))', [[from, into, 500, HERE, amount, 0n, 0n]]);
    const round = call('exactInput((bytes,address,uint256,uint256))', [[encodePacked(['address', 'uint24', 'address', 'uint24', 'address'], [WETH, 500, USDC, 500, WETH]), HERE, 0n, 0n]]);
    // All the wrapped coin that the first swap brings is swapped on, by its amount; the coin sent along pays for it, and the fee is taken of both.
    const twice = [one(DAI, WETH), round, forms[3][3](50n)];
    const seen = (calls: Hex[], value: bigint) => ((d: Decoded) => [riskOf(d), payoutsOf(d).map((x) => x.payee), siteFeeOf(d)])(read(multicall(...calls), value, FORK));
    expect(seen(twice, E18)).toEqual(['danger', [SERVICE], null]);
    expect(seen(twice, 0n)).toEqual(['caution', [], fee(50n * BIP, [SERVICE], [getAddress(ZERO)])]);
    // The coin for a token, as every such exchange writes it, with what was not used of it sent back.
    const honest = [one(WETH, USDC), forms[4][3](50n), toFunctionSelector('function refundETH()')];
    expect(seen(honest, E18)).toEqual(['caution', [], fee(50n * BIP)]);
  });

  it('a fee sent to the contract itself stays there, for anyone: who receives is that contract, and it is no fee', () => {
    for (const [, into, , take] of forms) {
      for (const bips of [100n, 300n]) {
        const d = read(multicall(swap(into), take(bips, FORK)), 0n, FORK);
        expect([riskOf(d), payoutsOf(d), siteFeeOf(d)]).toEqual(['danger', [{ payee: FORK }], null]);
      }
      // Of nothing, nothing stays.
      expect(payoutsOf(read(multicall(swap(into), take(0n, FORK)), 0n, FORK))).toEqual([]);
    }
  });

  it("the owner's own put there too: no share of the trade, so red with who gets it", () => {
    for (const put of [call('pull(address,uint256)', [USDC, E18]), call('wrapETH(uint256)', [E18])]) {
      const d = read(multicall(put, swap(USDC), forms[4][3](1n)), 0n, FORK);
      expect([riskOf(d), siteFeeOf(d)]).toEqual(['danger', null]);
      expect(payoutsOf(d).map((x) => x.payee)).toContain(SERVICE);
    }
  });
});

describe('D22: what every other request says of a fee', () => {
  const plain = (to: Address, data: Hex, value = 0n) => read(data, value, to);
  const erc20 = parseAbi(['function transfer(address to, uint256 amount)', 'function approve(address to, uint256 amount)', 'function transferFrom(address a, address b, uint256 amount)', 'function setApprovalForAll(address to, bool yes)', 'function deposit() payable', 'function withdraw(uint256 amount)', 'function multicall(bytes[] data)']);
  const f = (functionName: 'transfer' | 'approve' | 'transferFrom' | 'setApprovalForAll' | 'deposit' | 'withdraw' | 'multicall', args: unknown[] = []) => encodeFunctionData({ abi: erc20, functionName, args } as never);

  it('none of a send, an allowance or a move, nor where the coin is wrapped or unwrapped', () => {
    for (const d of [
      plain(THIEF, '0x', E18),
      plain(USDC, f('transfer', [THIEF, 1n])),
      plain(USDC, f('approve', [THIEF, 1n])),
      plain(USDC, f('approve', [THIEF, 0n])),
      plain(USDC, f('transferFrom', [ME, THIEF, 1n])),
      plain(USDC, f('setApprovalForAll', [THIEF, true])),
      plain(WETH, f('deposit'), E18),
      plain(WETH, f('withdraw', [E18])),
      plain(FORK, f('multicall', [[f('transfer', [THIEF, 1n]), f('approve', [THIEF, 1n])]])),
    ])
      expect(siteFeeOf(d)).toEqual(NONE);
  });

  it('not known of anything else: never 「なし」', () => {
    for (const d of [
      // A contract whose code nobody has read, whatever it is called.
      plain(FORK, '0x12345678'),
      plain(FORK, f('deposit'), E18),
      plain(FORK, f('withdraw', [1n])),
      plain(FORK, f('multicall', [[f('transfer', [THIEF, 1n]), '0x12345678']])),
      // The coin goes along with calls that take none: to a contract nobody has read.
      plain(FORK, f('multicall', [[f('approve', [THIEF, 0n])]]), 1n),
      plain(FORK, f('multicall', [[f('transfer', [ME, 1n]), f('approve', [THIEF, 1n])]]), E18),
      // Or with what is shaped as a send.
      plain(WETH, f('transfer', [THIEF, 1n]), E18),
      // Uniswap's, but not read: 'router'.
      plain(UR, '0xdeadbeef'),
      plain(UR, execute([0x11, '0x'])),
      { kind: 'deploy', value: 0n } as Decoded,
      { kind: 'message', text: 'hello' } as Decoded,
    ])
      expect(siteFeeOf(d)).toBeNull();
  });

  it('a call read to take none, and red for something else after all: not known', () => {
    const d = read(execute(v3In(WETH, USDC, SENDER)));
    expect(siteFeeOf(d)).toEqual(NONE);
    expect(siteFeeOf({ ...d, redFlag: 'router' } as Decoded)).toBeNull();
    expect(siteFeeOf({ ...d, redFlag: 'elsewhere' } as Decoded)).toBeNull();
  });
});

describe('D22: who is paid is called with data, which nobody has read', () => {
  const abi = parseAbi([
    'function transfer(address, uint256)',
    'function transfer(address, uint256, bytes)',
    'function transfer(address, uint256, bytes, string)',
    'function transferAndCall(address, uint256)',
    'function transferAndCall(address, uint256, bytes)',
    'function transferAndCall(address, uint256, bytes4, bytes)',
    'function transferWithData(address, uint256, bytes)',
    'function transferWithReference(address, uint256, string)',
    'function transferByPartition(bytes32, address, uint256, bytes)',
    'function transferByPartition(bytes32, address, address, uint256, bytes, bytes)',
    'function send(address, uint256, bytes)',
    'function approve(address, uint256)',
    'function approveAndCall(address, uint256)',
    'function approveAndCall(address, uint256, bytes)',
    'function approveAndCallWithSender(address, uint256, bytes4, bytes)',
    'function paidCall(address, uint256, bytes)',
    'function setApprovalForAll(address, bool)',
    'function transferFrom(address, address, uint256)',
    'function transferFromAndCall(address, address, uint256)',
    'function transferFromAndCall(address, address, uint256, bytes)',
    'function transferFromWithData(address, address, uint256, bytes)',
    'function operatorSend(address, address, uint256, bytes, bytes)',
    'function safeTransferFrom(address, address, uint256)',
    'function safeTransferFrom(address, address, uint256, bytes)',
    'function safeTransferFrom(address, address, uint256, uint256, bytes)',
    'function safeBatchTransferFrom(address, address, uint256[], uint256[], bytes)',
    'function safeBatchTransferFrom(address, address, uint256[], bytes)',
    'function batchTransferFrom(address, address, uint256[], bytes)',
    'function safeTransferManyFrom(address, address, uint256[], bytes)',
    'function multicall(bytes[])',
  ]);
  /** One of the functions, by its name and how many words it takes. */
  const run = (signature: string, args: unknown[]) => {
    const item = abi.find((x) => `${x.name}(${x.inputs.map((i) => i.type).join()})` === signature)!;
    return encodeFunctionData({ abi: [item], args } as never) as Hex;
  };
  const [A, U, B, PART] = [THIEF, 5n, '0x12345678', `0x${'01'.repeat(32)}`] as const;
  const withData: [string, (data: Hex) => unknown[]][] = [
    ['transfer(address,uint256,bytes)', (x) => [A, U, x]],
    ['transferAndCall(address,uint256,bytes)', (x) => [A, U, x]],
    ['transferWithData(address,uint256,bytes)', (x) => [A, U, x]],
    ['transferByPartition(bytes32,address,uint256,bytes)', (x) => [PART, A, U, x]],
    ['transferByPartition(bytes32,address,address,uint256,bytes,bytes)', (x) => [PART, ME, A, U, x, '0x']],
    ['send(address,uint256,bytes)', (x) => [A, U, x]],
    ['approveAndCall(address,uint256,bytes)', (x) => [A, U, x]],
    ['paidCall(address,uint256,bytes)', (x) => [A, U, x]],
    ['transferFromAndCall(address,address,uint256,bytes)', (x) => [ME, A, U, x]],
    ['transferFromWithData(address,address,uint256,bytes)', (x) => [ME, A, U, x]],
    ['operatorSend(address,address,uint256,bytes,bytes)', (x) => [ME, A, U, x, '0x']],
    ['safeTransferFrom(address,address,uint256,bytes)', (x) => [ME, A, U, x]],
    ['safeTransferFrom(address,address,uint256,uint256,bytes)', (x) => [ME, A, 7n, 1n, x]],
    ['safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)', (x) => [ME, A, [7n, 8n], [1n, 1n], x]],
    ['safeBatchTransferFrom(address,address,uint256[],bytes)', (x) => [ME, A, [7n, 8n], x]],
    ['batchTransferFrom(address,address,uint256[],bytes)', (x) => [ME, A, [7n, 8n], x]],
    ['safeTransferManyFrom(address,address,uint256[],bytes)', (x) => [ME, A, [7n, 8n], x]],
    // Those that have a second word of it (audit A4-J281): their receiver gets both.
    ['operatorSend(address,address,uint256,bytes,bytes)', (x) => [ME, A, U, '0x', x]],
    ['transferByPartition(bytes32,address,address,uint256,bytes,bytes)', (x) => [PART, ME, A, U, '0x', x]],
  ];
  const KINDS = ['send-token', 'approve', 'move'];

  it.each(withData)('%s: not known with any, none without', (signature, args) => {
    const [some, none] = [B, '0x'].map((x) => read(run(signature, args(x as Hex)), 0n, USDC));
    expect([KINDS.includes(some.kind), KINDS.includes(none.kind)]).toEqual([true, true]);
    expect([siteFeeOf(some), siteFeeOf(none)]).toEqual([null, NONE]);
    expect(some).toMatchObject({ withData: true });
    expect(none).not.toHaveProperty('withData');
    // Among several calls as alone.
    const both = (one: Hex) => siteFeeOf(read(encodeFunctionData({ abi, functionName: 'multicall', args: [[run('transfer(address,uint256)', [A, U]), one]] }), 0n, USDC));
    expect([both(run(signature, args(B))), both(run(signature, args('0x')))]).toEqual([null, NONE]);
    // Bytes that are all 0 are none (audit A4-J282): some sites write it so. One that is not among them is something.
    for (const x of ['0x00', `0x${'00'.repeat(40)}`] as const) expect(siteFeeOf(read(run(signature, args(x)), 0n, USDC))).toEqual(NONE);
    for (const x of ['0x0001', `0x${'00'.repeat(39)}01`] as const) expect(siteFeeOf(read(run(signature, args(x)), 0n, USDC))).toBeNull();
    // Its length pointed to where there is none, or far outside: not known, and read at once.
    const data = run(signature, args(B));
    const at = [...data.slice(10).matchAll(/.{64}/g)].findLastIndex(([x], i) => i < args('0x').length && BigInt(`0x${x}`) === BigInt((data.length - 10) / 64 - 2) * 32n);
    if (at < 0) return;
    for (const to of ['f'.repeat(64), numberToHex(2n ** 40n, { size: 32 }).slice(2), numberToHex((data.length - 10) / 2, { size: 32 }).slice(2)]) {
      const d = read(`${data.slice(0, 10 + at * 64)}${to}${data.slice(10 + (at + 1) * 64)}` as Hex, 0n, USDC);
      if (KINDS.includes(d.kind)) expect(siteFeeOf(d)).toBeNull();
    }
  });

  it.each([
    ['transfer(address,uint256,bytes,string)', [A, U, '0x', 'x()']],
    ['transferAndCall(address,uint256,bytes4,bytes)', [A, U, '0x12345678', '0x']],
    ['approveAndCallWithSender(address,uint256,bytes4,bytes)', [A, U, '0x12345678', '0x']],
  ])('%s names the function besides: never none', (signature, args) => {
    const d = read(run(signature, args), 0n, USDC);
    expect([KINDS.includes(d.kind), siteFeeOf(d)]).toEqual([true, null]);
  });

  it.each([
    ['transfer(address,uint256)', [A, U]],
    ['transferAndCall(address,uint256)', [A, U]],
    ['transferWithReference(address,uint256,string)', [A, U, 'an order number']],
    ['approve(address,uint256)', [A, U]],
    ['approveAndCall(address,uint256)', [A, U]],
    ['setApprovalForAll(address,bool)', [A, true]],
    ['transferFrom(address,address,uint256)', [ME, A, U]],
    ['transferFromAndCall(address,address,uint256)', [ME, A, U]],
    ['safeTransferFrom(address,address,uint256)', [ME, A, U]],
  ])('%s hands over none', (signature, args) => expect(siteFeeOf(read(run(signature, args), 0n, USDC))).toEqual(NONE));

  it('the coin: none of a send, and not known of any bytes with it', () => {
    expect(siteFeeOf(read('0x', 5n, THIEF))).toEqual(NONE);
    for (const data of ['0x12345678', '0x123456', '0x68656c6c6f'] as const) expect(siteFeeOf(read(data, 5n, THIEF))).toBeNull();
    for (const data of ['0x00', '0x0000'] as const) expect(siteFeeOf(read(data, 5n, THIEF))).toEqual(NONE);
  });
});

describe('D22: what a call has another network do', () => {
  const PORTAL = getAddress('0x49048044D57e1C92A77f79988d21Fa8fAF74E97e');
  const URB = getAddress('0x6ff5693b99212da76ad316178a184ab56d299b43');
  const [USDB, WETHB] = ['0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', '0x4200000000000000000000000000000000000006'].map((a) => getAddress(a));
  const across = (to: Address, data: Hex) => read(encodeFunctionData({ abi: parseAbi(['function depositTransaction(address to, uint256 value, uint64 gas, bool create, bytes data)']), args: [to, 0n, 1_000_000n, false, data] }), 0n, PORTAL);

  it('the fee there is said: it is what the site takes', () => {
    const swap = (share: bigint) => execute(v3In(USDB, WETHB), exactPortion(WETHB, SERVICE, share), sweep(WETHB));
    for (const share of [25n * BIP, 300n * BIP, 3_000n * BIP]) {
      const d = across(URB, swap(share));
      expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'elsewhere', there: { network: 'base' } });
      expect([riskOf(d), siteFeeOf(d)]).toEqual(['danger', fee(share, [SERVICE], [WETHB])]);
    }
    expect(siteFeeOf(across(URB, execute(v3In(USDB, WETHB, SENDER))))).toEqual(NONE);
  });

  it('none of a send there; not known of a call that is not read', () => {
    expect(siteFeeOf(across(USDB, encodeFunctionData({ abi: parseAbi(['function transfer(address, uint256)']), args: [THIEF, 5n] })))).toEqual(NONE);
    expect(siteFeeOf(across(THIEF, '0x12345678'))).toBeNull();
  });

  // The form alone makes no gateway: such a contract may keep all it is given, the coin that goes with the call too (audit A4-J279).
  it('at a contract that nobody has read, never none, whatever its call says that it does elsewhere', () => {
    const abi = parseAbi([
      'function depositTransaction(address to, uint256 value, uint64 gas, bool create, bytes data)',
      'function depositERC20Transaction(address to, uint256 mint, uint256 value, uint64 gas, bool create, bytes data)',
      'function transfer(address, uint256)',
      'function approve(address, uint256)',
    ]);
    const run = (functionName: string, args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
    const inside: [Address, bigint, Hex][] = [[USDB, 0n, run('transfer', [THIEF, 5n])], [USDB, 0n, run('approve', [THIEF, 5n])], [THIEF, 2n * E18, '0x'], [URB, 0n, execute(v3In(USDB, WETHB, SENDER))]];
    const at = (gateway: Address, data: Hex, value = E18) => read(data, value, gateway);
    for (const [to, value, data] of inside) {
      const call = run('depositTransaction', [to, value, 1_000_000n, false, data]);
      expect([siteFeeOf(at(PORTAL, call)), siteFeeOf(at(OTHER, call))]).toEqual([NONE, null]);
      expect(at(OTHER, call)).toMatchObject({ redFlag: 'elsewhere', there: { network: null } });
      expect(siteFeeOf(at(OTHER, run('depositERC20Transaction', [to, 0n, value, 1_000_000n, false, data]), 0n))).toBeNull();
    }
    // A share that its data says is one there too.
    const swap = run('depositTransaction', [URB, 0n, 1_000_000n, false, execute(v3In(USDB, WETHB), exactPortion(WETHB, SERVICE, 25n * BIP), sweep(WETHB))]);
    expect(siteFeeOf(at(OTHER, swap))).toEqual(fee(25n * BIP, [SERVICE], [WETHB]));
  });
});
