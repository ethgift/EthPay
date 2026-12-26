import { encodeFunctionData, getAddress, maxUint256, parseAbi, zeroAddress, zeroHash, type Address, type Hex } from 'viem';

import { strangenessOf } from '@/core/contacts/lookalike';

import { decodeTransaction, rightsOf, type Decoded } from '../decode';
import { withPayee } from '../payee';
import type { Right } from '../rights';
import { gettersOf, heaviestFirst, holdersOf, isForOneself, isLost, isNobody, isToStranger, WEIGHT, weighs, weighsRight } from '../weigh';

/**
 * Which call of a request weighs the most, in which order all of them are told, and who is nobody (the owner's decisions
 * D7 and D8 of 2026-12-24): the request sheet and the question after its swipe take all three from one place, and so
 * speak of the same call and the same person first, wherever a site puts them.
 */

// Public development addresses and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const PLACE = getAddress('0xAC0F906E433d58FA868F936E8A43230473652885');

const abi = parseAbi([
  'function setApprovalForAll(address to, bool yes)',
  'function setWithdrawalAddress(address node, address to, bool now)',
  'function setAuthorization(address to, bool yes)',
  'function approve(address to, uint256 amount)',
  'function approveDelegation(address to, uint256 amount)',
  'function transfer(address to, uint256 amount)',
  'function transferFrom(address from, address to, uint256 amount)',
  'function delegateTo(address to, (bytes signature, uint256 expiry) approval, bytes32 salt)',
  'function setClaimerFor(address to)',
  'function claim()',
  'function changeOwner(address owner, address to)',
  'function transferOwnership(address to)',
  'function setPayout(address to)',
  'function renounceOwnership()',
  'function transferLockOwnership(address token, uint256 index, uint256 lock, address to)',
  'function ship(address to, bytes rules, address[] tokens, uint256[] amounts)',
  'function setAuthPubkeyHash(bytes key, uint32 nonce)',
  'function multicall(bytes[] calls)',
]);
const call = (functionName: string, ...args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never);
const multi = (...calls: Hex[]) => call('multicall', calls);
const read = (data: Hex, value = 0n): Decoded => {
  const tx = { to: PLACE, value, data };
  return withPayee(decodeTransaction(tx), tx, ME);
};
const E18 = 10n ** 18n;

const COLLECTION = call('setApprovalForAll', WHO, true);
const OVER = call('setWithdrawalAddress', ME, WHO, true);
const TAKE = call('setAuthorization', WHO, true);
const ALL = call('approve', WHO, maxUint256);
const BORROW = call('approveDelegation', WHO, maxUint256);
const SEND = call('transfer', WHO, 5n * E18);
const LIMITED = call('approve', WHO, 5n * E18);
const ENTRUST = call('delegateTo', WHO, { signature: '0x', expiry: 0n }, zeroHash);
const REWARDS = call('setClaimerFor', WHO);
const HANDS = call('transferOwnership', WHO);
const UNREAD = call('claim');
const BACK = [call('approve', WHO, 0n), call('setApprovalForAll', WHO, false)];
/** Tokens that a call names, each up to so much (1inch's Aqua). */
const ship = (...amounts: bigint[]) => call('ship', WHO, '0x', [PLACE, OTHER].slice(0, amounts.length), amounts);

it('the scale: what can be taken for good or whole before what goes once, and what gives nothing last', () => {
  const steps = [[COLLECTION], [OVER], [TAKE], [ALL, BORROW], [SEND, LIMITED, HANDS, call('setPayout', WHO)], [ENTRUST], [REWARDS], [UNREAD, call('renounceOwnership'), call('setAuthorization', WHO, false)], BACK].map((alike) => alike.map((data) => weighs(read(data))));
  for (const alike of steps) expect(new Set(alike).size).toBe(1);
  const falling = steps.map(([w]) => w);
  expect(falling).toEqual([...falling].sort((a, b) => b - a));
  expect(new Set(falling).size).toBe(steps.length);
  expect(falling.at(-1)).toBe(WEIGHT.nothing);
});

it('coin and an NFT that are sent weigh as a token does', () => {
  for (const d of [read('0x', E18), read(call('transferFrom', ME, WHO, 7n)), read(SEND)]) expect([d.kind, weighs(d)]).toEqual([d.kind, WEIGHT.once]);
});

it('a lasting right weighs the same alone as in its call', () => {
  for (const data of [OVER, TAKE, BORROW, ENTRUST, REWARDS, ship(5n)]) {
    const d = read(data);
    expect(rightsOf(d).map(weighsRight)).toEqual([weighs(d)]);
  }
});

it('one to take the tokens that its call names weighs what an allowance of them does: up to a limit, or all of one', () => {
  expect([ship(5n), ship(5n, 7n), ship(maxUint256), ship(5n, maxUint256)].map((data) => weighs(read(data)))).toEqual([LIMITED, LIMITED, ALL, ALL].map((data) => weighs(read(data))));
});

describe('who gets something by a call', () => {
  it.each<[string, Hex, Address[]]>([
    ['what is sent', SEND, [WHO]],
    ['an allowance', LIMITED, [WHO]],
    ['a collection', COLLECTION, [WHO]],
    ['a right', TAKE, [WHO]],
    ['a contract', HANDS, [WHO]],
    ['where its money goes', call('setPayout', WHO), [WHO]],
    ['nobody by a contract that is given to nobody', call('transferOwnership', zeroAddress), []],
    ['nobody by an allowance taken back', BACK[0], []],
    ['nor by a collection taken back', BACK[1], []],
    ['nor by a right taken back', call('setAuthorization', WHO, false), []],
    ['nor by a call that is not read', UNREAD, []],
    ['nor by what is given to nobody', call('changeOwner', ME, zeroAddress), []],
    ['the one of two that is somebody', call('changeOwner', WHO, zeroAddress), [WHO]],
  ])('%s', (_name, data, who) => expect(gettersOf(read(data))).toEqual(who));
});

// `WHO` is a friend of the owner's here, and `OTHER` a stranger.
describe('for a stranger, or for the account that signs alone', () => {
  const strange = strangenessOf([{ address: WHO, kind: 'contact', name: 'Friend' }], ME);
  const KEY = call('setAuthPubkeyHash', `0x${'12'.repeat(20)}`, 0);
  it.each<[string, Hex, boolean, boolean]>([
    ['an allowance to a stranger', call('approve', OTHER, 5n), true, false],
    ['to a friend', LIMITED, false, false],
    ['to the account itself', call('approve', ME, 5n), false, true],
    ['to nobody', call('approve', zeroAddress, 5n), false, true],
    ['taken back', call('approve', OTHER, 0n), false, false],
    ['a collection to a stranger', call('setApprovalForAll', OTHER, true), true, false],
    ['a collection to the account itself', call('setApprovalForAll', ME, true), false, true],
    ['a contract to a stranger', call('transferOwnership', OTHER), true, false],
    ['a contract to the account itself', call('transferOwnership', ME), false, true],
    ['a contract to nobody: it is given up', call('transferOwnership', zeroAddress), false, false],
    ['a right that whoever has a key gets', KEY, true, false],
    ['a send to a stranger', call('transfer', OTHER, 5n), true, false],
    ['a send to a friend', call('transfer', WHO, 5n), false, false],
    // What is sent to the account itself stays with the owner; what is sent to nobody is gone.
    ['a send to the account itself', call('transfer', ME, 5n), false, true],
    ['a move to the account itself', call('transferFrom', WHO, ME, 5n), false, true],
    ['a send to nobody', call('transfer', zeroAddress, 5n), false, false],
    ['a call that is not read', UNREAD, false, false],
  ])('%s', (_name, data, stranger, oneself) => {
    const d = read(data);
    expect([isToStranger(d, strange), isForOneself(d, strange)]).toEqual([stranger, oneself]);
  });
  it('of one that cannot be read, who gets it is somebody', () => {
    const d: Decoded = { kind: 'contract-call', to: PLACE, value: 0n, selector: '0x12345678', redFlag: 'owner', handedTo: null };
    expect([isToStranger(d, strange), isForOneself(d, strange)]).toEqual([true, false]);
  });
  it('told last, however much it would give', () => {
    const own = call('setApprovalForAll', ME, true);
    const to = (d: Decoded) => gettersOf(d)[0];
    expect(heaviestFirst(read(multi(own, REWARDS, LIMITED)), strange).map(to)).toEqual([WHO, WHO, ME]);
    // (Without saying who is who, by its weight.)
    expect(heaviestFirst(read(multi(REWARDS, LIMITED, own))).map(to)[0]).toBe(ME);
  });
});

describe('nobody', () => {
  const one = (data: Hex): Right => rightsOf(read(data))[0];
  it('is the zero address, and counts among nobody’s holders', () => {
    expect([isNobody(zeroAddress), isNobody(WHO)]).toEqual([true, false]);
    expect(holdersOf({ kind: 'take', to: zeroAddress, more: [WHO, zeroAddress, OTHER] })).toEqual([WHO, OTHER]);
    // (A key, or one that cannot be read.)
    expect(holdersOf({ kind: 'take', to: null })).toEqual([]);
  });
  it('what is given to nobody for good is lost; what one of two may get is not', () => {
    for (const data of [call('transferLockOwnership', PLACE, 0n, 5n, zeroAddress), call('changeOwner', ME, zeroAddress)]) expect(isLost(one(data))).toBe(true);
    for (const data of [call('transferLockOwnership', PLACE, 0n, 5n, WHO), call('changeOwner', WHO, zeroAddress), TAKE]) expect(isLost(one(data))).toBe(false);
  });
});

describe('the order the calls are told in', () => {
  /** Each call by what it is, as this file names it. */
  const written = (d: Decoded) => JSON.stringify(d, (_, x) => (typeof x === 'bigint' ? `${x}` : x));
  const names = new Map(Object.entries({ COLLECTION, OVER, TAKE, ALL, SEND, ENTRUST, REWARDS, UNREAD, BACK: BACK[0] }).map(([name, data]) => [written(read(data)), name]));
  const told = (...calls: Hex[]) => heaviestFirst(read(multi(...calls))).map((d) => names.get(written(d)) ?? 'another');
  const amounts = (...calls: Hex[]) => heaviestFirst(read(multi(...calls))).map((d) => ('amount' in d ? d.amount : null));

  it('what weighs the most, then what lasts, then what goes once, and last what takes something back', () => {
    const order = ['COLLECTION', 'OVER', 'TAKE', 'ALL', 'ENTRUST', 'REWARDS', 'SEND', 'UNREAD', 'BACK'];
    const calls = [BACK[0], UNREAD, SEND, REWARDS, ENTRUST, ALL, TAKE, OVER, COLLECTION];
    expect(told(...calls)).toEqual(order);
    expect(told(...[...calls].reverse())).toEqual(order);
  });
  it('a send that weighs the most stands first, and a right that weighs less right after it, before all other sends', () => {
    expect(told(SEND, SEND, SEND, REWARDS)).toEqual(['SEND', 'REWARDS', 'SEND', 'SEND']);
  });
  it('of one token the larger amount first', () => {
    expect(amounts(...[1n, 3n, 2n].map((n) => call('transfer', WHO, n)))).toEqual([3n, 2n, 1n]);
    // An allowance with a limit goes once too.
    expect(amounts(call('transfer', WHO, 1n), call('approve', WHO, 9n), call('approve', WHO, 0n))).toEqual([9n, 1n, 0n]);
  });
  it('of several who are handed the same contract the last one first, who keeps it', () => {
    const to = (d: Decoded) => (d.kind === 'contract-call' ? d.handedTo : undefined);
    expect(heaviestFirst(read(multi(HANDS, REWARDS, multi(call('transferOwnership', PLACE), call('transferOwnership', OTHER))))).map(to)).toEqual([OTHER, undefined, PLACE, WHO]);
  });
  it('those of a multicall inside another among the rest; and one call alone is itself', () => {
    expect(told(SEND, multi(BACK[0], TAKE), REWARDS)).toEqual(['TAKE', 'REWARDS', 'SEND', 'BACK']);
    const alone = read(TAKE);
    expect(heaviestFirst(alone)).toEqual([alone]);
  });
  it('the request is left as it was', () => {
    const d = read(multi(REWARDS, TAKE)) as Extract<Decoded, { kind: 'batch' }>;
    const before = [...d.calls];
    heaviestFirst(d);
    expect(d.calls).toEqual(before);
  });
});
