/**
 * A4-L15 (the security review of 2026-12-23): Uniswap on the networks the owner adds and the app has a token list for,
 * Arbitrum One and Robinhood Chain. Their routers and V4's positions contract were not in the app's list, so a payout to
 * someone else (D100) was an ordinary yellow call there; and their wrapped coin was not known, so an ordinary swap paid
 * in ETH was red on the routers that were read (Universal Router 2.1.1, SwapRouter02).
 */
import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { isUniswap, uniswapPayee, withPayee } from '../payee';

/** The app reads the whole call, and nobody takes a fee of it (the owner's decision D22). */
const NO_FEE = { share: 0n, to: [], of: [] };

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const SENDER = '0x0000000000000000000000000000000000000001';
const ROUTER_SELF = '0x0000000000000000000000000000000000000002';
const NET = {
  'Arbitrum One': {
    // V2, 2.1.1 (Polygon's address too), 2.1.2, V1.2
    universal: ['0xa51afafe0263b40edaef0df8781ea9aa03e381a3', '0x8B844f885672f333Bc0042cB669255f93a4C1E6b', '0x2d01411773c8C24805306E89A41F7855C3c4Fe65', '0x5E325eDA8064b456f4781070C0738d849c824258'],
    router02: '0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45',
    v2Router: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24',
    positionsV3: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
    positionsV4: '0xd88F38F930b7952f2DB2432Cb002E7abbF3dD869',
    weth: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    usd: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // USDC
    pair: '0xf64dfe17c8b87f012fcf50fbda1d62bfa148366a', // its V2 pair with WETH, as the factory's getPair answers
  },
  'Robinhood Chain': {
    universal: ['0x8876789976decbfcbbbe364623c63652db8c0904', '0x204FAca1764B154221e35c0d20aBb3c525710498'],
    router02: '0xCaf681a66D020601342297493863E78C959E5cb2',
    v2Router: '0x89e5DB8B5aA49aA85AC63f691524311AEB649eba',
    positionsV3: '0x73991a25C818Bf1f1128dEAaB1492D45638DE0D3',
    positionsV4: '0x58daec3116aae6D93017bAAea7749052E8a04fA7',
    weth: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
    usd: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', // USDG
    pair: '0x8803c117ccae7b5146297876c2a25df135141c4d', // as its factory's getPair answers
  },
};

const UR_ABI = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']);
const execute = (commands: Hex, inputs: Hex[]) => encodeFunctionData({ abi: UR_ABI, functionName: 'execute', args: [commands, inputs, 9999999999n] });
const v3In = (recipient: string, from: string, to: string, payerIsUser: boolean, amountIn = 10n ** 18n) =>
  encodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), [recipient as Hex, amountIn, 1n, encodePacked(['address', 'uint24', 'address'], [from as Hex, 500, to as Hex]), payerIsUser]);
const wrap = (amount: bigint) => encodeAbiParameters(parseAbiParameters('address, uint256'), [ROUTER_SELF, amount]);
const v2In = (recipient: string, path: string[]) => encodeAbiParameters(parseAbiParameters('address, uint256, uint256, address[], bool'), [recipient as Hex, 0n, 1n, path as Hex[], false]);
const ROUTER02 = parseAbi(['function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params)']);
const single = (recipient: string, from: string, to: string) =>
  encodeFunctionData({ abi: ROUTER02, functionName: 'exactInputSingle', args: [{ tokenIn: from as Hex, tokenOut: to as Hex, fee: 500, recipient: recipient as Hex, amountIn: 10n ** 18n, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });

const at = (a: string) => getAddress(a.toLowerCase());
const read = (to: string, data: Hex, value = 0n) => withPayee(decodeTransaction({ to: at(to), value, data }), { to: at(to), value, data }, ME);
const toThief = (d: ReturnType<typeof read>) => {
  expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'payee', payee: THIEF });
  expect(riskOf(d)).toBe('danger');
};

describe.each(Object.entries(NET))('A4-L15: Uniswap on %s', (_name, n) => {
  it('a payout to someone else is red, that address named, on every router and positions contract', () => {
    for (const ur of n.universal) toThief(read(ur, execute('0x00', [v3In(THIEF, n.usd, n.weth, true)])));
    toThief(read(n.router02, single(THIEF, n.usd, n.weth)));
    const v2 = parseAbi(['function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)']);
    toThief(read(n.v2Router, encodeFunctionData({ abi: v2, functionName: 'swapExactTokensForTokens', args: [1n, 1n, [at(n.usd), at(n.weth)], THIEF, 1n] })));
    const v3 = parseAbi(['function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params)']);
    toThief(read(n.positionsV3, encodeFunctionData({ abi: v3, functionName: 'collect', args: [{ tokenId: 1n, recipient: THIEF, amount0Max: 1n, amount1Max: 1n }] })));
    // V4: the owner's position taken out (0x01) and paid (TAKE_PAIR, 0x11).
    const v4 = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']);
    const takeTo = (to: string) =>
      encodeFunctionData({ abi: v4, functionName: 'modifyLiquidities', args: [encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), ['0x0111', ['0x', encodeAbiParameters(parseAbiParameters('address, address, address'), [at(n.usd), at(n.weth), to as Hex])]]), 1n] });
    toThief(read(n.positionsV4, takeTo(THIEF)));
    expect(riskOf(read(n.positionsV4, takeTo(SENDER)))).toBe('caution');
  });

  it('an ordinary swap paid in ETH stays yellow (its wrapped coin is known)', () => {
    const coin = 10n ** 18n;
    for (const ur of n.universal) {
      const data = execute('0x0b00', [wrap(coin), v3In(SENDER, n.weth, n.usd, false, coin)]);
      expect(uniswapPayee(ur, data, ME, coin)).toEqual({ kind: 'ok', siteFee: NO_FEE });
      expect(riskOf(read(ur, data, coin))).toBe('caution');
      // Paid in a token as well.
      expect(riskOf(read(ur, execute('0x00', [v3In(SENDER, n.usd, n.weth, true)])))).toBe('caution');
    }
    expect(uniswapPayee(n.router02, single(ME, n.weth, n.usd), ME, coin)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });

  it("a route that pays its V2 pair directly stays yellow, on this network's factory", () => {
    const other = at('0x000000000000000000000000000000000000dEaD');
    for (const ur of n.universal) {
      const through = (pair: string) => execute('0x0008', [v3In(pair, other, n.usd, true), v2In(SENDER, [n.usd, n.weth])]);
      expect(uniswapPayee(ur, through(n.pair), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
      expect(uniswapPayee(ur, through(THIEF), ME)).toEqual({ kind: 'other', payee: THIEF });
    }
  });

  it('all of them are told as Uniswap', () => {
    for (const a of [...n.universal, n.router02, n.v2Router, n.positionsV3, n.positionsV4]) expect(isUniswap(a)).toBe(true);
  });
});
