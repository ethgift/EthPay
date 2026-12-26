/**
 * A4-L130 (the security review of 2026-12-23): Uniswap's newer contracts were not in the app's list, so a payout to
 * someone else (D100) was an ordinary call there, said to be one that cannot be read: Universal Router 2.1 (Base), 2.2
 * and 2.3.1 (every network since 2026-12-17), and SwapProxy, which puts the tokens on any address its caller names.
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
const V212 = '0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85';
const V22 = '0xab863E752Bf67D8DCDD929EaAe9Be9dc83Fb3BbB';
const V231 = '0x0000000000f3C8B616435Bd4CF6fd1486AFD02C8';
const NEW_ROUTERS: [string, string][] = [
  ['2.1 on Base', '0xF3A4F4094BD2c6C06cA2F61789d8727B8d1e7259'],
  ['2.2 on Ethereum', V22],
  ['2.2 on Base', '0xBE2257d1aAfBE6B73F67A9ac971C2F0B344Bb3c5'],
  ['2.2 on Sepolia', '0x5093f1CDED83d99FfEd6602dA6260672ae16787c'],
  ['2.3.1 on every network', V231],
];
const PROXIES = ['0x0000000085E102724e78eCd2F45DC9cA239Affad', '0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9'];
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const E18 = 10n ** 18n;
const ALL = 2n ** 255n;
const RESOLVED = 2n ** 128n - 1n;

const execute = (commands: Hex, inputs: Hex[]) =>
  encodeFunctionData({ abi: parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline)']), functionName: 'execute', args: [commands, inputs, 9999999999n] });
const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;
// As 2.1.1 and later take it: with a lowest price for each hop at the end.
const v3In = (recipient: string, from: string, to: string, payerIsUser: boolean, amount = E18) =>
  enc('address, uint256, uint256, bytes, bool, uint256[]', [recipient, amount, 1n, encodePacked(['address', 'uint24', 'address'], [from as Hex, 500, to as Hex]), payerIsUser, []]);
const move = (token: string, recipient: string, amount = 0n) => enc('address, address, uint256', [token, recipient, amount]);
const send = (recipient: string, amount: bigint) => enc('address, uint256', [recipient, amount]);

const at = (a: string) => getAddress(a.toLowerCase());
const read = (to: string, data: Hex, value = 0n) => withPayee(decodeTransaction({ to: at(to), value, data }), { to: at(to), value, data }, ME);
const toThief = (d: ReturnType<typeof read>) => {
  expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'payee', payee: THIEF });
  expect(riskOf(d)).toBe('danger');
};

describe.each(NEW_ROUTERS)('A4-L130: Universal Router %s', (_name, router) => {
  it('is read as the ones before it', () => {
    expect(isUniswap(router)).toBe(true);
    toThief(read(router, execute('0x00', [v3In(THIEF, USDC, WETH, true)])));
    toThief(read(router, execute('0x0004', [v3In(ROUTER_SELF, USDC, WETH, true), move(WETH, THIEF)])));
    // The owner's own swaps, paid in a token and in ETH: as before.
    expect(riskOf(read(router, execute('0x00', [v3In(SENDER, USDC, WETH, true)])))).toBe('caution');
    expect(riskOf(read(router, execute('0x00', [v3In(ME, USDC, WETH, true)])))).toBe('caution');
    expect(riskOf(read(router, execute('0x0b00', [send(ROUTER_SELF, E18), v3In(SENDER, WETH, USDC, false)]), E18))).toBe('caution');
    // ETH that no command uses stays there for anyone.
    expect(uniswapPayee(router, execute('0x00', [v3In(SENDER, USDC, WETH, true)]), ME, E18)).toEqual({ kind: 'unread' });
  });
});

describe('A4-L130: what only 2.3 has', () => {
  const kind = (router: string, commands: Hex, inputs: Hex[], value = 0n) => uniswapPayee(router, execute(commands, inputs), ME, value);

  it('UNWRAP_WETH_EXACT says who is paid; what is left of the wrapped coin has to go back too', () => {
    const swap = v3In(ROUTER_SELF, USDC, WETH, true);
    expect(kind(V231, '0x000f', [swap, send(THIEF, E18)])).toEqual({ kind: 'unread' }); // the rest stays there
    expect(kind(V231, '0x000f0c', [swap, send(THIEF, E18), send(ME, 0n)])).toEqual({ kind: 'other', payee: THIEF });
    expect(kind(V231, '0x000f0c', [swap, send(ME, E18), send(SENDER, 0n)])).toEqual({ kind: 'ok', siteFee: NO_FEE });
    // Kept on the router as ETH, and swept to the owner.
    expect(kind(V231, '0x0b0f04', [send(ROUTER_SELF, E18), send(ROUTER_SELF, E18), move('0x0000000000000000000000000000000000000000', ME)], E18)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(kind(V231, '0x0b0f', [send(ROUTER_SELF, E18), send(ROUTER_SELF, E18)], E18)).toEqual({ kind: 'unread' });
    expect(kind(V212, '0x000f0c', [swap, send(ME, E18), send(ME, 0n)])).toEqual({ kind: 'unread' });
  });

  it('bringing a pool’s fee up to date moves nothing', () => {
    const swap = v3In(SENDER, USDC, WETH, true);
    const pool = enc('address, address, uint24, int24, address', [USDC, WETH, 500, 10, '0x0000000000000000000000000000000000000000']);
    expect(kind(V231, '0x161700', [pool, enc('address', [WETH]), swap])).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(kind(V22, '0x1600', [pool, swap])).toEqual({ kind: 'unread' });
  });

  it('an amount that was looked up: not known, so what it came from has to go back', () => {
    const lookUp = enc('address, bytes', [THIEF, '0x']);
    const pull = move(USDC, ROUTER_SELF, 1_000_000n);
    const swap = v3In(ME, USDC, WETH, false, RESOLVED);
    expect(kind(V231, '0x021500', [pull, lookUp, swap])).toEqual({ kind: 'unread' });
    expect(kind(V231, '0x02150004', [pull, lookUp, swap, move(USDC, ME)])).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(kind(V231, '0x02150004', [pull, lookUp, swap, move(USDC, THIEF)])).toEqual({ kind: 'other', payee: THIEF });
    // The coin likewise: wrapped in an amount not known, some of it may be left.
    expect(kind(V231, '0x150b0c', [lookUp, send(ROUTER_SELF, RESOLVED), send(ME, 0n)], E18)).toEqual({ kind: 'unread' });
    expect(kind(V231, '0x150b0c04', [lookUp, send(ROUTER_SELF, RESOLVED), send(ME, 0n), move('0x0000000000000000000000000000000000000000', ME)], E18)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    // Before 2.3 the same number is an amount as any other, and there is no command to look one up.
    expect(kind(V22, '0x021500', [pull, lookUp, swap])).toEqual({ kind: 'unread' });
  });

  it('in V4’s actions too', () => {
    const v4 = (actions: Hex, list: Hex[]) => enc('bytes, bytes[]', [actions, list]);
    const lookUp = enc('address, bytes', [THIEF, '0x']);
    const single = (amount: bigint) =>
      enc('((address, address, uint24, int24, address), bool, uint128, uint128, uint256, bytes)', [[['0x0000000000000000000000000000000000000000', USDC, 500, 10, '0x0000000000000000000000000000000000000000'], true, amount, 1n, 0n, '0x']]);
    const settle = enc('address, uint256, bool', ['0x0000000000000000000000000000000000000000', 0n, false]);
    const take = (to: string) => enc('address, address, uint256', [USDC, to, 0n]);
    expect(kind(V231, '0x10', [v4('0x060b0e', [single(E18), settle, take(ME)])], E18)).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(kind(V231, '0x10', [v4('0x060b0e', [single(E18), settle, take(THIEF)])], E18)).toEqual({ kind: 'other', payee: THIEF });
    expect(kind(V231, '0x1510', [lookUp, v4('0x060b0e', [single(RESOLVED), settle, take(ME)])], E18)).toEqual({ kind: 'unread' });
  });

  it('a batch of transfers reads its placeholders, which the ones before pass on as they are', () => {
    const batch = (to: string) => enc('(address from, address to, uint160 amount, address token)[]', [[{ from: ME, to, amount: 5n, token: USDC }]]);
    expect(kind(V231, '0x0d', [batch(SENDER)])).toEqual({ kind: 'ok', siteFee: NO_FEE });
    expect(kind(V231, '0x0d', [batch(ROUTER_SELF)])).toEqual({ kind: 'unread' });
    expect(kind(V231, '0x0d', [batch(THIEF)])).toEqual({ kind: 'other', payee: THIEF });
    expect(kind(V22, '0x0d', [batch(SENDER)])).toEqual({ kind: 'other', payee: SENDER });
  });
});

describe.each(PROXIES)('A4-L130: SwapProxy %s', (proxy) => {
  const through = (router: string, token: string, amount: bigint, commands: Hex, inputs: Hex[]) =>
    encodeFunctionData({
      abi: parseAbi(['function execute(address router, address token, uint256 amount, bytes commands, bytes[] inputs, uint256 deadline)']),
      functionName: 'execute',
      args: [at(router), at(token), amount, commands, inputs, 9999999999n],
    });

  it('the tokens go to whatever address stands in the router’s place: red, that address named', () => {
    toThief(read(proxy, through(THIEF, USDC, 1_000_000n, '0x', [])));
    // Even with a plan that says they come back.
    toThief(read(proxy, through(THIEF, USDC, 1_000_000n, '0x00', [v3In(ME, USDC, WETH, false, ALL)])));
  });

  it('through Uniswap’s own router: a swap paid to the owner is as before, one paid to anyone else is red', () => {
    for (const router of [V212, V22, V231]) {
      expect(riskOf(read(proxy, through(router, USDC, 1_000_000n, '0x00', [v3In(ME, USDC, WETH, false, ALL)])))).toBe('caution');
      expect(riskOf(read(proxy, through(router, USDC, 1_000_000n, '0x00', [v3In(ME, USDC, WETH, false, 1_000_000n)])))).toBe('caution');
      toThief(read(proxy, through(router, USDC, 1_000_000n, '0x00', [v3In(THIEF, USDC, WETH, false, ALL)])));
    }
  });

  it('what stays on the router, or goes to the proxy itself, is not read: red', () => {
    const kind = (commands: Hex, inputs: Hex[], amount = 1_000_000n) => uniswapPayee(proxy, through(V212, USDC, amount, commands, inputs), ME);
    expect(kind('0x', [])).toEqual({ kind: 'unread' });
    expect(kind('0x00', [v3In(ME, USDC, WETH, false, 999_999n)])).toEqual({ kind: 'unread' });
    // 1 is the router's caller: the proxy, where anyone may take it from.
    expect(kind('0x00', [v3In(SENDER, USDC, WETH, false, ALL)])).toEqual({ kind: 'unread' });
    expect(kind('0x10', [enc('bytes, bytes[]', ['0x0b0f', [enc('address, uint256, bool', [USDC, ALL, false]), enc('address, uint256', [WETH, 0n])]])])).toEqual({ kind: 'unread' });
    // ETH sent along: it takes none.
    expect(uniswapPayee(proxy, through(V212, USDC, 1n, '0x00', [v3In(ME, USDC, WETH, false, ALL)]), ME, 1n)).toEqual({ kind: 'unread' });
    // Any other function: not one of its own.
    expect(uniswapPayee(proxy, execute('0x', []), ME)).toEqual({ kind: 'unread' });
  });
});
