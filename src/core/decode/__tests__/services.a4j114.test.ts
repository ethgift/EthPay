import { encodeAbiParameters, encodeFunctionData, getAddress, maxUint256, parseAbi, parseAbiParameters, toFunctionSelector, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { decodeTransaction, payoutsOf, riskOf, type Decoded } from '../decode';
import { payeesToCheck, positionsToCheck, withCheckedPayee, withPayee, withPositionOwners } from '../payee';

/**
 * Services where one call of the holder's own, with no allowance before it, sends what they have there to somebody else
 * (the security review of 2026-12-23, A4-J114 to A4-J124: what was still blue when the fixes of A4-M13 were checked).
 * The forms are those of the contracts' verified interfaces.
 */
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0x00000000000000000000000000000000000a77ac');
const SECOND = getAddress('0x000000000000000000000000000000000002b0b0');
const PLACE = getAddress('0xAC0F906E433d58FA868F936E8A43230473652885');
const TOKEN = getAddress('0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0');
const E18 = 10n ** 18n;

const enc = (sig: string, args: readonly unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${sig}`] as never), args } as never) as Hex;
const read = (data: Hex, value = 0n): Decoded => {
  const tx = { to: PLACE, value, data };
  return withPayee(decodeTransaction(tx), tx, ME);
};
const upper = (data: Hex) => data.replace(/^0x.{8}/, (s) => `0x${s.slice(2).toUpperCase()}`) as Hex;

const MARKET = [1n, PLACE, TOKEN, [{ token: TOKEN, lltv: 1n, cursor: 1n, oracle: SECOND }], 1n, 0n, zeroAddress, zeroAddress];
const TERM = '(uint256,address,address,(address token,uint256 lltv,uint256 cursor,address oracle)[],uint256,uint256,address,address)';
const ORDER = `(${TERM},bool,address,uint256,uint256,uint256,bytes32,address,bytes,address,address,bool,uint128,uint128,uint256)`;
const EARNED = '(uint32,uint32,bytes,(address,bytes32),uint32[],bytes[],(address,uint256)[])';
const HARVEST = '(bytes32,int160,uint160,bytes32[])';
const claim = [0, 0, '0x', [ME, zeroHash], [], [], []];
const harvest = [zeroHash, 0n, 0n, []];

type Call = [string, (to: Address) => unknown[], { what?: object; value?: bigint }?];
/** Told by the function alone. */
const DIRECT: Call[] = [
  // StakeWise.
  ['enterExitQueue(uint256,address)', (to) => [E18, to]],
  ['mintOsToken(address,uint256,address)', (to) => [to, E18, zeroAddress]],
  ['redeemOsToken(uint256,address,address)', (to) => [E18, SECOND, to]],
  ['liquidateOsToken(uint256,address,address)', (to) => [E18, SECOND, to]],
  [`updateStateAndDeposit(address,address,${HARVEST})`, (to) => [to, zeroAddress, harvest], { what: { takes: [] }, value: E18 }],
  // Sky.
  ['free(address,uint256,address,uint256)', (to) => [ME, 0n, to, E18]],
  ['draw(address,uint256,address,uint256)', (to) => [ME, 0n, to, E18]],
  ['getReward(address,uint256,address,address)', (to) => [ME, 0n, SECOND, to]],
  // Morpho's fixed-rate lending.
  [`withdraw(${TERM},uint256,address,address)`, (to) => [MARKET, E18, ME, to]],
  [`withdrawCollateral(${TERM},uint256,uint256,address,address)`, (to) => [MARKET, 0n, E18, ME, to]],
  [`supplyCollateral(${TERM},uint256,uint256,address)`, (to) => [MARKET, 0n, E18, to]],
  [`repay(${TERM},uint256,address,address,bytes)`, (to) => [MARKET, E18, to, zeroAddress, '0x']],
  [`take(${ORDER},bytes,uint256,address,address,address,bytes)`, (to) => [[MARKET, true, SECOND, 0n, 0n, 0n, zeroHash, zeroAddress, '0x', zeroAddress, SECOND, false, 0n, 0n, 0n], '0x', E18, ME, to, zeroAddress, '0x']],
  // Vaults that pay out later.
  ['requestRedeem(uint256,address,address)', (to) => [E18, to, ME], { what: { shares: E18 } }],
  ['syncRedeem(uint256,address,uint256)', (to) => [E18, to, 0n], { what: { shares: E18 } }],
  ['instantRedeem(uint256,address,address)', (to) => [E18, to, ME], { what: { shares: E18 } }],
  ['requestDeposit(uint256,address,address)', (to) => [E18, to, ME]],
  ['requestDeposit(uint256,address,address,address)', (to) => [E18, to, ME, zeroAddress]],
  ['syncDeposit(uint256,address,address)', (to) => [E18, to, zeroAddress]],
  // Curve, GMX, Silo.
  ['remove_liquidity_fixed_out(uint256,uint256,uint256,uint256,address)', (to) => [E18, 0n, 0n, 0n, to]],
  ['claimFundingFees(address[],address[],address)', (to) => [[SECOND], [TOKEN], to]],
  ['claimCollateral(address[],address[],uint256[],address)', (to) => [[SECOND], [TOKEN], [1n], to]],
  ['claimAffiliateRewards(address[],address[],address)', (to) => [[SECOND], [TOKEN], to]],
  ['redeem(uint256,address,address,uint8)', (to) => [E18, to, ME, 1], { what: { shares: E18 } }],
  ['withdraw(uint256,address,address,uint8)', (to) => [E18, to, ME, 1]],
  ['borrowShares(uint256,address,address)', (to) => [E18, to, ME]],
  ['borrowSameAsset(uint256,address,address)', (to) => [E18, to, ME]],
  // Olympus, Fraxlend, Euler, Frax.
  ['withdrawCollateral(uint128,address,address,(address,int256)[])', (to) => [E18, ME, to, []]],
  ['addCollateral(uint128,address,(address,int256)[])', (to) => [E18, to, []]],
  ['borrow(uint128,address,address)', (to) => [E18, ME, to]],
  ['repay(uint128,address)', (to) => [E18, to]],
  ['borrowAsset(uint256,uint256,address)', (to) => [E18, 0n, to]],
  ['pullDebt(uint256,address)', (to) => [maxUint256, to]],
  ['repayWithShares(uint256,address)', (to) => [E18, to]],
  ['burnRedemptionTicketNft(uint256,address)', (to) => [7n, to]],
  ['earlyBurnRedemptionTicketNft(address,uint256)', (to) => [to, 7n]],
  ['fullRedeemNft(uint256,address)', (to) => [7n, to]],
  ['partialRedeemNft(uint256,address,uint120)', (to) => [7n, to, 5n]],
  // UNCX and EigenLayer (2026-12-24): both functions are in the code of their contracts on Ethereum.
  ['collect(uint256,address,uint128,uint128)', (to) => [7n, to, 2n ** 128n - 1n, 2n ** 128n - 1n]],
  ['recoverTokens(address[],uint256[],address)', (to) => [[TOKEN], [E18], to]],
  ['enterRedemptionQueue(address,uint120)', (to) => [to, E18]],
  ['enterRedemptionQueueViaSfrxEth(address,uint120)', (to) => [to, E18]],
  ['enterRedemptionQueueWithPermit(uint120,address,uint256,uint8,bytes32,bytes32)', (to) => [E18, to, 0n, 27, zeroHash, zeroHash]],
  ['enterRedemptionQueueWithSfrxEthPermit(uint120,address,uint256,uint8,bytes32,bytes32)', (to) => [E18, to, 0n, 27, zeroHash, zeroHash]],
  ['createLockFor(uint256,uint256,address)', (to) => [E18, 1n, to]],
  // Rewards alone.
  ['claimAllRewards(address,address)', (to) => [TOKEN, to]],
  ['claimSelectedRewards(address,address[],address)', (to) => [TOKEN, [TOKEN], to]],
  ['claimSelectedRewards(address[],address[][],address)', (to) => [[TOKEN], [[TOKEN]], to]],
  [`processClaim(${EARNED},address)`, (to) => [claim, to]],
  [`processClaims(${EARNED}[],address)`, (to) => [[claim, claim], to]],
  ['withdrawLQTY(uint256,bool,address)', (to) => [E18, true, to]],
  ['depositLQTY(uint256,bool,address)', (to) => [E18, true, to]],
  ['claimFromStakingV1(address)', (to) => [to]],
  // Euler, YieldBasis, Resupply, Aave V4, Curve's lending (A4-J146, A4-J147).
  ['transferFromMax(address,address)', (to) => [ME, to]],
  ['withdrawToByLockTimestamp(address,uint256,bool)', (to) => [to, 1n, true]],
  ['withdrawToByLockTimestamps(address,uint256[],bool)', (to) => [to, [1n], true]],
  ['withdraw(uint256,uint256,uint256,bool,address)', (to) => [0n, E18, 0n, true, to]],
  ['withdraw(uint256,uint256,uint256,bool,address,bool)', (to) => [0n, E18, 0n, true, to, false]],
  ['emergency_withdraw(uint256,address)', (to) => [E18, to]],
  ['emergency_withdraw(uint256,address,address)', (to) => [E18, to, ME]],
  ['borrow(uint256,uint256,address)', (to) => [E18, 0n, to]],
  ['removeCollateralVault(uint256,address)', (to) => [E18, to]],
  ['supply(uint256,uint256,address)', (to) => [1n, E18, to]],
  ['repay(uint256,uint256,address)', (to) => [1n, E18, to]],
  ['supplyOnBehalfOf(address,uint256,uint256,address)', (to) => [SECOND, 1n, E18, to]],
  ['repayOnBehalfOf(address,uint256,uint256,address)', (to) => [SECOND, 1n, E18, to]],
  ['add_collateral(uint256,address)', (to) => [E18, to]],
  ['repay(uint256,address,int256)', (to) => [E18, to, 5n]],
  ['repay(uint256,address,int256,bool)', (to) => [E18, to, 5n, true]],
  ['repay(uint256,address,int256,address,bytes,bool)', (to) => [E18, to, 5n, zeroAddress, '0x', false]],
  ['create_loan(uint256,uint256,uint256,address)', (to) => [E18, 1n, 10n, to]],
  ['borrow_more(uint256,uint256,address,address,bytes)', (to) => [E18, 1n, to, zeroAddress, '0x']],
  // Pendle, two of its many (A4-J148).
  ['removeLiquidityDualSyAndPt(address,address,uint256,uint256,uint256)', (to) => [to, PLACE, E18, 0n, 0n]],
  ['redeemPyToSy(address,address,uint256,uint256)', (to) => [to, PLACE, E18, 0n]],
  // Curve, EulerSwap, what is earned, a stake and a wrapped token for someone else (A4-J150).
  ...['int128', 'uint256'].flatMap((n) => ['exchange', 'exchange_underlying', 'exchange_received'].map((f): Call => [`${f}(${n},${n},uint256,uint256,address)`, (to) => [0n, 1n, E18, 0n, to]])),
  ['exchange(uint256,uint256,uint256,uint256,bool,address)', (to) => [0n, 1n, E18, 0n, true, to]],
  ['exchange(address[11],uint256[5][5],uint256,uint256,address[5],address)', (to) => [Array(11).fill(SECOND), Array(5).fill(Array(5).fill(1n)), E18, 0n, Array(5).fill(PLACE), to]],
  ['exchange(address[11],uint256[4][5],uint256,uint256,address[5],address)', (to) => [Array(11).fill(SECOND), Array(5).fill(Array(4).fill(1n)), E18, 0n, Array(5).fill(PLACE), to]],
  ['exchange_multiple(address[9],uint256[3][4],uint256,uint256,address[4],address)', (to) => [Array(9).fill(SECOND), Array(4).fill(Array(3).fill(1n)), E18, 0n, Array(4).fill(PLACE), to]],
  ['add_liquidity(uint256[2],uint256,address)', (to) => [[1n, 2n], 0n, to]],
  ['add_liquidity(uint256[4],uint256,address)', (to) => [[1n, 2n, 3n, 4n], 0n, to]],
  ['add_liquidity(uint256[3],uint256,bool,address)', (to) => [[1n, 2n, 3n], 0n, true, to]],
  ['add_liquidity(uint256[],uint256,address)', (to) => [[1n, 2n], 0n, to]],
  ['swapExactIn(address,address,address,uint256,address,uint256,uint256)', (to) => [PLACE, TOKEN, SECOND, E18, to, 0n, 1n]],
  ['swapExactOut(address,address,address,uint256,address,uint256,uint256)', (to) => [PLACE, TOKEN, SECOND, E18, to, 0n, 1n]],
  ['claim_rewards(address,address)', (to) => [ME, to]],
  ['claim_rewards(address,address,address[])', (to) => [ME, to, [TOKEN]]],
  // (set_rewards_receiver and setRewardRedirect: a right that lasts, by the owner's decision D7 of 2026-12-24; rights.d7.test.ts.)
  ['claim(address,address[],uint256[],bytes32[][])', (to) => [to, [TOKEN], [E18], [[]]]],
  ['stakeFor(address,uint256)', (to) => [to, E18]],
  ['depositFor(address,uint256)', (to) => [to, E18]],
  // Balancer V2 (A4-J149).
  ['swap((bytes32,uint8,address,address,uint256,bytes),(address,bool,address,bool),uint256,uint256)', (to) => [[zeroHash, 0, TOKEN, SECOND, E18, '0x'], [ME, false, to, false], 0n, 1n]],
  ['batchSwap(uint8,(bytes32,uint256,uint256,uint256,bytes)[],address[],(address,bool,address,bool),int256[],uint256)', (to) => [0, [[zeroHash, 0n, 1n, E18, '0x']], [TOKEN, SECOND], [ME, false, to, false], [1n, 2n], 1n]],
  ['joinPool(bytes32,address,address,(address[],uint256[],bytes,bool))', (to) => [zeroHash, ME, to, [[TOKEN], [E18], '0x', false]]],
  // What the last reader found: Lido Earn, Index Coop, Centrifuge, Extra Finance, and small farms (A4-J151 to A4-J159).
  ['claim(address,uint32[])', (to) => [to, [1_700_000_000]]],
  ['redeem(address,uint256,address)', (to) => [TOKEN, E18, to], { what: { takes: [{ token: TOKEN, amount: E18 }] } }],
  ['claimCancelRedeemRequest(uint256,address,address)', (to) => [0n, to, ME]],
  ['claimCancelDepositRequest(uint256,address,address)', (to) => [0n, to, ME]],
  ['unStakeAndWithdraw(uint256,uint256,address,bool)', (to) => [1n, E18, to, true]],
  ['closeVaultPositionPartially((uint256,uint256,uint16,address,bool,uint8,uint256,uint256,uint256,uint256,bytes))', (to) => [[1n, 2n, 10_000, to, true, 0, 0n, 0n, 1n, 0n, '0x']]],
  ['unlockDeposit(uint256,address)', (to) => [7n, to]],
  ['withdrawToken(uint256,address,bytes)', (to) => [7n, to, '0x']],
  ['transferDeposit(uint256,address)', (to) => [7n, to]],
  ['withdrawLocked(bytes32,address)', (to) => [zeroHash, to]],
  ['withdraw(uint256,address,address,bool)', (to) => [E18, to, ME, true]],
  // Maker, GMX's first version, ether.fi, StakeWise's escrow, Sky's first engine, Liquity (A4-J162).
  ['give(uint256,address)', (to) => [7n, to]],
  ['quit(uint256,address)', (to) => [7n, to]],
  ['move(uint256,address,uint256)', (to) => [7n, to, E18]],
  ['flux(uint256,address,uint256)', (to) => [7n, to, E18]],
  ['flux(bytes32,uint256,address,uint256)', (to) => [zeroHash, 7n, to, E18]],
  ['flux(bytes32,address,address,uint256)', (to) => [zeroHash, ME, to, E18]],
  ['unstakeAndRedeemGlp(address,uint256,uint256,address)', (to) => [TOKEN, E18, 0n, to]],
  ['unstakeAndRedeemGlpETH(uint256,uint256,address)', (to) => [E18, 0n, to]],
  ['createDecreasePosition(address[],address,uint256,uint256,bool,address,uint256,uint256,uint256,bool,address)', (to) => [[TOKEN], TOKEN, 0n, E18, true, to, 0n, 0n, 5n, true, zeroAddress]],
  ...['redeemEEth', 'redeemWeEth'].flatMap((f): Call[] => [
    [`${f}(uint256,address)`, (to) => [E18, to]],
    [`${f}(uint256,address,address)`, (to) => [E18, to, TOKEN]],
    [`${f}WithPermit(uint256,address,(uint256,uint256,uint8,bytes32,bytes32))`, (to) => [E18, to, [1n, 1n, 27, zeroHash, zeroHash]]],
    [`${f}WithPermit(uint256,address,(uint256,uint256,uint8,bytes32,bytes32),address)`, (to) => [E18, to, [1n, 1n, 27, zeroHash, zeroHash], TOKEN]],
  ]),
  ['redeemOsToken(address,uint256,uint256,address)', (to) => [PLACE, 7n, E18, to]],
  ['liquidateOsToken(address,uint256,uint256,address)', (to) => [PLACE, 7n, E18, to]],
  ['freeSky(address,uint256,address,uint256)', (to) => [ME, 0n, to, E18]],
  ['openTrove(address,uint256,uint256,uint256,uint256,uint256,uint256,uint256,address,address,address)', (to) => [to, 0n, E18, E18, 0n, 0n, 1n, 1n, zeroAddress, zeroAddress, zeroAddress]],
  ['openTrove(address,uint256,uint256,uint256,uint256,uint256,uint256,uint256,address,address,address)', (to) => [ME, 0n, E18, E18, 0n, 0n, 1n, 1n, zeroAddress, SECOND, to]],
  ['openTroveAndJoinInterestBatchManager((address,uint256,uint256,uint256,uint256,uint256,address,uint256,address,address,address))', (to) => [[ME, 0n, E18, E18, 0n, 0n, SECOND, 1n, zeroAddress, SECOND, to]]],
  ['openTroveWithRawETH((address,uint256,uint256,uint256,uint256,uint256,uint256,address,uint256,address,address,address))', (to) => [[ME, 0n, 0n, E18, 0n, 0n, 1n, zeroAddress, 1n, zeroAddress, SECOND, to]], { what: { takes: [] }, value: E18 }],
  ['openLeveragedTroveWithRawETH((address,uint256,uint256,uint256,uint256,uint256,uint256,uint256,address,uint256,address,address,address))', (to) => [[ME, 0n, 0n, E18, E18, 0n, 0n, 1n, zeroAddress, 1n, zeroAddress, SECOND, to]], { what: { takes: [] }, value: E18 }],
  // The vaults that Veda runs: paid out, and on another network.
  ['bulkWithdraw(address,uint256,uint256,address)', (to) => [TOKEN, E18, 0n, to]],
  ['bulkDeposit(address,uint256,uint256,address)', (to) => [TOKEN, E18, 0n, to]],
  ['depositAndBridge(address,uint256,uint256,address,bytes,address,uint256,address)', (to) => [TOKEN, E18, 0n, to, '0x759f', TOKEN, 5n, SECOND]],
  ['bridge(uint96,address,bytes,address,uint256)', (to) => [E18, to, '0x759f', TOKEN, 5n]],
  ['depositAndBridge(address,uint256,uint256,address,bytes,address,uint256)', (to) => [TOKEN, E18, 0n, to, '0x759f', TOKEN, 5n]],
  ['depositAndBridgeWithPermit(address,uint256,uint256,uint256,uint8,bytes32,bytes32,address,bytes,address,uint256)', (to) => [TOKEN, E18, 0n, 0n, 27, zeroHash, zeroHash, to, '0x759f', TOKEN, 5n]],
];

it.each(DIRECT)('%s: red to someone else, as before to the owner', (sig, args, { what = {}, value = 0n } = {}) => {
  const d = read(enc(sig, args(THIEF)), value);
  expect(riskOf(d)).toBe('danger');
  expect(payoutsOf(d)).toEqual([{ payee: THIEF, ...what }]);
  const own = read(enc(sig, args(ME)), value);
  expect(own).not.toHaveProperty('redFlag');
  expect(riskOf(own)).toBe('caution');
  // Told by its first four bytes in any case of their letters, and in a multicall.
  expect(payoutsOf(read(upper(enc(sig, args(THIEF))), value))).toEqual([{ payee: THIEF, ...what }]);
  expect(payoutsOf(read(enc('multicall(bytes[])', [[enc(sig, args(ME)), enc(sig, args(THIEF))]]), value))).toEqual([{ payee: THIEF, ...what }]);
});

/** Told only when the contract answers the question beside it: the names are plain ones. */
const ASKED: [string, string, (to: Address) => unknown[], boolean?][] = [
  ['asset', 'deposit(uint256,address,address)', (to) => [E18, to, ME]],
  ['asset', 'mint(uint256,address,address)', (to) => [E18, to, ME]],
  ['asset', 'borrow(uint256,address)', (to) => [E18, to]],
  ['asset', 'borrow(uint256,address,address)', (to) => [E18, to, ME]],
  ['asset', 'repay(uint256,address)', (to) => [E18, to]],
  ['asset', 'removeCollateral(uint256,address)', (to) => [E18, to]],
  ['asset', 'addCollateral(uint256,address)', (to) => [E18, to]],
  ['asset', 'repayAsset(uint256,address)', (to) => [E18, to]],
  ['asset', 'claimRewards(address,address[])', (to) => [to, [TOKEN]]],
  ['asset', 'depositWithPermit(uint256,address,uint256,uint8,bytes32,bytes32)', (to) => [E18, to, 1n, 27, zeroHash, zeroHash]],
  ['asset', 'depositWithPermit(uint256,address,uint256,(uint8,bytes32,bytes32))', (to) => [E18, to, 1n, [27, zeroHash, zeroHash]]],
  ['asset', 'redeem(uint256,address)', (to) => [E18, to]],
  ['stakeToken', 'withdraw(bool,address)', (to) => [true, to]],
  ['lp_token', 'withdraw(uint256,bool,address)', (to) => [E18, false, to]],
  ['delegator', 'withdraw(address,uint256)', (to) => [to, E18]],
  ['delegator', 'claim(address,uint256)', (to) => [to, 5n]],
  ['delegator', 'claimBatch(address,uint256[])', (to) => [to, [5n]]],
  ['delegator', 'deposit(address,uint256)', (to) => [to, E18]],
  ['limitIncreaser', 'withdraw(address,uint256)', (to) => [to, E18]],
  ['limitIncreaser', 'deposit(address,uint256)', (to) => [to, E18]],
  ['accountant', 'withdraw(address,uint256,uint256,address)', (to) => [TOKEN, E18, 0n, to]],
  ['mevEscrow', 'deposit(address,address)', (to) => [to, zeroAddress], true],
  ['pot', 'exitAll(address)', (to) => [to]],
  ['pot', 'join(address,uint256)', (to) => [to, E18]],
];
it.each(ASKED)('%s() is asked of the contract for %s', (is, sig, args, coin = false) => {
  const value = coin ? E18 : 0n;
  const tx = (to: Address) => ({ to: PLACE, value, data: enc(sig, args(to)) });
  const d = read(tx(THIEF).data, value);
  expect(riskOf(d)).toBe('caution');
  const ask = (kind: string) => ({ payee: THIEF, is: kind, ...(coin ? { coin: true } : null) });
  // (Two kinds of contract may have the same function: both are asked about.)
  expect(payeesToCheck(d, tx(THIEF), ME)).toEqual(ASKED.filter((x) => x[1] === sig).map((x) => ask(x[0])));
  const yes = withCheckedPayee(d, ask(is) as never);
  expect(riskOf(yes)).toBe('danger');
  expect(payoutsOf(yes)).toEqual([{ payee: THIEF }]);
  expect(yes).not.toHaveProperty('noCoin');
  expect(withCheckedPayee(d, null)).toEqual(d);
  expect(payeesToCheck(read(tx(ME).data, value), tx(ME), ME)).toBeNull();
});
it('Maker’s exit is asked by either of its two kinds of contract', () => {
  const tx = { to: PLACE, value: 0n, data: enc('exit(address,uint256)', [THIEF, E18]) };
  expect(payeesToCheck(read(tx.data), tx, ME)).toEqual([{ payee: THIEF, is: 'pot' }, { payee: THIEF, is: 'vat' }]);
});

it('coin sent along: the receiver’s where the function hands it on, and said not to be theirs where it does not', () => {
  // StakeWise stakes the coin for the caller, and lends osETH against it to whom the call names.
  const lent = read(enc('depositAndMintOsToken(address,uint256,address)', [THIEF, E18, zeroAddress]), E18);
  expect(lent).toMatchObject({ redFlag: 'payee', payee: THIEF, noCoin: true });
  expect(read(enc(`updateStateAndDepositAndMintOsToken(address,uint256,address,${HARVEST})`, [THIEF, E18, zeroAddress, harvest]), E18)).toMatchObject({ payee: THIEF, noCoin: true });
  // Lagoon's vaults take the coin or a token.
  for (const [sig, args] of [
    ['syncDeposit(uint256,address,address)', [E18, THIEF, zeroAddress]],
    ['requestDeposit(uint256,address,address,address)', [E18, THIEF, ME, zeroAddress]],
    ['requestDeposit(uint256,address,address)', [0n, THIEF, ME]],
  ] as [string, unknown[]][]) {
    expect(payoutsOf(read(enc(sig, args), E18))).toEqual([{ payee: THIEF, takes: [] }]);
    expect(read(enc(sig, args), E18)).not.toHaveProperty('noCoin');
  }
});

it('Morpho’s order taken in somebody else’s name, and one bought for the owner', () => {
  const take = (taker: Address, to: Address) => enc(`take(${ORDER},bytes,uint256,address,address,address,bytes)`, [[MARKET, false, SECOND, 0n, 0n, 0n, zeroHash, zeroAddress, '0x', SECOND, SECOND, false, 0n, 0n, 0n], '0x', E18, taker, to, zeroAddress, '0x']);
  // A buyer has nobody to be paid: the contract wants no address there.
  expect(read(take(ME, zeroAddress))).not.toHaveProperty('redFlag');
  expect(payoutsOf(read(take(THIEF, zeroAddress)))).toEqual([{ payee: THIEF }]);
  expect(payoutsOf(read(take(ME, SECOND)))).toEqual([{ payee: SECOND }]);
});

describe('A4-J119: GMX', () => {
  const ORDERS = 'createOrder(((address,address,address,address,address,address,address[]),(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),uint8,uint8,bool,bool,bool,bytes32,bytes32[]))';
  const NUMBERS = [E18, 0n, 0n, 0n, 5n, 0n, 0n, 0n];
  const order = (to: Address, cancelled: Address = zeroAddress) => enc(ORDERS, [[[to, cancelled, zeroAddress, zeroAddress, SECOND, TOKEN, []], NUMBERS, 4, 0, true, true, false, zeroHash, []]]);
  const wnt = enc('sendWnt(address,uint256)', [SECOND, 5n]);

  it('closing a position: who gets what it was worth, and who if the order is not carried out', () => {
    expect(order(ME).slice(0, 10)).toBe('0xf59c48eb');
    expect(read(order(ME))).not.toHaveProperty('redFlag');
    expect(read(order(ME, ME))).not.toHaveProperty('redFlag');
    expect(payoutsOf(read(order(THIEF)))).toEqual([{ payee: THIEF }]);
    expect(payoutsOf(read(order(ME, THIEF)))).toEqual([{ payee: THIEF }]);
    expect(payoutsOf(read(order(THIEF, SECOND)))).toEqual([{ payee: THIEF }, { payee: SECOND }]);
    // As GMX's own page sends it: with the fee, in a multicall.
    const both = read(enc('multicall(bytes[])', [[wnt, order(THIEF)]]), 5n);
    expect(both).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF });
    expect(riskOf(read(enc('multicall(bytes[])', [[wnt, order(ME)]]), 5n))).toBe('caution');
  });

  it('read where the call says that its structs stand, not where they usually do', () => {
    // The owner's own address at the usual place, and the struct said to begin further on.
    const usual = order(ME);
    const words = usual.slice(10).match(/.{64}/g)!;
    const at = BigInt(32 * words.length);
    const moved = `${usual.slice(0, 10)}${at.toString(16).padStart(64, '0')}${words.slice(1).join('')}${order(THIEF).slice(10 + 64)}` as Hex;
    expect(payoutsOf(read(moved))).toEqual([{ payee: THIEF }]);
    // Said to begin past the end: no address, and nobody's.
    expect(read(`${usual.slice(0, 10)}${'f'.repeat(64)}` as Hex)).toMatchObject({ redFlag: 'payee', payee: zeroAddress });
  });

  it('deposits, withdrawals and the other forms', () => {
    const LONG = '(address,address,address,address,address[],address[])';
    const data = (sig: string, to: Address, rest: unknown[]) => enc(sig, [[[to, zeroAddress, zeroAddress, SECOND, ...rest], 0n, 0n, false, 5n, 0n, []]]);
    for (const to of [ME, THIEF]) {
      const out = read(data(`createWithdrawal((${LONG},uint256,uint256,bool,uint256,uint256,bytes32[]))`, to, [[], []]));
      if (to === ME) expect(out).not.toHaveProperty('redFlag');
      else expect(payoutsOf(out)).toEqual([{ payee: THIEF }]);
    }
    // Moved to another market (A4-J139): its addresses are five in all, and stand where the others say where theirs are.
    const shift = (to: Address) => enc('createShift(((address,address,address,address,address),uint256,uint256,uint256,bytes32[]))', [[[to, zeroAddress, zeroAddress, SECOND, SECOND], 0n, 5n, 0n, []]]);
    expect(read(shift(ME))).not.toHaveProperty('redFlag');
    expect(payoutsOf(read(shift(THIEF)))).toEqual([{ payee: THIEF }]);
    // GLV (A4-J143): given back, and bought, where the receiver is the third.
    const G5 = '(address,address,address,address,address,address[],address[])';
    const back = (to: Address) => enc(`createGlvWithdrawal((${G5},uint256,uint256,bool,uint256,uint256,bytes32[]))`, [[[to, zeroAddress, zeroAddress, SECOND, PLACE, [], []], 0n, 0n, false, 5n, 0n, []]]);
    const G7 = '(address,address,address,address,address,address,address,address[],address[])';
    const more = (to: Address) => enc(`createGlvDeposit((${G7},uint256,uint256,uint256,bool,bool,bytes32[]))`, [[[PLACE, SECOND, to, zeroAddress, zeroAddress, TOKEN, TOKEN, [], []], 0n, 5n, 0n, false, false, []]]);
    for (const glv of [back, more]) {
      expect(read(glv(ME))).not.toHaveProperty('redFlag');
      expect(payoutsOf(read(glv(THIEF)))).toEqual([{ payee: THIEF }]);
    }
    expect([back(ME).slice(0, 10), more(ME).slice(0, 10)]).toEqual(['0x7c6fa43b', '0xdfa05241']);
    // Every one of the table is a function that GMX has had.
    const of = (sig: string) => toFunctionSelector(`function ${sig}`);
    const A7 = '(address,address,address,address,address,address,address[])';
    const N8 = '(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)';
    expect([
      of(`createTwapOrder((${A7},${N8},uint8,uint8,bool,bool,bool,bytes32,bytes32[]),uint256,uint256)`),
      of(`createOrder((${A7},${N8},uint8,uint8,bool,bool,bool,bytes32))`),
      of('createOrder(((address,address,address,address,address,address[]),(uint256,uint256,uint256,uint256,uint256,uint256,uint256),uint8,uint8,bool,bool,bytes32))'),
      of('createDeposit(((address,address,address,address,address,address,address[],address[]),uint256,bool,uint256,uint256,bytes32[]))'),
      of(`createWithdrawal((${LONG},uint256,uint256,bool,uint256,uint256,bytes32[]))`),
      of('createShift(((address,address,address,address,address),uint256,uint256,uint256,bytes32[]))'),
      of(`executeAtomicWithdrawal((${LONG},uint256,uint256,bool,uint256,uint256,bytes32[]),(address[],address[],bytes[]))`),
    ]).toEqual(['0xae99b046', '0x6996807b', '0x4a393a41', '0xc82aa41b', '0xe78dc235', '0xbd434e0c', '0xcfcfb552']);
  });

  it('A4-J162: the routers before these, whose structs begin with the receiver itself', () => {
    const PAID = 'uint256,uint256,bool,uint256,uint256';
    const forms: [string, string, (to: Address) => unknown[]][] = [
      ['0x5b4e9561', 'createDeposit((address,address,address,address,address,address,address[],address[],uint256,bool,uint256,uint256))', (to) => [[to, zeroAddress, zeroAddress, SECOND, TOKEN, TOKEN, [], [], 0n, false, 5n, 0n]]],
      ['0xad23c5a1', `createWithdrawal((address,address,address,address,address[],address[],${PAID}))`, (to) => [[to, zeroAddress, zeroAddress, SECOND, [], [], 0n, 0n, false, 5n, 0n]]],
      ['0x6b5341a1', `executeAtomicWithdrawal((address,address,address,address,address[],address[],${PAID}),(address[],address[],bytes[]))`, (to) => [[to, zeroAddress, zeroAddress, SECOND, [], [], 0n, 0n, false, 5n, 0n], [[], [], []]]],
      ['0xb1f906b9', 'createShift((address,address,address,address,address,uint256,uint256,uint256))', (to) => [[to, zeroAddress, zeroAddress, SECOND, SECOND, 0n, 5n, 0n]]],
    ];
    for (const [selector, sig, args] of forms) {
      expect(enc(sig, args(ME)).slice(0, 10)).toBe(selector);
      expect(read(enc(sig, args(ME)))).not.toHaveProperty('redFlag');
      expect(payoutsOf(read(enc(sig, args(THIEF))))).toEqual([{ payee: THIEF }]);
    }
  });
});

it('Gearbox: the step that pays out what secures the loan, and an account opened for someone else', () => {
  const STEPS = '(address target, bytes data)[]';
  const out = (to: Address) => ({ target: PLACE, data: enc('withdrawCollateral(address,uint256,address)', [TOKEN, E18, to]) });
  const swap = { target: SECOND, data: '0x12345678' };
  for (const name of ['multicall', 'closeCreditAccount']) {
    const f = `${name}(address,${STEPS})`;
    expect(payoutsOf(read(enc(f, [SECOND, [swap, out(ME), out(THIEF)]])))).toEqual([{ payee: THIEF, takes: [{ token: TOKEN, amount: E18 }] }]);
    expect(read(enc(f, [SECOND, [swap, out(ME)]]))).not.toHaveProperty('redFlag');
    expect(read(enc(f, [SECOND, [swap, out(THIEF)]]).slice(0, 300) as Hex)).toMatchObject({ redFlag: 'unreadable' });
  }
  const open = `openCreditAccount(address,${STEPS},uint256)`;
  expect(payoutsOf(read(enc(open, [THIEF, [], 0n])))).toEqual([{ payee: THIEF }]);
  expect(read(enc(open, [ME, [out(ME)], 0n]))).not.toHaveProperty('redFlag');
});

describe('A4-J123: tokens locked at Aerodrome', () => {
  it('whose the lock is that another one, or more tokens, are put into: asked of the chain', () => {
    for (const [sig, args, id] of [
      ['merge(uint256,uint256)', [1n, 2n], 2n],
      ['increaseAmount(uint256,uint256)', [3n, E18], 3n],
      ['depositFor(uint256,uint256)', [4n, E18], 4n],
    ] as [string, bigint[], bigint][]) {
      const tx = { to: PLACE, value: 0n, data: enc(sig, args) };
      const d = read(tx.data);
      expect(riskOf(d)).toBe('caution');
      expect(positionsToCheck(d, tx, ME)).toEqual([{ tokenId: id, via: PLACE, router: false, soft: true }]);
      expect(payoutsOf(withPositionOwners(d, { kind: 'other', owner: THIEF }))).toEqual([{ payee: THIEF }]);
      expect(withPositionOwners(d, { kind: 'mine' })).toEqual(d);
    }
  });
});

it('Balancer’s vault: what it keeps, or may take, for someone else (A4-J149)', () => {
  const F = 'manageUserBalance((uint8,address,uint256,address,address)[])';
  const step = (kind: number, asset: Address, to: Address) => [kind, asset, E18, ME, to];
  // Taken out, passed on inside, and passed on by the allowance that the first swap left behind.
  for (const kind of [1, 2, 3]) {
    expect(payoutsOf(read(enc(F, [[step(3, TOKEN, ME), step(kind, TOKEN, THIEF)]])))).toEqual([{ payee: THIEF, takes: [{ token: TOKEN, amount: E18 }] }]);
    expect(read(enc(F, [[step(kind, TOKEN, ME)]]))).not.toHaveProperty('redFlag');
  }
  // The coin, put in for someone else.
  expect(payoutsOf(read(enc(F, [[step(0, zeroAddress, THIEF)]]), E18))).toEqual([{ payee: THIEF, takes: [] }]);
  expect(read(enc(F, [[step(3, TOKEN, THIEF)]]).slice(0, 300) as Hex)).toMatchObject({ redFlag: 'unreadable' });
});

it('rewards that go to the owner again: no one is named', () => {
  for (const [sig, args] of [
    ['set_rewards_receiver(address)', [zeroAddress]],
    ['setRewardRedirect(address)', [zeroAddress]],
    ['claim_rewards(address,address)', [ME, zeroAddress]],
  ] as [string, unknown[]][]) expect(read(enc(sig, args))).not.toHaveProperty('redFlag');
});

it('a list of words that ends too early names nobody that the call would not', () => {
  // The bytes that are not there are zeros to the contract as well.
  expect(read(enc('enterExitQueue(uint256,address)', [E18, THIEF]).slice(0, 74) as Hex)).toMatchObject({ redFlag: 'payee', payee: zeroAddress });
  expect(encodeAbiParameters(parseAbiParameters('uint256'), [1n])).toHaveLength(66);
});

it('A4-J155: Merkl’s rewards, with a receiver for each of them', () => {
  const claimFor = (...to: Address[]) => enc('claimWithRecipient(address[],address[],uint256[],bytes32[][],address[],bytes[])', [to.map(() => ME), to.map(() => TOKEN), to.map(() => E18), to.map(() => [zeroHash]), to, to.map(() => '0x')]);
  // (0 is whom the holder has set before.)
  for (const data of [claimFor(ME), claimFor(ME, zeroAddress)]) expect(read(data)).not.toHaveProperty('redFlag');
  // No amount is said: what the call names is all that was ever earned.
  expect(payoutsOf(read(claimFor(THIEF)))).toEqual([{ payee: THIEF }]);
  expect(payoutsOf(read(claimFor(ME, THIEF, SECOND, THIEF)))).toEqual([{ payee: THIEF }, { payee: SECOND }]);
  expect(read(claimFor(ME, THIEF).slice(0, 600) as Hex)).toMatchObject({ redFlag: 'unreadable' });
});

it('A4-J156: Centrifuge’s shares, sent to another network', () => {
  const wide = (a: Address) => `0x${a.slice(2).padStart(64, '0')}` as Hex;
  const old = (to: Address) => enc('crosschainTransferShares(uint16,uint64,bytes16,bytes32,uint128,uint128)', [2, 7n, `0x${'01'.repeat(16)}`, wide(to), E18, 0n]);
  const now = (to: Address, back: Address) => enc('crosschainTransferShares(uint16,uint64,bytes16,bytes32,uint128,uint128,uint128,address)', [2, 7n, `0x${'01'.repeat(16)}`, wide(to), E18, 0n, 0n, back]);
  for (const data of [old(ME), now(ME, ME)]) expect(read(data)).not.toHaveProperty('redFlag');
  for (const data of [old(THIEF), now(THIEF, ME)]) expect(payoutsOf(read(data))).toEqual([{ payee: THIEF }]);
  // Who gets the rest of the fee.
  expect(payoutsOf(read(now(ME, THIEF), 5n))).toEqual([{ payee: THIEF, takes: [] }]);
});

describe('A4-J161: swaps at the exchanges made after Uniswap’s', () => {
  const ROUTE = [[TOKEN, SECOND, false, PLACE]];
  const V1 = '(bytes,address,uint256,uint256,uint256)';
  const V2 = '(bytes,address,uint256,uint256)';
  const path = `0x${TOKEN.slice(2)}000bb8${SECOND.slice(2)}` as Hex;
  const swaps: Call[] = [
    // V2's kind (Sushi, PancakeSwap, QuickSwap), and Aerodrome's.
    ['swapExactTokensForTokens(uint256,uint256,address[],address,uint256)', (to) => [E18, 0n, [TOKEN, SECOND], to, 1n]],
    ['swapTokensForExactTokens(uint256,uint256,address[],address,uint256)', (to) => [E18, E18, [TOKEN, SECOND], to, 1n]],
    ['swapExactTokensForETH(uint256,uint256,address[],address,uint256)', (to) => [E18, 0n, [TOKEN, SECOND], to, 1n]],
    ['swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', (to) => [E18, 0n, [TOKEN, SECOND], to, 1n]],
    ['swapExactETHForTokens(uint256,address[],address,uint256)', (to) => [0n, [TOKEN, SECOND], to, 1n], { value: E18 }],
    ['swapETHForExactTokens(uint256,address[],address,uint256)', (to) => [E18, [TOKEN, SECOND], to, 1n], { value: E18 }],
    ['addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, SECOND, E18, E18, 0n, 0n, to, 1n]],
    ['addLiquidityETH(address,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, E18, 0n, 0n, to, 1n], { value: E18 }],
    ['removeLiquidity(address,address,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, SECOND, E18, 0n, 0n, to, 1n]],
    ['removeLiquidityETH(address,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, E18, 0n, 0n, to, 1n]],
    ['removeLiquidityWithPermit(address,address,uint256,uint256,uint256,address,uint256,bool,uint8,bytes32,bytes32)', (to) => [TOKEN, SECOND, E18, 0n, 0n, to, 1n, true, 27, zeroHash, zeroHash]],
    ['removeLiquidityETHWithPermit(address,uint256,uint256,uint256,address,uint256,bool,uint8,bytes32,bytes32)', (to) => [TOKEN, E18, 0n, 0n, to, 1n, true, 27, zeroHash, zeroHash]],
    ['swapExactTokensForTokens(uint256,uint256,(address,address,bool,address)[],address,uint256)', (to) => [E18, 0n, ROUTE, to, 1n]],
    ['swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,(address,address,bool,address)[],address,uint256)', (to) => [E18, 0n, ROUTE, to, 1n]],
    ['swapExactETHForTokens(uint256,(address,address,bool,address)[],address,uint256)', (to) => [0n, ROUTE, to, 1n], { value: E18 }],
    ['UNSAFE_swapExactTokensForTokens(uint256[],(address,address,bool,address)[],address,uint256)', (to) => [[E18, 0n], ROUTE, to, 1n]],
    ['addLiquidity(address,address,bool,uint256,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, SECOND, false, E18, E18, 0n, 0n, to, 1n]],
    ['addLiquidityETH(address,bool,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, false, E18, 0n, 0n, to, 1n], { value: E18 }],
    ['removeLiquidity(address,address,bool,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, SECOND, false, E18, 0n, 0n, to, 1n]],
    ['removeLiquidityETH(address,bool,uint256,uint256,uint256,address,uint256)', (to) => [TOKEN, false, E18, 0n, 0n, to, 1n]],
    // V3's kind: told by a fee, by a step, or by who made the pool.
    ...['exactInputSingle', 'exactOutputSingle'].flatMap((f): Call[] => [
      [`${f}((address,address,uint24,address,uint256,uint256,uint256,uint160))`, (to) => [[TOKEN, SECOND, 500, to, 1n, E18, 0n, 0n]]],
      [`${f}((address,address,int24,address,uint256,uint256,uint256,uint160))`, (to) => [[TOKEN, SECOND, 100, to, 1n, E18, 0n, 0n]]],
      [`${f}((address,address,address,address,uint256,uint256,uint256,uint160))`, (to) => [[TOKEN, SECOND, zeroAddress, to, 1n, E18, 0n, 0n]]],
      [`${f}((address,address,uint24,address,uint256,uint256,uint160))`, (to) => [[TOKEN, SECOND, 500, to, E18, 0n, 0n]]],
    ]),
    ['exactInputSingle((address,address,address,uint256,uint256,uint256,uint160))', (to) => [[TOKEN, SECOND, to, 1n, E18, 0n, 0n]]],
    ['exactInputSingleSupportingFeeOnTransferTokens((address,address,address,uint256,uint256,uint256,uint160))', (to) => [[TOKEN, SECOND, to, 1n, E18, 0n, 0n]]],
    ...['exactInput', 'exactOutput'].flatMap((f): Call[] => [
      [`${f}(${V1})`, (to) => [[path, to, 1n, E18, 0n]]],
      [`${f}(${V2})`, (to) => [[path, to, E18, 0n]]],
    ]),
    ['swapExactTokensForTokens(uint256,uint256,address[],address)', (to) => [E18, 0n, [TOKEN, SECOND], to]],
    ['swapTokensForExactTokens(uint256,uint256,address[],address)', (to) => [E18, E18, [TOKEN, SECOND], to]],
    ['exactInputStableSwap(address[],uint256[],uint256,uint256,address)', (to) => [[TOKEN, SECOND], [2n], E18, 0n, to]],
    ['exactOutputStableSwap(address[],uint256[],uint256,uint256,address)', (to) => [[TOKEN, SECOND], [2n], E18, E18, to]],
    // A position made for someone, and what is sent on.
    ['mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))', (to) => [[TOKEN, SECOND, 500, -10, 10, E18, E18, 0n, 0n, to, 1n]]],
    ['mint((address,address,int24,int24,int24,uint256,uint256,uint256,uint256,address,uint256,uint160))', (to) => [[TOKEN, SECOND, 100, -100, 100, E18, E18, 0n, 0n, to, 1n, 0n]]],
    ['mint((address,address,address,int24,int24,uint256,uint256,uint256,uint256,address,uint256))', (to) => [[TOKEN, SECOND, zeroAddress, -10, 10, E18, E18, 0n, 0n, to, 1n]]],
    ['mint((address,address,int24,int24,uint256,uint256,uint256,uint256,address,uint256))', (to) => [[TOKEN, SECOND, -10, 10, E18, E18, 0n, 0n, to, 1n]]],
    ['unwrapWETH9(uint256,address)', (to) => [0n, to]],
    ['unwrapWNativeToken(uint256,address)', (to) => [0n, to]],
    ['sweepToken(address,uint256,address)', (to) => [TOKEN, 0n, to]],
    ['unwrapWETH9WithFee(uint256,address,uint256,address)', (to) => [0n, to, 1n, SECOND]],
    ['sweepTokenWithFee(address,uint256,address,uint256,address)', (to) => [TOKEN, 0n, to, 1n, SECOND]],
  ];
  it.each(swaps)('%s: red to someone else, blue to the owner', (sig, args, { value = 0n } = {}) => {
    const d = read(enc(sig, args(THIEF)), value);
    expect(payoutsOf(d)).toEqual([{ payee: THIEF }]);
    // What was sent along is swapped or put in: it is not said to be lost on the contract.
    expect(d).not.toHaveProperty('noCoin');
    expect(riskOf(d)).toBe('danger');
    const own = read(enc(sig, args(ME)), value);
    expect(own).not.toHaveProperty('redFlag');
    expect(riskOf(own)).toBe('caution');
    expect(payoutsOf(read(enc('multicall(uint256,bytes[])', [1n, [enc(sig, args(ME)), enc(sig, args(THIEF))]]), value))).toEqual([{ payee: THIEF }]);
  });

  describe('A4-J169: what is left on the router, token by token', () => {
    const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
    const [CALLER, HERE] = ['0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002'] as const;
    // PancakeSwap's router, made as SwapRouter02 is; and V3's first form, with a deadline.
    const one = (to: Address, [from, into]: Address[] = [TOKEN, WETH], amount = E18, price = 0n) => enc('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))', [[from, into, 500, to, amount, 0n, price]]);
    const first = (to: Address, [from, into]: Address[] = [TOKEN, WETH]) => enc('exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))', [[from, into, 500, to, 1n, E18, 0n, 0n]]);
    const stable = (to: Address, pair: Address[] = [TOKEN, SECOND], amount = E18) => enc('exactInputStableSwap(address[],uint256[],uint256,uint256,address)', [pair, [2n], amount, 0n, to]);
    const asked = (...calls: Hex[]) => {
      const tx = { to: PLACE, value: 0n, data: enc('multicall(uint256,bytes[])', [1n, calls]) };
      return { d: read(tx.data), tx };
    };
    const all = (...calls: Hex[]) => asked(...calls).d;
    const out = (to: Address) => enc('unwrapWETH9(uint256,address)', [0n, to]);
    const sweep = (token: Address, to: Address) => enc('sweepToken(address,uint256,address)', [token, 0n, to]);
    const pull = (token: Address) => enc('pull(address,uint256)', [token, E18]);

    it('blue: sent on to the owner by its own name, or all of it used by the next swap', () => {
      for (const calls of [
        [one(CALLER)],
        [one(HERE), out(ME)],
        [one(HERE), enc('unwrapWETH9(uint256)', [0n])],
        [one(PLACE), out(ME)],
        [first(zeroAddress), out(ME)],
        [first(zeroAddress), enc('unwrapWNativeToken(uint256,address)', [0n, ME])],
        [one(HERE), sweep(WETH, ME)],
        [stable(HERE), sweep(SECOND, ME)],
        [stable(HERE), enc('sweepToken(address,uint256)', [SECOND, 0n])],
        [stable(HERE), one(ME, [SECOND, WETH], 0n)],
        [stable(HERE), one(HERE, [SECOND, WETH], 0n), out(ME)],
        [pull(TOKEN), stable(ME, [TOKEN, SECOND], 0n)],
        [pull(TOKEN), sweep(TOKEN, ME)],
        // With a fee for the site, of 1 % at most by the contract's own limit (A4-J170).
        [one(HERE), enc('unwrapWETH9WithFee(uint256,uint256,address)', [0n, 10n, SECOND])],
        [stable(HERE), enc('sweepTokenWithFee(address,uint256,uint256,address)', [SECOND, 0n, 10n, THIEF])],
        [first(zeroAddress), enc('unwrapWNativeTokenWithFee(uint256,address,uint256,address)', [0n, ME, 10n, SECOND])],
      ]) {
        const { d, tx } = asked(...calls);
        expect(d).not.toHaveProperty('redFlag');
        expect([positionsToCheck(d, tx, ME), payeesToCheck(d, tx, ME)]).toEqual([null, null]);
      }
    });

    it('red, the router named: left there, whatever else is sent on', () => {
      for (const calls of [
        [one(HERE)],
        [one(PLACE)],
        [first(zeroAddress)],
        [out(ME), one(HERE)],
        [stable(HERE), sweep(TOKEN, ME)],
        [stable(HERE), one(ME)],
        [stable(HERE), one(ME, [SECOND, WETH], 1n)],
        // With a price at which it stops, it may leave some; an exact output's 0 is no "all of it".
        [stable(HERE), one(ME, [SECOND, WETH], 0n, 1n)],
        [stable(HERE), enc('exactOutputStableSwap(address[],uint256[],uint256,uint256,address)', [[SECOND, TOKEN], [2n], 0n, E18, ME])],
        [one(HERE), stable(HERE), out(ME)],
        [stable(HERE), one(HERE, [TOKEN, THIEF]), out(ME)],
        [pull(TOKEN), sweep(SECOND, ME)],
      ]) expect(payoutsOf(all(...calls))).toEqual([{ payee: PLACE }]);
      expect(payoutsOf(read(one(PLACE)))).toEqual([{ payee: PLACE }]);
    });

    it('red: who gets it, by a sweep, an unwrap or a position made of it', () => {
      expect(payoutsOf(all(one(HERE), out(THIEF)))).toEqual([{ payee: THIEF }]);
      expect(payoutsOf(all(stable(HERE), one(THIEF, [SECOND, WETH], 0n)))).toEqual([{ payee: THIEF }]);
      expect(payoutsOf(all(first(zeroAddress), enc('unwrapWNativeTokenWithFee(uint256,address,uint256,address)', [0n, THIEF, 10n, SECOND])))).toEqual([{ payee: THIEF }]);
      const made = enc('mint((address,address,uint24,int24,int24,uint256,uint256,address))', [[TOKEN, SECOND, 500, -10, 10, 0n, 0n, THIEF]]);
      expect(payoutsOf(all(pull(TOKEN), pull(SECOND), made, sweep(TOKEN, ME), sweep(SECOND, ME)))).toEqual([{ payee: THIEF }]);
      // Anything at all done at the positions contract with what lies there: not read, as at Uniswap's own.
      expect(all(pull(TOKEN), enc('callPositionManager(bytes)', ['0x']), sweep(TOKEN, ME))).toMatchObject({ redFlag: 'unreadable' });
    });

    it('a mark that is not one of the router’s is an address like any other', () => {
      expect(payoutsOf(read(first(HERE)))).toEqual([{ payee: HERE }]);
      expect(payoutsOf(read(one(zeroAddress)))).toEqual([{ payee: zeroAddress }]);
    });

    it('one token that may be the network’s wrapped coin, unwrapped after it: asked of the chain', () => {
      const { d, tx } = asked(one(HERE, [TOKEN, SECOND]), out(ME));
      expect(d).not.toHaveProperty('redFlag');
      expect(positionsToCheck(d, tx, ME)).toEqual([{ tokenId: 0n, via: PLACE, router: false, coin: SECOND }]);
      expect(withPositionOwners(d, { kind: 'unknown' })).toMatchObject({ redFlag: 'unreadable' });
      // Two cannot both be it, and one left after the unwrap is not what was unwrapped.
      expect(payoutsOf(all(one(HERE, [TOKEN, SECOND]), one(HERE, [SECOND, THIEF]), out(ME)))).toEqual([{ payee: PLACE }]);
      expect(payoutsOf(all(out(ME), one(HERE, [TOKEN, SECOND])))).toEqual([{ payee: PLACE }]);
    });

    it('a plain name alone (pull, wrapETH): the router is named once the chain says that it is one', () => {
      for (const data of [pull(TOKEN), enc('wrapETH(uint256)', [E18]), enc('multicall(bytes[])', [[pull(TOKEN), enc('refundETH()', [])]])]) {
        const tx = { to: PLACE, value: 0n, data };
        const d = read(data);
        expect(d).not.toHaveProperty('redFlag');
        const checks = payeesToCheck(d, tx, ME);
        // (`unread`: refundETH(), told as a call that is not read when it comes alone, the owner's decision D8.)
        expect(checks).toEqual([{ payee: PLACE, is: 'positionManager', ...(d.kind === 'batch' ? { unread: 1 } : null) }]);
        expect(payoutsOf(withCheckedPayee(d, checks![0]))).toEqual([{ payee: PLACE }]);
        expect(withCheckedPayee(d, null)).toEqual(d);
      }
    });

    it('liquidity added by such a router: whose the position is, at the contract that the router names', () => {
      const more = enc('increaseLiquidity((address,address,uint256,uint256,uint256))', [[TOKEN, SECOND, 7n, 0n, 0n]]);
      const { d, tx } = asked(pull(TOKEN), more, sweep(TOKEN, ME));
      expect(d).not.toHaveProperty('redFlag');
      expect(positionsToCheck(d, tx, ME)).toEqual([{ tokenId: 7n, via: PLACE, router: true, soft: true }]);
    });
  });

  it('liquidity added to a position there: whose it is is asked of the chain; a contract that knows no owner leaves it as it was read', () => {
    const more = enc('increaseLiquidity((uint256,uint256,uint256,uint256,uint256,uint256))', [[7n, E18, E18, 0n, 0n, 1n]]);
    expect(more.slice(0, 10)).toBe('0x219f5d17');
    for (const data of [more, enc('multicall(bytes[])', [[more, enc('refundETH()', [])]])]) {
      const tx = { to: PLACE, value: 0n, data };
      const d = read(data);
      expect(riskOf(d)).toBe('caution');
      expect(positionsToCheck(d, tx, ME)).toEqual([{ tokenId: 7n, via: PLACE, router: false, soft: true }]);
      expect(payoutsOf(withPositionOwners(d, { kind: 'other', owner: THIEF }))).toEqual([{ payee: THIEF }]);
      expect(withPositionOwners(d, { kind: 'mine' })).toEqual(d);
    }
  });

  it('A4-J171: paid in the coin, it is not said to stay on the contract; A4-J173: WETH that lies at Balancer, paid out as the coin, is not what was sent along', () => {
    // A Pendle purchase by its first word (its structs are long, and only that word is read).
    const pendle = `0x2756ce06${THIEF.slice(2).toLowerCase().padStart(64, '0')}${'0'.repeat(64 * 20)}` as Hex;
    expect(read(pendle, E18)).toEqual(expect.not.objectContaining({ noCoin: true }));
    expect(payoutsOf(read(pendle, E18))).toEqual([{ payee: THIEF }]);
    expect(read(enc('add_collateral(uint256,address)', [0n, THIEF]), E18)).not.toHaveProperty('noCoin');
    const books = (kind: number, value: bigint) => read(enc('manageUserBalance((uint8,address,uint256,address,address)[])', [[[kind, zeroAddress, E18, ME, THIEF]]]), value);
    expect(payoutsOf(books(0, E18))).toEqual([{ payee: THIEF, takes: [] }]);
    expect(payoutsOf(books(1, 0n))).toEqual([{ payee: THIEF }]);
  });

  it('cut off in the middle, or pointing past its end, it is not read as the owner’s', () => {
    const data = enc(`exactInput(${V2})`, [[path, THIEF, E18, 0n]]);
    expect(riskOf(read(data.slice(0, 80) as Hex))).toBe('danger');
    const far = `${data.slice(0, 10)}${'f'.repeat(64)}${data.slice(74)}` as Hex;
    expect(riskOf(read(far))).toBe('danger');
  });
});
