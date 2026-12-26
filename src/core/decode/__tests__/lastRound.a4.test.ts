/**
 * Four that the last round of the security review of 2026-12-23 found in how a request is read: A4-L137, another
 * Permit2 than Uniswap's (PancakeSwap has one); A4-L138, Compound III's Bulker; A4-I193, a text that registers a key;
 * A4-I194, a Permit2 signature handed in with a Uniswap V4 position, which was red for its owner. And the handing over of a
 * contract by the older function of three arguments.
 */
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, stringToHex, type Hex } from 'viem';

import { allowanceWithCoin, decodeMessage, decodeTransaction, PERMIT2, payoutsOf, riskOf } from '../decode';
import { positionsToCheck, withPayee } from '../payee';

import REAL from './v4Permit.a4i194.json';

// Public development addresses (Hardhat/Foundry), public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const E18 = 10n ** 18n;
const enc = (f: string, args: unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${f} payable`] as never), args } as never) as Hex;
const read = (to: Hex, data: Hex, value = 0n, self: string = ME) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, self);

describe("A4-L137: PancakeSwap's Permit2, and any other", () => {
  const PANCAKE = getAddress('0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768');
  const approve = (amount: bigint) => enc('approve(address token, address spender, uint160 amount, uint48 expiration)', [USDC, THIEF, amount, 2 ** 40]);

  it('an allowance through it is one, red, with the contract it is at', () => {
    const d = read(PANCAKE, approve(5n));
    expect(d).toEqual({ kind: 'approve', via: 'permit2', contract: PANCAKE, token: USDC, spender: THIEF, amount: 5n, unlimited: false, expiration: 2n ** 40n });
    expect(riskOf(d)).toBe('danger');
    // Uniswap's as before, without a word of the contract.
    expect(read(PERMIT2, approve(5n))).toEqual({ kind: 'approve', via: 'permit2', token: USDC, spender: THIEF, amount: 5n, unlimited: false, expiration: 2n ** 40n });
    // It takes no coin: refused with some, as at Uniswap's.
    for (const to of [PANCAKE, PERMIT2]) {
      expect(allowanceWithCoin({ to, data: approve(5n), value: 1n })).toBe(true);
      expect(allowanceWithCoin({ to, data: approve(5n), value: 0n })).toBe(false);
    }
  });

  // It was red, 「0 USDC まで使う許可」, in the place of what else the request gives.
  it('of an amount of 0 nobody gets anything: a call that is not read, but at Uniswap’s, where it takes an allowance back', () => {
    expect(read(PANCAKE, approve(0n))).toMatchObject({ kind: 'contract-call' });
    expect(riskOf(read(PANCAKE, approve(0n)))).toBe('caution');
    expect(read(PERMIT2, approve(0n))).toMatchObject({ kind: 'approve', via: 'permit2', amount: 0n });
    expect(riskOf(read(PERMIT2, approve(0n)))).not.toBe('danger');
  });

  it('another call to it stays as any call not read; one to Uniswap’s is red', () => {
    const other = enc('invalidateNonces(address token, address spender, uint48 newNonce)', [USDC, THIEF, 1]);
    const move = enc('transferFrom(address from, address to, uint160 amount, address token)', [ME, THIEF, 5n, USDC]);
    for (const data of [other, move]) expect(riskOf(read(PANCAKE, data))).toBe('caution');
    expect(read(PERMIT2, move)).toMatchObject({ redFlag: 'permit2' });
  });
});

describe("A4-L138: Compound III's Bulker", () => {
  const BULKER = getAddress('0xa397a8C2086C554B531c02E29f3291c9704B00c7');
  const COMET = getAddress('0xc3d688B66703497DAA19211EEdff47f25384cdc3');
  const asset = (to: Hex, amount = 5n) => encodeAbiParameters(parseAbiParameters('address, address, address, uint256'), [COMET, to, USDC, amount]);
  const coin = (to: Hex) => encodeAbiParameters(parseAbiParameters('address, address, uint256'), [COMET, to, 5n]);
  const reward = (src: Hex) => encodeAbiParameters(parseAbiParameters('address, address, address, bool'), [COMET, THIEF, src, true]);
  const invoke = (list: [string, Hex][]) => enc('invoke(bytes32[] actions, bytes[] data)', [list.map(([a]) => stringToHex(a, { size: 32 })), list.map(([, d]) => d)]);
  const byNumber = (list: [bigint, Hex][]) => enc('invoke(uint256[] actions, bytes[] data)', [list.map(([a]) => a), list.map(([, d]) => d)]);

  it.each<[string, (to: Hex) => Hex, bigint, (Hex | 'coin' | null)]>([
    ['WITHDRAW_ASSET', (to) => invoke([['ACTION_WITHDRAW_ASSET', asset(to)]]), 0n, USDC],
    ['TRANSFER_ASSET', (to) => invoke([['ACTION_TRANSFER_ASSET', asset(to)]]), 0n, USDC],
    ['SUPPLY_ASSET', (to) => invoke([['ACTION_SUPPLY_ASSET', asset(to)]]), 0n, USDC],
    ['WITHDRAW_NATIVE_TOKEN', (to) => invoke([['ACTION_WITHDRAW_NATIVE_TOKEN', coin(to)]]), 0n, null],
    ['WITHDRAW_STETH', (to) => invoke([['ACTION_WITHDRAW_STETH', coin(to)]]), 0n, null],
    ['SUPPLY_STETH', (to) => invoke([['ACTION_SUPPLY_STETH', coin(to)]]), 0n, null],
    ['SUPPLY_NATIVE_TOKEN', (to) => invoke([['ACTION_SUPPLY_NATIVE_TOKEN', coin(to)]]), E18, 'coin'],
    ['4 in the first one', (to) => byNumber([[4n, asset(to)]]), 0n, USDC],
    ['5 in the first one', (to) => byNumber([[5n, coin(to)]]), 0n, null],
    ['2 in the first one', (to) => byNumber([[2n, coin(to)]]), E18, 'coin'],
  ])('%s: red when it is for someone else, the ordinary sheet for the owner', (_name, data, value, takes) => {
    const d = read(BULKER, data(THIEF), value);
    expect(payoutsOf(d)).toEqual([{ payee: THIEF, ...(takes === null ? null : { takes: takes === 'coin' ? [] : [{ token: takes, amount: 5n }] }) }]);
    expect(riskOf(d)).toBe('danger');
    expect(d).not.toHaveProperty('noCoin');
    expect(riskOf(read(BULKER, data(ME), value))).toBe('caution');
  });

  it('one among others; coin that goes to nobody named is said; rewards and actions not known stay as they were', () => {
    const mixed = invoke([['ACTION_SUPPLY_ASSET', asset(ME)], ['ACTION_CLAIM_REWARD', reward(ME)], ['ACTION_WITHDRAW_ASSET', asset(THIEF, 9n)]]);
    expect(read(BULKER, mixed)).toMatchObject({ redFlag: 'payee', payee: THIEF, takes: [{ token: USDC, amount: 9n }] });
    expect(read(BULKER, mixed, E18)).toMatchObject({ noCoin: true });
    for (const data of [invoke([['ACTION_CLAIM_REWARD', reward(ME)]]), invoke([['ACTION_SOMETHING_NEW', asset(THIEF)]]), byNumber([[6n, reward(ME)]])]) expect(riskOf(read(BULKER, data))).toBe('caution');
  });

  it('cut short, so that the app reads another call than the contract: red', () => {
    const data = invoke([['ACTION_WITHDRAW_ASSET', asset(THIEF)]]);
    expect(read(BULKER, data.slice(0, 200) as Hex)).toMatchObject({ redFlag: 'unreadable' });
    // Fewer data than actions: the contract stops there.
    expect(payoutsOf(read(BULKER, enc('invoke(bytes32[] actions, bytes[] data)', [[stringToHex('ACTION_WITHDRAW_ASSET', { size: 32 })], []])))).toHaveLength(1);
  });
});

describe('A4-I193: a text that registers a key', () => {
  const SITE = 'https://app.example';
  const LIGHTER = 'Register Lighter Account\n\npubkey: 0x5a3cf0b1\nnonce: 0x01\naccount index: 0x02\napi key index: 0x03\nOnly sign this message for a trusted client!';

  it('has the notice of a key', () => {
    for (const text of [LIGHTER, 'Your new API-key: 1', 'api_key = 0x1', 'Pubkeys: 2']) expect(decodeMessage(text, SITE, ME)).toEqual({ kind: 'message', text, keyLike: true });
  });

  it('the words of an ordinary sign-in do not take its place', () => {
    const words = ['Register your account with us.', 'Your public key is your user name.', 'Therapy for monkeys', 'Publish the keynote'];
    for (const text of words) expect(decodeMessage(text, SITE, ME)).toEqual({ kind: 'message', text });
    const siwe = `app.example wants you to sign in with your Ethereum account:\n${ME}\n\n${words[0]}\n\nURI: https://app.example\nVersion: 1\nChain ID: 1\nNonce: 12345678\nIssued At: 2026-12-23T00:00:00Z`;
    expect(decodeMessage(siwe, SITE, ME)).toMatchObject({ kind: 'message', signIn: { domain: 'app.example', matches: true } });
  });
});

describe('A4-I194: a Permit2 signature handed in with a V4 position', () => {
  // Two real transactions of Ethereum (public): a permitBatch and a permit, then the position.
  it.each(REAL.map((x, i) => [i, x.to as Hex, x.data as Hex, getAddress(x.from)] as const))('real call %i: the sheet of a bundle, as without the signature', (_i, to, data, from) => {
    const d = read(to, data, 0n, from);
    expect(d).toMatchObject({ kind: 'batch' });
    expect(d).not.toHaveProperty('redFlag');
    expect(riskOf(d)).toBe('caution');
    // Read for someone else, the position is not theirs: still seen.
    expect(read(to, data)).toMatchObject({ redFlag: 'payee', payee: from });
  });

  it('all it holds and a standing order are not among these', () => {
    const [{ to }] = REAL;
    const PERMIT_ALL = enc('permitForAll(address owner, address operator, bool approved, uint256 deadline, uint256 nonce, bytes signature)', [ME, THIEF, true, 1n, 1n, '0x']);
    expect(riskOf(read(to as Hex, enc('multicall(bytes[] data)', [[PERMIT_ALL]])))).toBe('danger');
    expect(positionsToCheck(read(to as Hex, PERMIT_ALL), { to, data: PERMIT_ALL }, ME)).toBeNull();
  });
});

describe('the handing over of a contract', () => {
  it('by the function of three arguments too', () => {
    const data = enc('transferOwnership(address newOwner, bool direct, bool renounce)', [THIEF, true, false]);
    expect(data.slice(0, 10)).toBe('0x078dfbe7');
    expect(decodeTransaction({ to: USDC, data })).toMatchObject({ kind: 'contract-call', redFlag: 'owner', handedTo: THIEF });
  });
});
