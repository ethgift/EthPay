/**
 * Beside a call that pays somebody else, how many of a multicall's calls the app does not read (the owner's decision D8
 * of 2026-12-24: every request sheet says the amount it touches, or that it is not known). A site could put one that
 * empties a deposit beside a payout of a cent: the sheet told of the cent alone.
 */
import { encodeFunctionData, getAddress, parseAbiItem, type AbiFunction, type Address, type Hex } from 'viem';

import { decodeTransaction, type Decoded } from '../decode';
import { payeesToCheck, withCheckedPayee, withPayee, withPositionOwners } from '../payee';

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const OTHER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const SERVICE = getAddress('0x5e4e65926BA27467555EB562121fac00D24E9dD2');
const ROUTER_02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');

const f = (sig: string, ...args: unknown[]): Hex => encodeFunctionData({ abi: [parseAbiItem(`function ${sig}`) as AbiFunction], args } as never);
const multi = (...calls: Hex[]): Hex => f('multicall(bytes[] data)', calls);
const tx = (data: Hex, to: Address = SERVICE) => ({ to, data, value: 0n });
const read = (data: Hex, to: Address = SERVICE): Decoded => withPayee(decodeTransaction(tx(data, to)), tx(data, to), ME);
const unread = (d: Decoded) => (d.kind === 'batch' ? d.unread : 'no multicall');

const CENT = f('withdraw(address,uint256,address)', USDC, 10_000n, THIEF);
const CLAIM = f('claim()');

it('a payout, and calls that are not read: how many; none where all of them pay', () => {
  expect(read(multi(CENT, CLAIM))).toMatchObject({ kind: 'batch', redFlag: 'payee', payee: THIEF, unread: 1 });
  expect(unread(read(multi(CLAIM, CENT, f('sweepAll()'), CLAIM)))).toBe(3);
  // Inside another multicall, too.
  expect(unread(read(multi(CENT, multi(CLAIM, CLAIM))))).toBe(2);
  expect(read(multi(CENT, CENT))).not.toHaveProperty('unread');
  // One that pays the owner is told as one that is not read when it comes alone.
  expect(unread(read(multi(CENT, f('withdraw(address,uint256,address)', USDC, 5n, ME))))).toBe(1);
});

it('what the sheet tells of besides is none of them: a send, an allowance, a lasting right, a contract handed over', () => {
  const told = [f('transfer(address,uint256)', THIEF, 5n), f('approve(address,uint256)', THIEF, 5n), f('setAuthorization(address,bool)', THIEF, true), f('transferOwnership(address)', THIEF)];
  expect(read(multi(CENT, ...told))).toMatchObject({ redFlag: 'payee' });
  expect(read(multi(CENT, ...told))).not.toHaveProperty('unread');
  expect(unread(read(multi(CENT, ...told, CLAIM)))).toBe(1);
});

it('without a payout nothing is counted: the sheet says of such a multicall what it says of any call that is not read', () => {
  expect(read(multi(CLAIM, CLAIM))).not.toHaveProperty('unread');
  // Uniswap's own calls are all read, or the whole is red as one that is not.
  expect(read(multi(f('unwrapWETH9(uint256,address)', 1n, THIEF), f('refundETH()')), ROUTER_02)).toMatchObject({ redFlag: 'payee' });
  expect(read(multi(f('unwrapWETH9(uint256,address)', 1n, THIEF), f('refundETH()')), ROUTER_02)).not.toHaveProperty('unread');
});

it('one that pays only if the contract is a vault: counted with what the chain says of it', () => {
  const vault = multi(f('deposit(uint256,address)', 5n, THIEF), CLAIM);
  const checks = payeesToCheck(read(vault), tx(vault), ME)!;
  expect(checks).toEqual([{ payee: THIEF, is: 'asset', unread: 1 }]);
  expect(withCheckedPayee(read(vault), checks[0])).toMatchObject({ redFlag: 'payee', payee: THIEF, unread: 1 });
  // It is none: the call is as it was read.
  expect(withCheckedPayee(read(vault), null)).not.toHaveProperty('unread');
  // Beside one that pays by its own words.
  const both = multi(CENT, f('deposit(uint256,address)', 5n, OTHER));
  expect(unread(read(both))).toBe(1);
  const [check] = payeesToCheck(read(both), tx(both), ME)!;
  expect(withCheckedPayee(read(both), check)).toMatchObject({ payees: [{ payee: THIEF }, { payee: OTHER }] });
  expect(withCheckedPayee(read(both), check)).not.toHaveProperty('unread');
});

it('one that adds to a lock, whose owner the chain is asked for', () => {
  const lock = multi(f('increaseAmount(uint256,uint256)', 7n, 5n), CLAIM);
  expect(withPositionOwners(read(lock), { kind: 'other', owner: THIEF })).toMatchObject({ redFlag: 'payee', payee: THIEF, unread: 1 });
});
