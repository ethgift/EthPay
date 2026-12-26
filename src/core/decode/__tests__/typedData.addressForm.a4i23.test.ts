/**
 * A4-I23 (the security review of 2026-12-23): a site may write an address in capitals, or with one letter's case off.
 * The app's readers take it, so the whole sheet came up and was confirmed, and only then the signer refused it. The
 * addresses are written in their right form for the signature: the 20 bytes signed are the same. Through the browser
 * screen: components/browser/__tests__/typedDataSigned.test.tsx.
 */
import { getAddress, hashTypedData, type Hex } from 'viem';

import { withAddressForm } from '../decode';

// Public development addresses (Hardhat/Foundry), well-known contracts and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const FRIEND = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
const capitals = (a: string) => `0x${a.slice(2).toUpperCase()}`;
/** The case of one letter changed: what a slip of the hand, or a site's own list, may give. */
const oneOff = (a: string) => {
  const at = a.slice(2).search(/[a-f]/) + 2;
  return `${a.slice(0, at)}${a[at].toUpperCase()}${a.slice(at + 1)}`;
};
const hash = (types: Record<string, unknown>, primaryType: string, message: unknown): Hex =>
  hashTypedData({ domain: { name: 'x', chainId: 1, verifyingContract: JPYC }, types, primaryType, message } as never);

const PERMIT = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
  ],
};
const BATCH = {
  PermitBatch: [
    { name: 'details', type: 'PermitDetails[]' },
    { name: 'spender', type: 'address' },
  ],
  PermitDetails: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint160' },
  ],
};
const LISTS = {
  Swap: [
    { name: 'path', type: 'address[]' },
    { name: 'pairs', type: 'address[2][]' },
    { name: 'order', type: 'Order' },
  ],
  Order: [
    { name: 'maker', type: 'address' },
    { name: 'note', type: 'string' },
  ],
};

describe.each([
  ['in capitals', capitals],
  ["with one letter's case off", oneOff],
])('addresses %s', (_name, odd) => {
  it('of the message itself: signed as the same data in its right form', () => {
    const right = { owner: ME, spender: FRIEND, value: '5' };
    const given = { ...right, spender: odd(FRIEND) };
    expect(() => hash(PERMIT, 'Permit', given)).toThrow(/invalid/i);
    const out = withAddressForm(PERMIT, 'Permit', given);
    expect(out).toEqual(right);
    expect(hash(PERMIT, 'Permit', out)).toBe(hash(PERMIT, 'Permit', right));
  });

  it('in a list of structs, in lists of addresses and in a struct in a struct', () => {
    const batch = { details: [{ token: JPYC, amount: '1' }, { token: PERMIT2, amount: '2' }], spender: FRIEND };
    const givenBatch = { details: [{ token: odd(JPYC), amount: '1' }, { token: odd(PERMIT2), amount: '2' }], spender: odd(FRIEND) };
    expect(hash(BATCH, 'PermitBatch', withAddressForm(BATCH, 'PermitBatch', givenBatch))).toBe(hash(BATCH, 'PermitBatch', batch));
    // A string is signed letter for letter: one that reads as an address is not touched.
    const swap = { path: [ME, JPYC], pairs: [[ME, FRIEND]], order: { maker: FRIEND, note: odd(FRIEND) } };
    const givenSwap = { path: [ME, odd(JPYC)], pairs: [[ME, odd(FRIEND)]], order: { maker: odd(FRIEND), note: odd(FRIEND) } };
    expect(withAddressForm(LISTS, 'Swap', givenSwap)).toEqual(swap);
    expect(hash(LISTS, 'Swap', withAddressForm(LISTS, 'Swap', givenSwap))).toBe(hash(LISTS, 'Swap', swap));
  });
});

it('data whose addresses are in order, or in small letters, is the very same object', () => {
  const message = { path: [ME, JPYC.toLowerCase()], pairs: [[ME, FRIEND]], order: { maker: FRIEND, note: 'x' }, beside: capitals(ME) };
  expect(withAddressForm(LISTS, 'Swap', message)).toBe(message);
});

it.each([
  ['a name', 'vitalik.eth'],
  ['one letter short', FRIEND.slice(0, -1)],
  ['a number', 5],
  ['nothing', undefined],
])('a value that is no address (%s) is left for the signer to refuse', (_name, spender) => {
  const message = { owner: ME, spender, value: '5' };
  expect(withAddressForm(PERMIT, 'Permit', message)).toBe(message);
});

it('a member declared twice is left as it came, and data that doubles at every level takes no time', () => {
  const twice = { T: [{ name: 'a', type: 'address' }, { name: 'a', type: 'string' }] };
  const one = { a: capitals(FRIEND) };
  expect(withAddressForm(twice, 'T', one)).toBe(one);
  // The shape that makes the signer's own walk double at every level (audit A2-M3): 40 levels here.
  const types: Record<string, unknown> = {};
  let message: unknown = { x: capitals(FRIEND) };
  for (let i = 0; i < 40; i++) types[`L${i}`] = [{ name: 'x', type: `L${i + 1}` }, { name: 'x', type: `L${i + 1}` }];
  types.L40 = [{ name: 'x', type: 'address' }];
  for (let i = 0; i < 40; i++) message = { x: message };
  const at = performance.now();
  expect(withAddressForm(types, 'L0', message)).toBe(message);
  expect(performance.now() - at).toBeLessThan(1000);
});

it("names the site makes up ('__proto__', 'constructor') stay plain names", () => {
  const types = { T: [{ name: '__proto__', type: 'address' }, { name: 'constructor', type: 'address' }] };
  const out = withAddressForm(types, 'T', JSON.parse(`{"__proto__":"${capitals(FRIEND)}","constructor":"${ME}"}`)) as object;
  expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  expect(Object.entries(out)).toEqual([['__proto__', FRIEND], ['constructor', ME]]);
  // A type nobody declared, though every object has something by its name.
  expect(withAddressForm({}, 'constructor', { a: 1 })).toEqual({ a: 1 });
});
