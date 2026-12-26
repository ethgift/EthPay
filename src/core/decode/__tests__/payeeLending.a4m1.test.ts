/**
 * A4-M1 (the security review of 2026-12-23): Aave's calls that name who receives, or in whose name tokens are put in
 * or a debt is paid back. A site asked for `withdraw(token, everything, attacker)`; it was the blue sheet of an ordinary
 * call, letter for letter the one of a withdrawal to the owner. Told by the function, whatever the contract (Ethereum
 * alone has four Pools), alone or in a multicall, and read word by word as the contract reads it. The signatures are
 * those of aave-v3-origin's IPool and WrappedTokenGatewayV3, and of V2's LendingPool and WETHGateway (read 2026-12-23).
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, toFunctionSelector, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { withPayee } from '../payee';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
/** Aave V3's main market on Ethereum, another market of it, and a contract of the same form nobody knows. */
const POOLS = [getAddress('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2'), getAddress('0x4e033931ad43597d96D6bcc25c280717730B58B1'), getAddress('0x3333333333333333333333333333333333333333')];
const POOL = POOLS[0];
const R = `0x${'11'.repeat(32)}` as Hex;
const MAX = maxUint256;

const abi = parseAbi([
  'function withdraw(address asset, uint256 amount, address to)',
  'function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
  'function deposit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)',
  'function supplyWithPermit(address asset, uint256 amount, address onBehalfOf, uint16 referralCode, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
  'function repay(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf)',
  'function repayWithPermit(address asset, uint256 amount, uint256 interestRateMode, address onBehalfOf, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
  'function withdrawETH(address pool, uint256 amount, address to)',
  'function withdrawETHWithPermit(address pool, uint256 amount, address to, uint256 deadline, uint8 permitV, bytes32 permitR, bytes32 permitS)',
  'function depositETH(address pool, address onBehalfOf, uint16 referralCode)',
  'function repayETH(address pool, uint256 amount, address onBehalfOf)',
  'function repayETH(address pool, uint256 amount, uint256 rateMode, address onBehalfOf)',
  'function redeem(address to, uint256 amount)',
  'function claimRewardsAndRedeem(address to, uint256 claimAmount, uint256 redeemAmount)',
  'function borrow(address asset, uint256 amount, uint256 interestRateMode, uint16 referralCode, address onBehalfOf)',
  'function flashLoan(address receiverAddress, address[] assets, uint256[] amounts, uint256[] interestRateModes, address onBehalfOf, bytes params, uint16 referralCode)',
  'function multicall(bytes[] data)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;

/** Each call with whom it names, and the first four bytes it must have. */
const NAMING: [string, Hex, (who: Hex) => Hex][] = [
  ['withdraw', '0x69328dec', (who) => enc('withdraw', [USDC, MAX, who])],
  ['supply', '0x617ba037', (who) => enc('supply', [USDC, MAX, who, 0])],
  ["deposit, supply's older name", '0xe8eda9df', (who) => enc('deposit', [USDC, MAX, who, 0])],
  ['supplyWithPermit', '0x02c205f0', (who) => enc('supplyWithPermit', [USDC, MAX, who, 0, 1n, 27, R, R])],
  ['repay', '0x573ade81', (who) => enc('repay', [USDC, MAX, 2n, who])],
  ['repayWithPermit', '0xee3e210b', (who) => enc('repayWithPermit', [USDC, MAX, 2n, who, 1n, 27, R, R])],
  ['withdrawETH', '0x80500d20', (who) => enc('withdrawETH', [POOL, MAX, who])],
  ['withdrawETHWithPermit', '0xd4c40b6c', (who) => enc('withdrawETHWithPermit', [POOL, MAX, who, 1n, 27, R, R])],
  ['depositETH', '0x474cf53d', (who) => enc('depositETH', [POOL, who, 0])],
  ['repayETH', '0xbcc3c255', (who) => enc('repayETH', [POOL, MAX, who])],
  ['repayETH with a rate mode', '0x02c5fcf8', (who) => enc('repayETH', [POOL, MAX, 2n, who])],
  // Its staking (StakedTokenV3).
  ['redeem of staked tokens', '0x1e9a6950', (who) => enc('redeem', [who, MAX])],
  ['claimRewardsAndRedeem', toFunctionSelector('claimRewardsAndRedeem(address,uint256,uint256)'), (who) => enc('claimRewardsAndRedeem', [who, MAX, MAX])],
];
const read = (data: Hex, to: Hex = POOL, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const plain = (data: Hex, to: Hex = POOL, value = 0n) => decodeTransaction({ to, value, data });

describe("A4-M1: Aave's calls that name who receives", () => {
  it.each(NAMING)('%s to someone else: red, that address named, at any contract', (_name, selector, build) => {
    const data = build(THIEF);
    expect(data.slice(0, 10)).toBe(selector);
    // What it takes, when it says so itself: the token first, then how much (audit A4-C332).
    const takes = data.slice(10, 74).endsWith(USDC.slice(2).toLowerCase()) ? { takes: [{ token: USDC, amount: MAX }] } : null;
    for (const to of POOLS) {
      const d = read(data, to);
      expect(d).toEqual({ kind: 'contract-call', to, value: 0n, selector, redFlag: 'payee', payee: THIEF, ...takes });
      expect(riskOf(d)).toBe('danger');
    }
  });

  it.each(NAMING)('%s to the owner: as it was read, however the address is written', (_name, _selector, build) => {
    for (const to of POOLS) {
      const data = build(ME);
      expect(read(data, to)).toEqual(plain(data, to));
      expect(riskOf(read(data, to))).toBe('caution');
      const { payee: _none, ...rest } = withPayee(plain(data, to), { to, value: 0n, data }, ME.toLowerCase()) as { payee?: string };
      expect(rest).toEqual(plain(data, to));
    }
  });

  it('coin put in, or paying back a debt, in the name of someone else: the coin is kept in the reading', () => {
    expect(read(enc('depositETH', [POOL, THIEF, 0]), POOL, 5n)).toMatchObject({ value: 5n, redFlag: 'payee', payee: THIEF });
    expect(read(enc('repayETH', [POOL, 5n, THIEF]), POOL, 5n)).toMatchObject({ value: 5n, redFlag: 'payee', payee: THIEF });
  });

  it.each(NAMING)('%s not laid out by the book is read all the same: a dirty address word, bytes at the end, a byte short', (_name, _selector, build) => {
    const data = build(THIEF);
    const at = data.toLowerCase().indexOf(THIEF.slice(2).toLowerCase());
    const dirty = `${data.slice(0, at - 24)}${'ff'.repeat(12)}${data.slice(at)}` as Hex;
    for (const odd of [dirty, `${data}deadbeef` as Hex, `0x${data.slice(2).toUpperCase()}` as Hex]) expect(read(odd)).toMatchObject({ redFlag: 'payee', payee: THIEF });
    // The last word cut short: where the address is not in it, it is still read.
    if (!_name.match(/^(withdraw|repay|withdrawETH|repayETH|repayETH with a rate mode)$/)) expect(read(data.slice(0, -2) as Hex)).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });

  it('in a multicall, nested too: red, every address that is not the owner', () => {
    const OTHER = getAddress('0x4444444444444444444444444444444444444444');
    for (const [, , build] of NAMING) {
      expect(read(enc('multicall', [[build(THIEF)]]))).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF, selector: '0xac9650d8' });
      expect(read(enc('multicall', [[build(ME), enc('multicall', [[build(THIEF), build(OTHER)]])]]))).toMatchObject({ redFlag: 'payee', payee: THIEF, payees: [{ payee: THIEF }, { payee: OTHER }] });
      const own = enc('multicall', [[build(ME), build(ME)]]);
      expect(read(own)).toEqual(plain(own));
      expect(riskOf(read(own))).toBe('caution');
    }
  });

  it('borrow is as before: the tokens go to the caller', () => {
    const data = enc('borrow', [USDC, 5n, 2n, 0, ME]);
    expect(read(data)).toEqual(plain(data));
  });

  it('what is red already is left as it was read', () => {
    const d = { kind: 'contract-call' as const, to: POOL, value: 0n, selector: '0x69328dec' as Hex, redFlag: 'self' as const };
    expect(withPayee(d, { to: POOL, data: enc('withdraw', [USDC, MAX, THIEF]) }, ME)).toBe(d);
  });
});

describe('A4-M1: a flash loan that leaves its debt', () => {
  const loan = (receiver: Hex, modes: bigint[], onBehalfOf: Hex = ME) => enc('flashLoan', [receiver, modes.map(() => USDC), modes.map(() => 5n), modes, onBehalfOf, '0x', 0]);

  it('the tokens to someone else and the debt kept (a mode that is not 0): red, the receiver named', () => {
    expect(loan(THIEF, [2n]).slice(0, 10)).toBe('0xab9c4b5d');
    for (const modes of [[1n], [2n], [0n, 2n], [2n, 0n]]) {
      expect(read(loan(THIEF, modes))).toEqual({ kind: 'contract-call', to: POOL, value: 0n, selector: '0xab9c4b5d', redFlag: 'payee', payee: THIEF });
      expect(read(enc('multicall', [[loan(THIEF, modes)]]))).toMatchObject({ redFlag: 'payee', payee: THIEF });
    }
  });

  it("paid back in the same transaction (every mode 0), as Aave's own swaps do: as before", () => {
    for (const modes of [[0n], [0n, 0n]]) {
      const data = loan(THIEF, modes);
      expect(read(data)).toEqual(plain(data));
    }
  });

  it('received by the owner: as before', () => {
    const data = loan(ME, [2n]);
    expect(read(data)).toEqual(plain(data));
  });

  it('modes that cannot be read count as a debt', () => {
    const data = loan(THIEF, [0n]);
    // The offset of the modes (the fourth argument) points past the end.
    const odd = `${data.slice(0, 10 + 3 * 64)}${'f'.repeat(64)}${data.slice(10 + 4 * 64)}` as Hex;
    expect(read(odd)).toMatchObject({ redFlag: 'payee', payee: THIEF });
  });
});

describe("A4-M1, follow-up: Aave's wrapped aToken, the forms that say which of its tokens to pay in", () => {
  const wrapped = parseAbi(['function redeem(uint256 shares, address receiver, address owner, bool withdrawFromAave)', 'function redeemATokens(uint256 shares, address receiver, address owner)']);
  const FORMS: [string, (who: Hex) => Hex][] = [
    ['redeem with four arguments', (who) => encodeFunctionData({ abi: wrapped, functionName: 'redeem', args: [9n, who, ME, true] })],
    ['redeemATokens', (who) => encodeFunctionData({ abi: wrapped, functionName: 'redeemATokens', args: [9n, who, ME] })],
  ];
  it.each(FORMS)('%s: red when someone else receives, with the shares counted; as before for the owner', (_name, build) => {
    expect(read(build(THIEF))).toMatchObject({ redFlag: 'payee', payee: THIEF, shares: 9n });
    expect(read(enc('multicall', [[build(THIEF)]]))).toMatchObject({ redFlag: 'payee', payee: THIEF, shares: 9n });
    expect(read(build(ME))).toEqual(plain(build(ME)));
  });
});
