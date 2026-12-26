/**
 * A4-H1 (the security review of 2026-12-23): how the coin of a site's transaction (`value`) is read, and what the
 * decoder makes of an amount that is none. route() refuses such a request before anything reads it (core/provider/
 * __tests__/router.valueForms.test.ts); the decoder is the second guard: an amount below 0, or none that can be read,
 * makes the whole call red. Before, -1 was not 0, so a move of tokens or NFTs was not read as one, and not more than 0,
 * so it was not red as coin going out with a token call either: an ordinary call, yellow.
 * Last, the numbers of typed data: one that no uint256 holds is not read either.
 */
import { encodeFunctionData, getAddress, hashTypedData, maxUint256, parseAbi, type Hex } from 'viem';

import { allowanceWithCoin, decodeTransaction, decodeTypedData, PERMIT2, riskOf, txValue } from '../decode';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const BAYC = getAddress('0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D');
const ITEMS = getAddress('0x76BE3b62873462d2142405439777e971754E8E77');
const E18 = 10n ** 18n;

const abi = parseAbi([
  'function transfer(address to, uint256 amount)',
  'function transferFrom(address from, address to, uint256 amount)',
  'function move(address from, address to, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 id)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function approve(address spender, uint256 amount)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function increaseAllowance(address spender, uint256 amount)',
  'function setApprovalForAll(address operator, bool approved)',
  'function invalidateNonces(address token, address spender, uint48 newNonce)',
  'function multicall(bytes[] data)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;

const MOVES: [string, string, Hex][] = [
  ['WETH transferFrom', WETH, enc('transferFrom', [ME, ATTACKER, 5n * E18])],
  ['DAI move', DAI, enc('move', [ME, ATTACKER, 5n * E18])],
  ['ERC-721 safeTransferFrom', BAYC, enc('safeTransferFrom', [ME, ATTACKER, 1234n])],
  ['ERC-1155 safeTransferFrom', ITEMS, enc('safeTransferFrom', [ME, ATTACKER, 7n, 50n, '0x'])],
  ['ERC-1155 safeBatchTransferFrom', ITEMS, enc('safeBatchTransferFrom', [ME, ATTACKER, [7n, 8n], [50n, 1n], '0x'])],
];
const ALLOWANCES: [string, string, Hex][] = [
  ['approve, unlimited', JPYC, enc('approve', [ATTACKER, maxUint256])],
  ['approve, 1 WETH', WETH, enc('approve', [ATTACKER, E18])],
  ['increaseAllowance', WETH, enc('increaseAllowance', [ATTACKER, 1n])],
  ['setApprovalForAll', BAYC, enc('setApprovalForAll', [ATTACKER, true])],
  ['Permit2 approve', PERMIT2, enc('approve', [WETH, ATTACKER, 1n, 1])],
];
const OTHERS: [string, string, Hex | undefined][] = [
  ['a plain send', ATTACKER, undefined],
  ['a token send', WETH, enc('transfer', [ATTACKER, 5n * E18])],
  ['a call the app does not read', WETH, '0x12345678'],
  ['a take-back on Permit2', PERMIT2, enc('invalidateNonces', [WETH, ATTACKER, 5n])],
  ['a multicall with a move in it', BAYC, enc('multicall', [[enc('safeTransferFrom', [ME, ATTACKER, 1234n])]])],
];

/** The ways to write no coin. */
const NOTHING: unknown[] = [undefined, null, '', '0x', '0X', 0, -0, 0n, '0', '00', '0x0', '0x00', '0X0'];
/** Amounts of 0 or more, however they are written. */
const AMOUNTS: [unknown, bigint][] = [
  [1, 1n],
  [1n, 1n],
  ['1', 1n],
  ['0x1', 1n],
  ['0X1', 1n],
  ['007', 7n],
  ['1000000000000000000', E18],
  ['0xde0b6b3a7640000', E18],
  ['0XDE0B6B3A7640000', E18],
  [Number.MAX_SAFE_INTEGER, 9007199254740991n],
  [maxUint256, maxUint256],
  [maxUint256.toString(), maxUint256],
  [`0x${'f'.repeat(64)}`, maxUint256],
];
/** What is no amount: below 0, not whole, not exact, past a uint256, or no number. */
const NONE: unknown[] = [
  -1,
  -1n,
  '-1',
  '-0x1',
  -1_000_000,
  -E18,
  -1e18,
  -0.5,
  0.5,
  1.5,
  '1.5',
  Number.MAX_SAFE_INTEGER + 1,
  1e18,
  1e300,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  maxUint256 + 1n,
  (maxUint256 + 1n).toString(),
  `0x1${'0'.repeat(64)}`,
  '9'.repeat(78),
  '0'.repeat(79),
  true,
  false,
  {},
  { toString: () => '1' },
  [],
  [0],
  ['0x1'],
  '1e3',
  ' 1 ',
  '1 ',
  ' ',
  '\n',
  '1\n',
  '+1',
  '1_000',
  '1n',
  '0b1',
  '0o7',
  '0xzz',
  'zz',
  '\uFF11',
];
/** A name for a failing case that JSON would not tell. */
const say = (v: unknown) => `${typeof v}: ${String(v).slice(0, 24)}`;

describe('A4-H1: txValue, the one way an amount is read', () => {
  it('nothing, and 0 in any form, is 0', () => {
    for (const v of NOTHING) expect([say(v), txValue(v)]).toEqual([say(v), 0n]);
  });

  it('a whole number of 0 or more is read as it is, up to a uint256', () => {
    for (const [v, wei] of AMOUNTS) expect([say(v), txValue(v)]).toEqual([say(v), wei]);
  });

  it('anything else is null, never some number', () => {
    for (const v of NONE) expect([say(v), txValue(v)]).toEqual([say(v), null]);
  });

  it('a string a million characters long is not given to BigInt (audit A2-L18)', () => {
    const real = globalThis.BigInt;
    const long: unknown[] = [];
    globalThis.BigInt = new Proxy(real, {
      apply: (target, self, args: unknown[]) => {
        if (typeof args[0] === 'string' && args[0].length > 78) long.push(args[0].length);
        return Reflect.apply(target, self, args);
      },
    });
    try {
      for (const v of ['7'.repeat(1_000_000), `0x${'f'.repeat(1_000_000)}`, `-${'7'.repeat(1_000_000)}`]) expect(txValue(v)).toBeNull();
    } finally {
      globalThis.BigInt = real;
    }
    expect(long).toEqual([]);
  });
});

describe('A4-H1: decodeTransaction, the second guard', () => {
  it.each([...MOVES, ...ALLOWANCES, ...OTHERS])('%s with an amount that is none: red, not read', (_name, to, data) => {
    for (const value of NONE) {
      const d = decodeTransaction({ to, value: value as never, data });
      expect([say(value), riskOf(d), d]).toEqual([say(value), 'danger', { kind: 'contract-call', to, value: 0n, selector: data?.slice(0, 10) ?? '0x', redFlag: 'unreadable' }]);
    }
  });

  it.each([...MOVES, ...ALLOWANCES, ...OTHERS])('%s with no coin is read the same however the 0 is written', (_name, to, data) => {
    const plain = decodeTransaction({ to, data });
    expect(plain).not.toHaveProperty('redFlag');
    for (const value of NOTHING) expect([say(value), decodeTransaction({ to, value: value as never, data })]).toEqual([say(value), plain]);
  });

  it.each(MOVES)('%s is a move with no coin, and red with some', (_name, to, data) => {
    expect(decodeTransaction({ to, data })).toMatchObject({ kind: 'move', token: to, from: ME, to: ATTACKER });
    for (const [value, wei] of AMOUNTS) {
      const d = decodeTransaction({ to, value: value as never, data });
      expect([say(value), riskOf(d)]).toEqual([say(value), 'danger']);
      expect(d).toMatchObject({ kind: 'contract-call', value: wei, tokenShaped: true });
    }
  });
});

describe('A4-H1: an allowance with an amount that is none counts as one with coin (D42)', () => {
  it('true for every allowance, false for any other call; with no coin, false however the 0 is written', () => {
    for (const [name, to, data] of ALLOWANCES) {
      for (const v of NONE) expect([name, say(v), allowanceWithCoin({ to, value: v as never, data })]).toEqual([name, say(v), true]);
      for (const [v] of AMOUNTS) expect([name, say(v), allowanceWithCoin({ to, value: v as never, data })]).toEqual([name, say(v), true]);
      for (const v of NOTHING) expect([name, say(v), allowanceWithCoin({ to, value: v as never, data })]).toEqual([name, say(v), false]);
    }
    for (const [name, to, data] of [...MOVES, ...OTHERS]) {
      for (const v of [...NONE, ...NOTHING]) expect([name, say(v), allowanceWithCoin({ to, value: v as never, data })]).toEqual([name, say(v), false]);
    }
  });
});

describe('A4-H1: a number in typed data that no uint256 holds', () => {
  const field = (list: string) => list.split(', ').map((f) => ({ name: f.split(' ')[1], type: f.split(' ')[0] }));
  const domain = { name: 'X', version: '1', chainId: 1, verifyingContract: WETH };
  const permit2 = { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 };
  const FORMS: [string, (amount: string) => { domain: object; types: Record<string, object[]>; primaryType: string; message: object }][] = [
    ['a Permit', (value) => ({ domain, primaryType: 'Permit', types: { Permit: field('address owner, address spender, uint256 value, uint256 nonce, uint256 deadline') }, message: { owner: ME, spender: ATTACKER, value, nonce: '0', deadline: '1' } })],
    ['a send by signature', (value) => ({ domain, primaryType: 'TransferWithAuthorization', types: { TransferWithAuthorization: field('address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce') }, message: { from: ME, to: ATTACKER, value, validAfter: '0', validBefore: '1', nonce: `0x${'11'.repeat(32)}` } })],
    ['a Permit2 transfer', (amount) => ({ domain: permit2, primaryType: 'PermitTransferFrom', types: { TokenPermissions: field('address token, uint256 amount'), PermitTransferFrom: field('TokenPermissions permitted, address spender, uint256 nonce, uint256 deadline') }, message: { permitted: { token: WETH, amount }, spender: ATTACKER, nonce: '0', deadline: '1' } })],
    ["a forwarder's request", (value) => ({ domain, primaryType: 'ForwardRequest', types: { ForwardRequest: field('address from, address to, uint256 value, uint256 gas, uint256 nonce, bytes data') }, message: { from: ME, to: ATTACKER, value, gas: '1', nonce: '0', data: '0x' } })],
  ];
  const told = (d: unknown) => JSON.stringify(d, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

  it.each(FORMS)('%s: not read as an amount, red (it cannot be signed); a uint256 is read as before', (_name, build) => {
    for (const wide of ['9'.repeat(78), (maxUint256 + 1n).toString()]) {
      const td = build(wide);
      expect(() => hashTypedData(td as never)).toThrow();
      const d = decodeTypedData(td, { self: ME });
      expect(riskOf(d)).toBe('danger');
      expect(told(d)).not.toContain(wide);
    }
    const most = build(maxUint256.toString());
    expect(hashTypedData(most as never)).toMatch(/^0x/);
    expect(told(decodeTypedData(most, { self: ME }))).toContain(maxUint256.toString());
  });
});
