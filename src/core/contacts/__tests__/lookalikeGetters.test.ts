/**
 * Who gets something by a request that is no send to them, and only looks like an address the owner knows (alikeGetters):
 * found 2026-12-25, when the question after the swipe began to name more people by the ends of their address.
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, zeroAddress, type Address, type Hex } from 'viem';

import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';

import { alikeEnds, alikeGetters, alikeOf, everyGetter, knownAddresses, strangenessOf, unknownFirst, unknownRecipients, type KnownAddress } from '../lookalike';

// Public development addresses (Hardhat/Foundry), no real funds; the TWINs are made up: the same first 4 and last 4.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const TWIN = getAddress('0xf39f000000000000000000000000000000002266');
const FRIEND = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const FRIEND_TWIN = getAddress('0x3C44000000000000000000000000000000c093BC');
const OTHER = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
const TOKEN = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const PERMIT2 = getAddress('0x000000000022d473030f116ddee9f6b43ac78ba3');
const known: KnownAddress[] = [
  { address: FRIEND, kind: 'contact', name: 'お店' },
  { address: ME, kind: 'own', name: 'メイン' },
];
const ABI = parseAbi([
  'function approve(address to, uint256 amount)',
  'function transfer(address to, uint256 amount)',
  'function setApprovalForAll(address to, bool yes)',
  'function setAuthorization(address to, bool yes)',
  'function transferOwnership(address to)',
  'function withdraw(address asset, uint256 amount, address to)',
  'function multicall(bytes[] calls)',
]);
const call = (functionName: string, ...args: unknown[]) => encodeFunctionData({ abi: ABI, functionName, args } as never);
const read = (data: Hex) => withPayee(decodeTransaction({ to: TOKEN, data }), { to: TOKEN, data }, ME);
const alike = (d: Decoded, list = known) => alikeGetters(d, list).map((x) => [x.address, x.like.address]);

it.each([
  ['an allowance', (to: Address) => read(call('approve', to, 5n))],
  ['a collection', (to: Address) => read(call('setApprovalForAll', to, true))],
  ['a lasting right', (to: Address) => read(call('setAuthorization', to, true))],
  ['a contract', (to: Address) => read(call('transferOwnership', to))],
  ['what a call pays out', (to: Address) => read(call('withdraw', TOKEN, 5n, to))],
  ['one in a multicall', (to: Address) => read(call('multicall', [call('approve', OTHER, 5n), call('approve', to, 5n)]))],
  ['a signed allowance', (to: Address): Decoded => ({ kind: 'permit', token: TOKEN, spender: to, amount: maxUint256, unlimited: true, permit2: false })],
  ['what is left over of the coin there', (to: Address): Decoded => ({ kind: 'contract-call', to: OTHER, value: 5n, selector: '0x12345678', redFlag: 'elsewhere', there: { network: 'base', call: null, coin: 5n, refund: to } })],
  ['on another network', (to: Address): Decoded => ({ kind: 'contract-call', to: OTHER, value: 0n, selector: '0x12345678', redFlag: 'elsewhere', there: { network: 'base', call: read(call('transfer', to, 5n)), coin: 0n } })],
])('%s', (_name, of) => {
  expect(alike(of(TWIN))).toEqual([[TWIN, ME]]);
  expect(alike(of(FRIEND_TWIN))).toEqual([[FRIEND_TWIN, FRIEND]]);
  // Somebody new, and the very ones the owner knows.
  for (const to of [OTHER, FRIEND]) expect(alike(of(to))).toEqual([]);
});

it('not who is sent something, who is weighed as a recipient; nor who has something taken back', () => {
  expect(alike(read(call('transfer', TWIN, 5n)))).toEqual([]);
  expect(alike(read(call('multicall', [call('transfer', TWIN, 5n), call('approve', TWIN, 5n)])))).toEqual([]);
  expect(alike(read(call('approve', TWIN, 0n)))).toEqual([]);
  expect(alike(read(call('setApprovalForAll', TWIN, false)))).toEqual([]);
});

/** What the owner knows, once a sheet has warned about these pairs. */
const after = (...warned: [Address, Address][]) => knownAddresses({ contacts: [{ address: FRIEND, name: 'お店' }], own: [{ address: ME, name: 'メイン' }], history: [], warned });

it("an account of the owner's own is theirs, and a friend is the friend, also once something that looks like them was warned about", () => {
  const paired = after([TWIN, ME], [FRIEND_TWIN, FRIEND]);
  const there = (to: Address): Decoded => ({ kind: 'contract-call', to: OTHER, value: 0n, selector: '0x12345678', redFlag: 'elsewhere', there: { network: 'base', call: { kind: 'send-native', to, value: 5n }, coin: 5n } });
  expect(alike(there(ME), paired)).toEqual([]);
  expect(alike(read(call('approve', ME, 5n)), paired)).toEqual([]);
  expect(alike(there(FRIEND), paired)).toEqual([]);
  expect(alike(there(FRIEND_TWIN), paired)).toEqual([[FRIEND_TWIN, FRIEND]]);
  // Nor is either of them stranger than before, so that the question after the swipe would name them and not the other.
  const strange = strangenessOf(paired, ME);
  expect([FRIEND, FRIEND_TWIN, OTHER, ME].map(strange)).toEqual([0, 2, 1, -1]);
  // Where both are in the address book, the app cannot tell which is real (audit A2-M5).
  const both = knownAddresses({ contacts: [{ address: FRIEND, name: 'お店' }, { address: FRIEND_TWIN, name: '別の店' }], own: [], history: [] });
  expect(alike(there(FRIEND), both)).toEqual([[FRIEND, FRIEND_TWIN]]);
  expect([FRIEND, FRIEND_TWIN].map(strangenessOf(both, ME))).toEqual([2, 2]);
});

it('an account of the owner that is in the address book too, or was sent to, is still their own', () => {
  const twice = knownAddresses({ contacts: [{ address: TWIN, name: 'サブ' }], own: [{ address: ME, name: 'メイン' }, { address: TWIN, name: 'サブ' }], history: [] });
  expect(twice).toEqual([
    { address: TWIN, kind: 'contact', name: 'サブ', own: true },
    { address: ME, kind: 'own', name: 'メイン' },
  ]);
  expect(alike(read(call('approve', TWIN, 5n)), twice)).toEqual([]);
});

it('the account that signs is known while the vault has not given its address yet, only to compare with', () => {
  const locked = knownAddresses({ contacts: [], own: [], history: [], self: ME });
  expect(locked).toEqual([{ address: ME, kind: 'own', unsure: true }]);
  expect(alike(read(call('approve', TWIN, 5n)), locked)).toEqual([[TWIN, ME]]);
  // Once the vault gave it, it is there once.
  expect(knownAddresses({ contacts: [], own: [{ address: ME, name: 'メイン' }], history: [], self: ME })).toEqual([{ address: ME, kind: 'own', name: 'メイン' }]);
});

describe('one that a site had warned about, with the ends of two others', () => {
  // The head of the friend, and the tail of a contract that everybody uses.
  const ROUTER = getAddress('0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af');
  const BRIDGE = getAddress(`0x3C44Cd${'0'.repeat(28)}dBA8Af`);
  const list = after([BRIDGE, FRIEND]);
  it('makes no look-alike of that contract', () => {
    expect(alikeOf(BRIDGE, list)?.address).toBe(FRIEND);
    expect(alike(read(call('approve', ROUTER, 5n)), list)).toEqual([]);
    expect(unknownRecipients(read(call('transfer', ROUTER, 5n)), list)).toEqual([{ address: ROUTER, kind: 'first' }]);
    expect(strangenessOf(list, ME)(ROUTER)).toBe(1);
  });
  it('and is still warned about, as the friend is when something is sent to them (D126)', () => {
    expect(unknownRecipients(read(call('transfer', BRIDGE, 5n)), list)).toMatchObject([{ address: BRIDGE, like: { address: FRIEND, kind: 'contact' } }]);
    expect(unknownRecipients(read(call('transfer', FRIEND, 5n)), list)).toMatchObject([{ address: FRIEND, kind: 'lookalike', like: { address: BRIDGE, kind: 'warned' } }]);
  });
  it('of the two in one request only the one that looks like the friend', () => {
    const send = (to: Address) => call('transfer', to, 5n);
    const at = (d: Decoded) => unknownRecipients(d, list).map((x) => x.address);
    expect(at(read(call('multicall', [send(FRIEND), send(BRIDGE)])))).toEqual([BRIDGE]);
    // Also where that one gets something else than a send, and is not among these.
    expect(at(read(call('multicall', [send(FRIEND), call('approve', BRIDGE, 5n)])))).toEqual([]);
    // One paid once before, who is not known for that, is somebody new to send to all the same.
    const paid: KnownAddress[] = [{ address: OTHER, kind: 'paid' }];
    const TWIN_OF = getAddress('0x90F7000000000000000000000000000000c0b906');
    const again = [...paid, { address: TWIN_OF, kind: 'warned' as const, of: [OTHER] }, { address: OTHER, kind: 'warned' as const, of: [TWIN_OF] }];
    expect(unknownRecipients(read(call('multicall', [send(OTHER), send(TWIN_OF)])), again).map((x) => [x.address, x.kind])).toEqual([
      [TWIN_OF, 'lookalike'],
      [OTHER, 'first'],
    ]);
  });
});

describe('Permit2, which stands on the sheets of every service that uses it', () => {
  const FAKE = getAddress('0x0000000000220000000000000000000000008BA3');
  it('one made to look like it is no Permit2, whomever the owner knows', () => {
    for (const list of [[], known]) expect(alikeGetters(read(call('approve', FAKE, 5n)), list)).toEqual([{ address: FAKE, like: { address: PERMIT2, kind: 'permit2' } }]);
    expect(strangenessOf([], ME)(FAKE)).toBe(2);
  });
  it('itself it looks like nobody, and is as somebody the owner knows', () => {
    expect(alike(read(call('approve', PERMIT2, 5n)), [])).toEqual([]);
    expect(strangenessOf([], ME)(PERMIT2)).toBe(0);
  });
});

describe('a run of one character', () => {
  const DEAD = getAddress('0x000000000000000000000000000000000000dead');
  const SEAPORT = getAddress('0x0000000000000068f116a894984e2db1123eb395');
  it('of zeros that a contract shares with an address is no likeness, wherever it is asked', () => {
    const burnt: KnownAddress[] = [{ address: DEAD, kind: 'contact', name: '捨てる' }];
    for (const to of [PERMIT2, SEAPORT]) expect(alike(read(call('approve', to, 5n)), burnt)).toEqual([]);
    expect([SEAPORT, OTHER].map(strangenessOf(burnt, ME))).toEqual([1, 1]);
  });
  it('counts where the other end is the same too: who copies an address that ends in 8888 copies its 8888', () => {
    const LUCKY = getAddress('0x5A52c1e94d6B7F2380Ab19cd45EF6702B3918888');
    const COPY = getAddress('0x5A52000000000000000000000000000000008888');
    const list: KnownAddress[] = [{ address: LUCKY, kind: 'contact', name: '店' }];
    expect(alike(read(call('approve', COPY, 5n)), list)).toEqual([[COPY, LUCKY]]);
    expect(strangenessOf(list, ME)(COPY)).toBe(2);
    // Six at one end alone, that are no run.
    expect(alikeOf(getAddress(`0x${'0'.repeat(34)}918888`), list)?.address).toBe(LUCKY);
  });
});

it('which ends make two look alike: for the words that say so', () => {
  const V5 = getAddress('0x1111111254EEB25477B68fb85Ed929f73A960582');
  const V6 = getAddress('0x111111125421cA6dc452d289314280a0f8842A65');
  expect(alikeEnds(V6, V5)).toBe('head');
  expect(alikeEnds(FRIEND_TWIN, FRIEND)).toBe('both');
  expect(alikeEnds(getAddress(`0x${'1'.repeat(34)}4293BC`), FRIEND)).toBe('tail');
});

it('everyone who gets something by a request, each once', () => {
  expect(everyGetter(read(call('multicall', [call('transfer', FRIEND, 5n), call('approve', OTHER, 5n), call('approve', FRIEND, 5n), call('approve', TWIN, 0n)])))).toEqual([FRIEND, OTHER]);
  expect(everyGetter({ kind: 'signed-transfer', token: TOKEN, from: ME, to: OTHER, amount: 5n, validAfter: 0n, validBefore: 1n, receive: false } as Decoded)).toEqual([OTHER]);
  expect(everyGetter({ kind: 'permit', token: TOKEN, spender: OTHER, amount: 0n, unlimited: false, permit2: false, revoke: true })).toEqual([]);
});

describe('whom a call that pays several is spoken of by', () => {
  const pays = (...to: Address[]): Decoded => ({ kind: 'contract-call', to: TOKEN, value: 0n, selector: '0x12345678', redFlag: 'payee', payee: to[0], payees: to.map((payee) => ({ payee })) });
  const first = (d: Decoded) => (unknownFirst(d, known, ME) as Extract<Decoded, { kind: 'contract-call' }>).payees!.map((x) => x.payee);
  it('the strangest first: one who only looks like a friend, then anybody new, then the friend, and nobody last', () => {
    expect(first(pays(zeroAddress, PERMIT2, FRIEND, OTHER, FRIEND_TWIN))).toEqual([FRIEND_TWIN, OTHER, PERMIT2, FRIEND, zeroAddress]);
    expect(unknownFirst(pays(FRIEND, OTHER), known, ME)).toMatchObject({ payee: OTHER });
  });
  it('any other request as it is', () => {
    const one = pays(FRIEND);
    expect(unknownFirst(one, known, ME)).toBe(one);
  });
});
