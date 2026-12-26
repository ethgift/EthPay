/**
 * Which call of a multicall the request sheet, and the question after its swipe, speak of (lead.ts; the owner's decision
 * D8 of 2026-12-24): a site puts the calls in any order, and a call that comes to nothing never stands for the others.
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbiItem, zeroAddress, type AbiFunction, type Address, type Hex } from 'viem';

import { strangenessOf, type KnownAddress } from '@/core/contacts/lookalike';

import { decodeTransaction, decodeTypedData, PERMIT2, withNumberZero, type Decoded } from '../decode';
import { addsToCoin, allowedBeside, leadOf, ownTokenOf, realSends, soldBeside, tokenOf, toOthers } from '../lead';
import { withPayee } from '../payee';
import { allCalls } from '../weigh';

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const OTHER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const SERVICE = getAddress('0x5e4e65926BA27467555EB562121fac00D24E9dD2');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');

const f = (sig: string, ...args: unknown[]): Hex => encodeFunctionData({ abi: [parseAbiItem(`function ${sig}`) as AbiFunction], args } as never);
const multi = (...calls: Hex[]): Hex => f('multicall(bytes[] data)', calls);
const read = (data: Hex, to: Address = SERVICE, value = 0n): Decoded => withPayee(decodeTransaction({ to, data, value }), { to, data, value }, ME);
const send = (to: Address, amount: bigint) => f('transfer(address,uint256)', to, amount);
const move = (to: Address, amount: bigint) => f('transferFrom(address,address,uint256)', ME, to, amount);
const CLAIM = f('claim()');
/** Who those who get something are to the owner: `OTHER` a friend of theirs, and anybody else a stranger. */
const FRIENDS: KnownAddress[] = [{ address: OTHER, kind: 'contact', name: 'Friend' }];
const STRANGE = strangenessOf(FRIENDS, ME);
/** Which call leads a site's request, and an extension's step (which names nobody). */
const lead = (calls: Hex[], unread = false) => leadOf(read(multi(...calls)), unread, STRANGE);
const ofStep = (calls: Hex[], unread = false) => leadOf(read(multi(...calls)), unread);

describe('a call that calls no function', () => {
  it('in a multicall it is one that is not read, whatever is beside it: no send of 0', () => {
    for (const empty of ['0x', '0x12', '0xa9059c'] as Hex[]) {
      expect(read(multi(empty))).toMatchObject({ kind: 'batch', calls: [{ kind: 'contract-call', to: SERVICE, value: 0n }] });
      expect(lead([empty, send(OTHER, 5n)])).toMatchObject({ kind: 'send-token', to: OTHER, amount: 5n });
      expect(lead([empty, empty])).toMatchObject({ kind: 'batch' });
    }
  });
  it('alone it sends the coin that goes with it, and so does one that somebody else carries out', () => {
    expect(read('0x', OTHER, 5n)).toEqual({ kind: 'send-native', to: OTHER, value: 5n });
    const word = (name: string, type: string) => ({ name, type });
    const signed = decodeTypedData(
      {
        types: { ForwardRequest: [word('from', 'address'), word('to', 'address'), word('value', 'uint256'), word('gas', 'uint256'), word('nonce', 'uint256'), word('deadline', 'uint48'), word('data', 'bytes')] },
        primaryType: 'ForwardRequest',
        domain: { name: 'X', version: '1', chainId: 1, verifyingContract: SERVICE },
        message: { from: ME, to: OTHER, value: '5', gas: '1', nonce: '0', deadline: '1', data: '0x' },
      },
      { self: ME },
    );
    expect(signed).toMatchObject({ kind: 'meta-tx', inner: { kind: 'send-native', to: OTHER, value: 5n } });
  });
});

describe('what comes to nothing leads nothing', () => {
  it('a send of 0 beside one that sends, in either order, and beside a call that is not read', () => {
    for (const calls of [
      [send(THIEF, 0n), send(OTHER, 5n)],
      [send(OTHER, 5n), send(THIEF, 0n)],
    ]) {
      expect(lead(calls)).toMatchObject({ kind: 'send-token', to: OTHER, amount: 5n });
      expect(realSends(read(multi(...calls)))).toHaveLength(1);
    }
    expect(lead([send(THIEF, 0n), CLAIM])).toMatchObject({ kind: 'batch' });
  });
  it('a move of 0 before a send, or before a larger move', () => {
    expect(lead([move(THIEF, 0n), send(OTHER, 5n)])).toMatchObject({ kind: 'send-token', to: OTHER });
    expect(lead([move(THIEF, 0n), move(OTHER, 5n)])).toMatchObject({ kind: 'move', to: OTHER });
  });
  it('of a contract that is not read as a token 0 may be the number of an NFT: it leads', () => {
    expect(lead([move(THIEF, 0n), CLAIM], true)).toMatchObject({ kind: 'move', to: THIEF });
  });
  it('nor does an allowance of 0, but of a contract that is not read as a token: that may be the NFT number 0', () => {
    const allow = (to: Address, amount: bigint) => f('approve(address,uint256)', to, amount);
    const of = (calls: Hex[], isToken: boolean) => leadOf(withNumberZero(read(multi(...calls)), () => isToken), !isToken, STRANGE);
    for (const beside of [allow(ME, 5n), allow(OTHER, 5n), f('setApprovalForAll(address,bool)', ME, true)]) {
      for (const calls of [[beside, allow(THIEF, 0n)], [allow(THIEF, 0n), beside]]) expect(of(calls, false)).toMatchObject({ kind: 'approve', spender: THIEF, amount: 0n });
    }
    // (Of a token none of the two is red: the request is what it is as a whole.)
    expect(of([allow(OTHER, 5n), allow(THIEF, 0n)], true)).toMatchObject({ kind: 'batch' });
    expect(of([allow(THIEF, 0n), allow(OTHER, maxUint256)], true)).toMatchObject({ spender: OTHER });
  });
  it('one alone in its multicall is still what the request is', () => {
    expect(lead([send(THIEF, 0n)])).toMatchObject({ kind: 'send-token', amount: 0n });
    // (An extension's step keeps the words of its recipe.)
    expect(ofStep([send(THIEF, 0n)])).toMatchObject({ kind: 'batch' });
  });
});

// A site put the owner's own address, or a friend's, before the one who can take everything: the title and the question
// after the swipe were of that one.
describe('what is for the account that signs, for nobody, or for a friend does not stand before what a stranger gets', () => {
  const allow = (to: Address, amount: bigint) => f('approve(address,uint256)', to, amount);
  const all = (to: Address) => f('setApprovalForAll(address,bool)', to, true);
  const takes = (to: Address) => f('setAuthorization(address,bool)', to, true);
  it.each<[string, Hex[], object]>([
    ['the same for the account itself', [allow(ME, maxUint256), allow(THIEF, maxUint256)], { kind: 'approve', spender: THIEF }],
    ['the same for nobody', [allow(zeroAddress, maxUint256), allow(THIEF, maxUint256)], { spender: THIEF }],
    ['the same for a friend', [allow(OTHER, maxUint256), allow(THIEF, maxUint256)], { spender: THIEF }],
    ['the same for Permit2, which nobody can use alone', [allow(PERMIT2, maxUint256), allow(THIEF, maxUint256)], { spender: THIEF }],
    ['more for the account itself', [all(ME), allow(THIEF, maxUint256)], { kind: 'approve', spender: THIEF }],
    ['a right for the account itself', [takes(ME), allow(THIEF, maxUint256)], { kind: 'approve', spender: THIEF }],
    ['a contract for the account itself', [f('transferOwnership(address)', ME), f('setPayout(address)', THIEF)], { redFlag: 'payout', handedTo: THIEF }],
  ])('%s', (_name, calls, expected) => {
    for (const list of [calls, [...calls].reverse()]) expect(lead(list)).toMatchObject(expected);
  });
  it('what weighs more leads, whoever it is for; but not what is for the account itself', () => {
    expect(lead([allow(THIEF, maxUint256), all(OTHER)])).toMatchObject({ kind: 'approve-all', operator: OTHER });
    expect(lead([allow(THIEF, maxUint256), all(ME)])).toMatchObject({ kind: 'approve', spender: THIEF });
  });
  it('alone it is what the request is, and so are several where nobody else gets anything', () => {
    expect(lead([all(ME)])).toMatchObject({ kind: 'approve-all', operator: ME });
    expect(lead([allow(ME, maxUint256), all(ME)])).toMatchObject({ kind: 'approve-all' });
    expect(lead([all(ME), allow(THIEF, 0n), send(THIEF, 0n)])).toMatchObject({ kind: 'approve-all', operator: ME });
    // (A call that is not read is something.)
    expect(lead([all(ME), CLAIM])).toMatchObject({ kind: 'batch' });
  });
  it('left out of the calls that are told of in the same way', () => {
    const calls = allCalls(read(multi(allow(ME, 900n), allow(THIEF, 899n))));
    expect(toOthers(calls, STRANGE)).toMatchObject([{ spender: THIEF }]);
    expect(toOthers(calls, undefined)).toHaveLength(2);
    expect(toOthers(calls.slice(0, 1), STRANGE)).toHaveLength(1);
  });
  it("an extension's step is spoken of by the first of them, as before", () => {
    expect(ofStep([allow(ME, maxUint256), allow(THIEF, maxUint256)])).toMatchObject({ spender: ME });
  });
  it('of a contract that is not read as a token, the first allowance or send for a stranger', () => {
    expect(lead([allow(OTHER, 5n), allow(THIEF, 6n)], true)).toMatchObject({ spender: THIEF });
    expect(lead([allow(OTHER, 5n), send(ME, 6n)], true)).toMatchObject({ spender: OTHER });
    expect(ofStep([allow(OTHER, 5n), allow(THIEF, 6n)], true)).toMatchObject({ spender: OTHER });
  });
});

describe('of two that weigh the same the one that gives more', () => {
  const ship = (...rows: [Address, bigint][]) => f('ship(address to, bytes rules, address[] tokens, uint256[] amounts)', THIEF, '0x', rows.map(([a]) => a), rows.map(([, n]) => n));
  it.each<[string, Hex[], [Address, bigint][]]>([
    ['the larger amount of a token that is let go by a right', [ship([JPYC, 1n]), ship([JPYC, 900n])], [[JPYC, 900n]]],
    ['all of a token before some of another', [ship([JPYC, 900n]), ship([USDC, maxUint256])], [[USDC, maxUint256]]],
  ])('%s', (_name, calls, rows) => {
    for (const list of [calls, [...calls].reverse()]) expect(lead(list)).toMatchObject({ right: { takes: rows.map(([token, n]) => ({ token, amount: n === maxUint256 ? null : n })) } });
  });
  it('a right without a limit before one that names so much of a token, wherever it stands', () => {
    const signer = f('registerAllowedOrderSigner(address,bool)', OTHER, true);
    for (const calls of [[ship([JPYC, 1n]), signer], [signer, ship([JPYC, 1n])]]) expect(lead(calls)).toMatchObject({ right: { kind: 'take', to: OTHER } });
    // And so does an allowance of everything.
    expect(lead([ship([JPYC, 1n]), f('approve(address,uint256)', OTHER, maxUint256)])).toMatchObject({ kind: 'approve', unlimited: true });
  });
});

describe('of two that weigh the same and give no amount of a token', () => {
  const borrow = (to: Address, amount: bigint) => f('approveDelegation(address,uint256)', to, amount);
  it('the larger limit for borrowing, and none before any', () => {
    for (const [less, more] of [[5n, 5000n], [5000n, maxUint256]]) {
      for (const calls of [[borrow(THIEF, less), borrow(THIEF, more)], [borrow(THIEF, more), borrow(THIEF, less)]]) {
        expect(lead(calls)).toMatchObject({ right: { kind: 'borrow', upTo: more === maxUint256 ? null : more } });
      }
    }
    // Whom the owner does not know before a friend, as everywhere.
    expect(lead([borrow(OTHER, 5000n), borrow(THIEF, 5n)])).toMatchObject({ right: { to: THIEF } });
  });
  it('the last of those who are handed the same: it is they who keep it. Of a step the first', () => {
    const [owner, payout] = [(to: Address) => f('transferOwnership(address)', to), (to: Address) => f('setPayout(address)', to)];
    for (const hand of [owner, payout]) {
      expect(lead([hand(THIEF), hand(SERVICE)])).toMatchObject({ handedTo: SERVICE });
      expect(lead([hand(SERVICE), hand(THIEF)])).toMatchObject({ handedTo: THIEF });
      // (Whoever it is: the friend who comes last has it, not the stranger before them.)
      expect(ofStep([hand(THIEF), hand(SERVICE)])).toMatchObject({ handedTo: THIEF });
    }
    // Of two different things the first; the other is said below it (RequestSheet's handedLines).
    expect(lead([payout(SERVICE), owner(THIEF)])).toMatchObject({ redFlag: 'payout' });
  });
});

describe('of two that weigh the same, whoever gets something by them: the strangest leads', () => {
  const TWIN = getAddress('0x3C44000000000000000000000000000000c093BC');
  const ROUTER = getAddress('0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af');
  const allow = (to: Address, amount: bigint) => f('approve(address,uint256)', to, amount);
  const both = (calls: Hex[], expected: object, unread = false) => {
    for (const list of [calls, [...calls].reverse()]) expect(lead(list, unread)).toMatchObject(expected);
  };
  it('one who only looks like a friend, before anybody else new', () => {
    both([allow(ROUTER, maxUint256), allow(TWIN, maxUint256)], { spender: TWIN });
    both([f('setAuthorization(address,bool)', ROUTER, true), f('setAuthorization(address,bool)', TWIN, true)], { right: { to: TWIN } });
    // Of a contract that is not read as a token the site has only to put one before the other, of the NFT number 0 say.
    for (const number of [0n, 5n]) both([allow(ROUTER, number), allow(TWIN, 6n)], { spender: TWIN }, true);
  });
  it('but the larger amount before that, and the last of those who are handed the same', () => {
    const borrow = (to: Address, amount: bigint) => f('approveDelegation(address,uint256)', to, amount);
    both([borrow(TWIN, 100n), borrow(ROUTER, maxUint256)], { right: { to: ROUTER } });
    for (const hand of ['transferOwnership(address)', 'setPayout(address)']) {
      expect(lead([f(hand, TWIN), f(hand, ROUTER)])).toMatchObject({ handedTo: ROUTER });
      expect(lead([f(hand, ROUTER), f(hand, TWIN)])).toMatchObject({ handedTo: TWIN });
    }
  });
  it('of several new admins, who all stay, whoever is the strangest', () => {
    const admin = (to: Address) => f('grantRole(bytes32,address)', `0x${'00'.repeat(32)}`, to);
    both([admin(ROUTER), admin(TWIN)], { handedTo: TWIN });
  });
  it('nobody keeps nothing: a contract that is handed to a stranger first, and to nobody then', () => {
    for (const hand of ['transferOwnership(address)', 'setPayout(address)']) both([f(hand, THIEF), f(hand, zeroAddress)], { handedTo: THIEF });
  });
});

it('the token that a request is spoken of in: that of its heaviest call, else of its first one, else its own', () => {
  const allow = (to: Address, amount: bigint) => f('approve(address,uint256)', to, amount);
  expect(tokenOf(read(send(OTHER, 5n), JPYC), STRANGE)).toBe(JPYC);
  expect(tokenOf(read(multi(CLAIM, allow(OTHER, 5n)), JPYC), STRANGE)).toBe(JPYC);
  expect(tokenOf(read(multi(f('transferOwnership(address)', THIEF), send(OTHER, 5n)), JPYC), STRANGE)).toBe(JPYC);
  expect(tokenOf(read(multi(CLAIM)), STRANGE)).toBeNull();
  expect(tokenOf(read(CLAIM), STRANGE)).toBeNull();
});

describe('what stands beside the call that leads', () => {
  const order = (token: Address, wanted: Address, amount: bigint) => f('updateAtomicRequest(address token, address wanted, (uint64 until, uint88 price, uint96 amount, bool solving) order)', token, wanted, { until: 1n, price: 1n, amount, solving: false });
  it('orders that say what they sell: each token once, in all, without the one that leads', () => {
    const d = read(multi(f('approve(address,uint256)', THIEF, maxUint256), order(JPYC, USDC, 60n), order(JPYC, OTHER, 40n), order(USDC, JPYC, 5n)));
    expect(leadOf(d, false, STRANGE)).toMatchObject({ kind: 'approve', unlimited: true });
    expect(soldBeside(d, leadOf(d, false, STRANGE))).toEqual([
      { token: JPYC, amount: 100n },
      { token: USDC, amount: 5n },
    ]);
    const alone = read(multi(CLAIM, order(JPYC, USDC, 60n)));
    expect(soldBeside(alone, leadOf(alone, false, STRANGE))).toEqual([]);
  });
  // A later one took the place of the one before it, and one of 0 took it back: a site has only to make that call fail, in
  // a multicall that goes on past it, or to have the first used by a call between the two.
  it('allowances of one token: all of them together, whatever a later call seems to do to one', () => {
    const allow = (to: Address, amount: bigint) => f('approve(address,uint256)', to, amount);
    const total = (...calls: Hex[]) => {
      const d = read(multi(...calls));
      return allowedBeside(allCalls(d), d).map((x) => x.amount);
    };
    expect(total(allow(THIEF, 5n), allow(OTHER, 7n))).toEqual([12n]);
    expect(total(allow(THIEF, 5n), allow(THIEF, 7n))).toEqual([12n]);
    expect(total(allow(THIEF, 5n), CLAIM, allow(THIEF, 7n))).toEqual([12n]);
    expect(total(allow(THIEF, 5n), f('increaseAllowance(address,uint256)', THIEF, 7n))).toEqual([12n]);
    expect(total(allow(THIEF, 5n), allow(THIEF, 0n))).toEqual([5n]);
    expect(total(allow(THIEF, 0n))).toEqual([]);
    // But for the one that the title speaks of.
    const d = read(multi(allow(THIEF, 5n), allow(OTHER, maxUint256), allow(OTHER, 7n)));
    expect(allowedBeside(allCalls(d), leadOf(d, false, STRANGE))).toEqual([{ token: SERVICE, amount: 12n }]);
  });
  it("the multicall's own token: of a send, a transferFrom or an allowance in it, and of no other call", () => {
    expect(ownTokenOf(read(multi(CLAIM, multi(move(OTHER, 5n)))))).toBe(SERVICE);
    expect(ownTokenOf(read(multi(CLAIM, f('safeTransferFrom(address,address,uint256)', ME, OTHER, 5n))))).toBeNull();
    expect(ownTokenOf(read(send(OTHER, 5n)))).toBeNull();
  });
});

it('coin that arrives on another network with more, out of what lies there: one amount', () => {
  const there = (value: bigint, coin: bigint) => ({ network: 'base' as const, call: { kind: 'send-native' as const, to: OTHER, value }, coin });
  expect(addsToCoin(there(5n, 3n))).toBe(true);
  expect(addsToCoin(there(3n, 3n))).toBe(false);
  expect(addsToCoin({ ...there(5n, 3n), network: null })).toBe(false);
});
