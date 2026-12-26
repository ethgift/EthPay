/**
 * Everyone who receives (audit A4-C280), and where the coin sent along goes (audit A4-J05): Uniswap, vaults and Aave,
 * alone and in a multicall, which stays one. Reading stopped at the first receiver, so a decoy put first hid the rest.
 */
import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, paysOther, payoutsOf, riskOf } from '../decode';
import { payeesToCheck, positionsToCheck, uniswapPayee, withCheckedPayee, withPayee, withPositionOwners } from '../payee';

/** The app reads the whole call, and nobody takes a fee of it (the owner's decision D22). */
const NO_FEE = { share: 0n, to: [], of: [] };

const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const DECOY = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const VAULT = getAddress('0xbeef01735c132ada46aa9aa4c54623caa92a64cb');
const UR = getAddress('0x66a9893cc07d91d95644aedd05d03f95e1dba8af');
const SWAP02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
const NPM = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const ETH = 10n ** 18n;
const NTH = (n: number) => getAddress(`0x${n.toString(16).padStart(40, 'c')}`);

const abi = parseAbi([
  'function multicall(bytes[] data)',
  'function redeem(uint256 shares, address receiver, address owner)',
  'function deposit(uint256 assets, address receiver)',
  'function withdraw(address asset, uint256 amount, address to)',
  'function depositETH(address pool, address onBehalfOf, uint16 referralCode) payable',
  'function transfer(address to, uint256 amount)',
  'function approve(address spender, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function execute(bytes commands, bytes[] inputs)',
  'function sweepToken(address token, uint256 amountMinimum, address recipient)',
  'function pull(address token, uint256 value)',
  'function collect((uint256 tokenId, address recipient, uint128 amount0Max, uint128 amount1Max) params)',
  'function increaseLiquidity((uint256 tokenId, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, uint256 deadline) params)',
]);
const f = (functionName: never, args: readonly unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const multi = (...calls: Hex[]) => f('multicall' as never, [calls]);
const redeem = (to: string, shares: bigint) => f('redeem' as never, [shares, to, ME]);
const read = (to: string, data: Hex, value?: bigint) => withPayee(decodeTransaction({ to, data, ...(value ? { value: `0x${value.toString(16)}` } : null) }), { to, data }, ME);
const execute = (...steps: [number, Hex][]) => f('execute' as never, [`0x${steps.map(([c]) => c.toString(16).padStart(2, '0')).join('')}`, steps.map(([, x]) => x)]);
const sweep = (token: string, to: string): [number, Hex] => [0x04, encodeAbiParameters(parseAbiParameters('address, address, uint256'), [token as Hex, to as Hex, 0n])];
const v3In = (to: string, amount: bigint, user: boolean, from: string, out: string): [number, Hex] => [
  0x00,
  encodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), [to as Hex, amount, 0n, encodePacked(['address', 'uint24', 'address'], [from as Hex, 500, out as Hex]), user]),
];
const HERE = '0x0000000000000000000000000000000000000002';

describe('A4-C280: everyone who receives', () => {
  it('a vault: a decoy first does not hide the one after it, each with its own shares', () => {
    const d = read(VAULT, multi(redeem(DECOY, 1n), redeem(THIEF, 5n), redeem(ME, 7n), redeem(THIEF, 2n)));
    expect(d).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: DECOY, payees: [{ payee: DECOY, shares: 1n }, { payee: THIEF, shares: 7n }] });
    expect(riskOf(d)).toBe('danger');
  });

  it('Uniswap: two sweeps to two people; one of them the owner names one', () => {
    const data = execute(v3In(HERE, 1n, true, USDC, WETH), sweep(WETH, DECOY), sweep(USDC, THIEF));
    expect(uniswapPayee(UR, data, ME)).toEqual({ kind: 'other', payee: DECOY, payees: [DECOY, THIEF] });
    expect(payoutsOf(read(UR, data))).toEqual([{ payee: DECOY }, { payee: THIEF }]);
    expect(uniswapPayee(UR, execute(v3In(HERE, 1n, true, USDC, WETH), sweep(WETH, THIEF), sweep(USDC, ME)), ME)).toEqual({ kind: 'other', payee: THIEF });
  });

  it('a multicall stays one: its sends still count and are still listed', () => {
    const d = read(VAULT, multi(f('transfer' as never, [DECOY, 9n]), redeem(THIEF, 5n)));
    expect(d).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF, shares: 5n, calls: [{ kind: 'send-token', to: DECOY, amount: 9n }, { kind: 'contract-call' }] });
  });

  it('a red call first does not end the reading either', () => {
    const d = read(NPM, multi(f('safeTransferFrom' as never, [ME, DECOY, 1n]), f('collect' as never, [{ tokenId: 1n, recipient: THIEF, amount0Max: 1n, amount1Max: 1n }])));
    expect(d).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF, calls: [{ kind: 'move', to: DECOY }, {}] });
    expect(paysOther(d)).toBe(false);
  });

  it('more than four: red as one not read', () => {
    const four = read(VAULT, multi(...[1, 2, 3, 4].map((n) => redeem(NTH(n), 1n))));
    expect(payoutsOf(four)).toHaveLength(4);
    const five = read(VAULT, multi(...[1, 2, 3, 4, 5].map((n) => redeem(NTH(n), 1n))));
    expect(five).toMatchObject({ kind: 'batch', redFlag: 'unreadable' });
    expect(riskOf(five)).toBe('danger');
    expect(uniswapPayee(UR, execute(...[1, 2, 3, 4, 5].map((n) => sweep(USDC, NTH(n)))), ME)).toEqual({ kind: 'unread' });
  });

  it('a deposit for others is asked for all of them, also beside someone already named', () => {
    const data = multi(redeem(DECOY, 1n), f('deposit' as never, [5n, THIEF]), f('deposit' as never, [5n, NTH(1)]), f('deposit' as never, [5n, ME]));
    const d = read(VAULT, data);
    // (`unread`: the owner's own deposit, told as a call that is not read when it comes alone, D8.)
    expect(payeesToCheck(d, { to: VAULT, data }, ME)).toEqual([{ payee: THIEF, is: 'asset', more: [NTH(1)], unread: 1 }]);
    expect(payoutsOf(withCheckedPayee(d, { payee: THIEF, is: 'asset', more: [NTH(1)] })).map((x) => x.payee)).toEqual([DECOY, THIEF, NTH(1)]);
  });

  it("someone else's position is named beside whom the call pays; one not known makes it one not read", () => {
    const inc = f('increaseLiquidity' as never, [{ tokenId: 7n, amount0Desired: 1n, amount1Desired: 1n, amount0Min: 0n, amount1Min: 0n, deadline: 9n }]);
    const data = multi(f('collect' as never, [{ tokenId: 1n, recipient: DECOY, amount0Max: 1n, amount1Max: 1n }]), inc);
    const d = read(NPM, data);
    expect(positionsToCheck(d, { to: NPM, data }, ME)).toEqual([{ tokenId: 7n, via: NPM, router: false }]);
    expect(payoutsOf(withPositionOwners(d, { kind: 'other', owner: THIEF, more: [NTH(1)] })).map((x) => x.payee)).toEqual([DECOY, THIEF, NTH(1)]);
    expect(withPositionOwners(d, { kind: 'unknown' })).toMatchObject({ kind: 'batch', redFlag: 'router' });
  });

  it('what is ordinary stays so: all of it to the owner, a send, a swap', () => {
    const own = decodeTransaction({ to: VAULT, data: multi(redeem(ME, 1n), f('transfer' as never, [DECOY, 1n])) });
    expect(withPayee(own, { to: VAULT, data: multi(redeem(ME, 1n), f('transfer' as never, [DECOY, 1n])) }, ME)).toBe(own);
    expect(uniswapPayee(UR, execute(v3In(ME, 1n, true, USDC, WETH)), ME)).toEqual({ kind: 'ok', siteFee: NO_FEE });
  });
});

describe('A4-J05: the coin sent along', () => {
  it('a multicall, and a deposit: not the receiver’s', () => {
    expect(read(VAULT, multi(redeem(THIEF, 1n)), ETH)).toMatchObject({ kind: 'batch', payee: THIEF, noCoin: true });
    // (Read again for what it allows the owner, it keeps the coin that was read.)
    expect(read(VAULT, multi(f('approve' as never, [ME, 5n]), redeem(THIEF, 1n)), ETH)).toMatchObject({ kind: 'batch', value: ETH, payee: THIEF, noCoin: true });
    const data = f('deposit' as never, [5n, THIEF]);
    const d = decodeTransaction({ to: VAULT, data, value: '0xde0b6b3a7640000' });
    expect(withCheckedPayee(d, { payee: THIEF, is: 'asset' })).toMatchObject({ payee: THIEF, noCoin: true });
  });
  it('a function that takes it: the receiver’s, as before', () => {
    expect(read(VAULT, f('depositETH' as never, [VAULT, THIEF, 0]), ETH)).not.toHaveProperty('noCoin');
  });
  it('Uniswap: coin left on the router is no one’s yet, so the call is one not read', () => {
    expect(uniswapPayee(UR, execute(v3In(HERE, 1n, true, USDC, WETH), sweep(WETH, THIEF)), ME)).toEqual({ kind: 'other', payee: THIEF });
    expect(uniswapPayee(UR, execute(v3In(HERE, 1n, true, USDC, WETH), sweep(WETH, THIEF)), ME, ETH)).toEqual({ kind: 'unread' });
    expect(uniswapPayee(SWAP02, multi(f('pull' as never, [JPYC, 5n]), f('sweepToken' as never, [JPYC, 0n, THIEF])), ME, ETH)).toEqual({ kind: 'unread' });
  });
});
