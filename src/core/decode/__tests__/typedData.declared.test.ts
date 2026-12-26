/**
 * A2-M3 (docs/security/AUDIT_2026-12-11.md): the reader reads only what is signed. viem hashes the fields
 * types[primaryType] declares (nested structs and lists too); a key a site puts beside them must not change what the
 * sheet says. From the PoC docs/security/poc/2026-12-11/tests/G00-01-code/undeclaredKeys.poc.test.tsx (part 1).
 */
import { encodeFunctionData, erc20Abi, getAddress, hashTypedData, maxUint256 } from 'viem';

import { allowanceExcess, alwaysAsked } from '@/core/provider/authPolicy';

import { declaredMessage, decodeTypedData, riskOf } from '../decode';

// Public development addresses (Hardhat/Foundry), well-known contracts and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const FRIEND = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
const FORWARDER = getAddress('0x1111111111111111111111111111111111111111');
const NOW = { wall: 0, boot: 'x', ms: 0 };
const CTX = { tokens: [{ id: 'ethereum:JPYC', address: JPYC }], limits: {}, history: [], contacts: [], now: NOW };

const EIP2612 = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];
const DAI_PERMIT = [
  { name: 'holder', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'nonce', type: 'uint256' },
  { name: 'expiry', type: 'uint256' },
  { name: 'allowed', type: 'bool' },
];
const FORWARD = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'gas', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'data', type: 'bytes' },
];
const DETAILS = [
  { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint160' },
  { name: 'expiration', type: 'uint48' },
  { name: 'nonce', type: 'uint48' },
];
const TOKEN_PERMISSIONS = [
  { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint256' },
];
const ITEM = [
  { name: 'itemType', type: 'uint8' },
  { name: 'token', type: 'address' },
  { name: 'identifierOrCriteria', type: 'uint256' },
  { name: 'startAmount', type: 'uint256' },
  { name: 'endAmount', type: 'uint256' },
];
const domain = { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC };
const fwdDomain = { name: 'MinimalForwarder', version: '0.0.1', chainId: 1, verifyingContract: FORWARDER };
const p2Domain = { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 };
const approveMax = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [ATTACKER, maxUint256] });
const sendOne = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [FRIEND, 1n] });

const permit = { owner: ME, spender: ATTACKER, value: maxUint256.toString(), nonce: '0', deadline: '99999999999' };
const tricks = [
  { types: { Permit: EIP2612 }, domain, primaryType: 'Permit', message: { ...permit, allowed: false } },
  { types: { ForwardRequest: FORWARD }, domain: fwdDomain, primaryType: 'ForwardRequest', message: { from: ME, to: JPYC, value: '0', gas: '100000', nonce: '0', data: approveMax, functionSignature: sendOne } },
  {
    types: { PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }], PermitDetails: DETAILS },
    domain: p2Domain,
    primaryType: 'PermitBatch',
    message: { details: [{ token: JPYC, amount: (2n ** 160n - 1n).toString(), expiration: '1900000000', nonce: '0', extra: 'x' }], spender: ATTACKER, sigDeadline: '1900000000', note: 'free' },
  },
];

/** Requests as sites really send them: every key declared. Taken from typedData.security.test.ts and decode.test.ts. */
const honest = [
  { types: { Permit: EIP2612 }, domain, primaryType: 'Permit', message: permit },
  { types: { Permit: EIP2612 }, domain, primaryType: 'Permit', message: { ...permit, value: '0' } },
  { types: { Permit: DAI_PERMIT }, domain: { name: 'Dai Stablecoin', version: '1', chainId: 1, verifyingContract: DAI }, primaryType: 'Permit', message: { holder: ME, spender: ATTACKER, nonce: '0', expiry: '1900000000', allowed: true } },
  {
    types: { PermitSingle: [{ name: 'details', type: 'PermitDetails' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }], PermitDetails: DETAILS },
    domain: p2Domain,
    primaryType: 'PermitSingle',
    message: { details: { token: JPYC, amount: (2n ** 160n - 1n).toString(), expiration: '1900000000', nonce: '0' }, spender: ATTACKER, sigDeadline: '1' },
  },
  {
    types: { PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }], PermitDetails: DETAILS },
    domain: p2Domain,
    primaryType: 'PermitBatch',
    message: {
      details: [
        { token: JPYC, amount: '1', expiration: '1800000000', nonce: '0' },
        { token: DAI, amount: (2n ** 160n - 1n).toString(), expiration: '1900000000', nonce: '0' },
      ],
      spender: ATTACKER,
      sigDeadline: '1',
    },
  },
  {
    types: {
      PermitBatchWitnessTransferFrom: [
        { name: 'permitted', type: 'TokenPermissions[]' },
        { name: 'spender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
        { name: 'witness', type: 'Witness' },
      ],
      TokenPermissions: TOKEN_PERMISSIONS,
      Witness: [{ name: 'user', type: 'address' }],
    },
    domain: p2Domain,
    primaryType: 'PermitBatchWitnessTransferFrom',
    message: { permitted: [{ token: JPYC, amount: '9' }], spender: ATTACKER, nonce: '0', deadline: '1', witness: { user: ME } },
  },
  {
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    domain,
    primaryType: 'TransferWithAuthorization',
    message: { from: ME, to: FRIEND, value: '1000', validAfter: '0', validBefore: '1900000000', nonce: `0x${'11'.repeat(32)}` },
  },
  {
    types: { MetaTransaction: [{ name: 'nonce', type: 'uint256' }, { name: 'from', type: 'address' }, { name: 'functionSignature', type: 'bytes' }] },
    domain: { name: 'JPY Coin', version: '1', verifyingContract: JPYC, salt: `0x${'00'.repeat(31)}89` },
    primaryType: 'MetaTransaction',
    message: { nonce: '0', from: ME, functionSignature: approveMax },
  },
  { types: { ForwardRequest: FORWARD }, domain: fwdDomain, primaryType: 'ForwardRequest', message: { from: ME, to: JPYC, value: '0', gas: '100000', nonce: '0', data: approveMax } },
  {
    types: { ForwardRequest: [...FORWARD.slice(0, 5), { name: 'deadline', type: 'uint48' }, FORWARD[5]] },
    domain: fwdDomain,
    primaryType: 'ForwardRequest',
    message: { from: ME, to: ATTACKER, value: '1000', gas: '100000', nonce: '0', deadline: '9999999999', data: '0x' },
  },
  // An order whose items are lists of structs, and a bulk order: a tree of them in lists of lists.
  {
    types: {
      BulkOrder: [{ name: 'tree', type: 'OrderComponents[2][2]' }],
      OrderComponents: [
        { name: 'offerer', type: 'address' },
        { name: 'offer', type: 'OfferItem[]' },
        { name: 'consideration', type: 'ConsiderationItem[]' },
        { name: 'salt', type: 'uint256' },
      ],
      OfferItem: ITEM,
      ConsiderationItem: [...ITEM, { name: 'recipient', type: 'address' }],
    },
    domain: { name: 'Seaport', version: '1.6', chainId: 1, verifyingContract: FORWARDER },
    primaryType: 'BulkOrder',
    message: {
      tree: [0, 1].map((i) =>
        [0, 1].map((j) => ({
          offerer: ME,
          offer: [{ itemType: '2', token: JPYC, identifierOrCriteria: String(i * 2 + j), startAmount: '1', endAmount: '1' }],
          consideration: [{ itemType: '0', token: getAddress('0x0000000000000000000000000000000000000000'), identifierOrCriteria: '0', startAmount: '5', endAmount: '5', recipient: ME }],
          salt: '7',
        })),
      ),
    },
  },
  {
    types: {
      Mail: [
        { name: 'from', type: 'Person' },
        { name: 'to', type: 'Person' },
        { name: 'contents', type: 'string' },
      ],
      Person: [
        { name: 'name', type: 'string' },
        { name: 'wallet', type: 'address' },
      ],
    },
    domain: { name: 'Mail', version: '1', chainId: 1, verifyingContract: FORWARDER },
    primaryType: 'Mail',
    message: { from: { name: 'Cow', wallet: ME }, to: { name: 'Bob', wallet: FRIEND }, contents: 'Hello, Bob!' },
  },
];

describe('A2-M3: only the declared fields are read', () => {
  it('an EIP-2612 Permit with an undeclared allowed:false is read as what is signed: unlimited, and M8 calls it so', () => {
    const d = decodeTypedData(JSON.stringify(tricks[0]), { self: ME });
    expect(d).toMatchObject({ kind: 'permit', amount: maxUint256, unlimited: true, permit2: false });
    expect(d).not.toHaveProperty('revoke');
    expect(riskOf(d)).toBe('danger');
    expect(allowanceExcess(d, CTX)).toBe('unlimited');
    // Any amount, not only the max: it is read as it is signed, never as 0.
    const some = decodeTypedData(JSON.stringify({ ...tricks[0], message: { ...permit, value: (10n ** 24n).toString(), allowed: false } }), { self: ME });
    expect(some).toMatchObject({ kind: 'permit', amount: 10n ** 24n, unlimited: false });
  });

  it('a ForwardRequest with an undeclared functionSignature is read by its declared data', () => {
    const d = decodeTypedData(JSON.stringify(tricks[1]), { self: ME });
    expect(d).toMatchObject({ kind: 'meta-tx', target: JPYC, inner: { kind: 'approve', spender: ATTACKER, unlimited: true } });
    expect(allowanceExcess(d, CTX)).toBe('unlimited');
  });

  it('what is read hashes the same as what the site sent, nested structs and lists too', () => {
    for (const td of tricks) {
      const declared = declaredMessage(td.types, td.primaryType, td.message);
      expect(hashTypedData({ ...td, message: declared } as never)).toBe(hashTypedData(td as never));
      expect(JSON.stringify(declared)).not.toMatch(/allowed|functionSignature|extra|note/);
    }
  });

  it('honest requests read as before: a 0 Permit is the yellow take-back, DAI is read by allowed', () => {
    const zero = decodeTypedData({ types: { Permit: EIP2612 }, domain, primaryType: 'Permit', message: { ...permit, value: '0' } });
    expect(zero).toMatchObject({ kind: 'permit', revoke: true });
    expect(riskOf(zero)).toBe('caution');
    const dai = (allowed: boolean, extra: object = {}) =>
      decodeTypedData({ types: { Permit: DAI_PERMIT }, domain, primaryType: 'Permit', message: { holder: ME, spender: ATTACKER, nonce: '0', expiry: '0', allowed, ...extra } });
    expect(dai(true)).toMatchObject({ kind: 'permit', unlimited: true });
    expect(dai(false)).toMatchObject({ kind: 'permit', revoke: true });
    // EIP-2612's keys beside DAI's fields are not signed: what is signed is DAI's take-back, and it reads as one.
    expect(dai(false, { owner: ME, value: maxUint256.toString(), deadline: '99999999999' })).toMatchObject({ kind: 'permit', amount: 0n, revoke: true });
  });

  it('a request whose keys are all declared is read unchanged: the rebuilt message is the one sent, and hashes the same', () => {
    for (const td of honest) {
      const declared = declaredMessage(td.types, td.primaryType, td.message);
      expect(declared).toEqual(td.message);
      expect(hashTypedData({ ...td, message: declared } as never)).toBe(hashTypedData(td as never));
    }
  });

  it('a struct that declares a member twice is not read, and is told so at once', () => {
    let message: object = {};
    for (let i = 0; i < 20; i++) message = { x: message };
    const json = JSON.stringify({ types: { T: [{ name: 'x', type: 'T' }, { name: 'x', type: 'T' }] }, domain, primaryType: 'T', message });
    const start = Date.now();
    expect(decodeTypedData(json, { self: ME })).toEqual({ kind: 'raw-message' });
    expect(Date.now() - start).toBeLessThan(100);
  });

  it('a member named by a list or a number is the member its text names, as viem signs it: ["value"] is value, 5 and "5" are one', () => {
    const listed = { types: { Permit: EIP2612.map((f) => (f.name === 'value' ? { ...f, name: ['value'] } : f)) }, domain, primaryType: 'Permit', message: permit };
    // viem names it "value": the standard Permit's type and hash, so the token takes the signature as an unlimited permit.
    expect(hashTypedData(listed as never)).toBe(hashTypedData({ ...listed, types: { Permit: EIP2612 } } as never));
    expect(hashTypedData({ ...listed, message: declaredMessage(listed.types, 'Permit', permit) } as never)).toBe(hashTypedData(listed as never));
    // Read as one whose content the app cannot tell, red and always confirmed, with any amount: a Permit is read only from the
    // standard's own fields, their names written as text (2026-12-25).
    for (const value of [maxUint256.toString(), '5', '0']) {
      const d = decodeTypedData(JSON.stringify({ ...listed, message: { ...permit, value } }), { self: ME });
      expect(d).toMatchObject({ kind: 'typed-data', primaryType: 'Permit' });
      expect(riskOf(d)).toBe('danger');
      expect(alwaysAsked(d)).toBe('unknown');
    }
    // 5 and "5" are one member twice to viem: not read.
    const twice = { types: { T: [{ name: 5, type: 'uint256' }, { name: '5', type: 'uint256' }] }, domain, primaryType: 'T', message: { 5: '1' } };
    expect(decodeTypedData(JSON.stringify(twice), { self: ME })).toEqual({ kind: 'raw-message' });
  });

  it('a long field list read for many entries takes time in step with the request, not their product', () => {
    const item = Array.from({ length: 1000 }, (_, i) => ({ name: `f${i}`, type: 'uint8' }));
    const json = JSON.stringify({ types: { Wide: [{ name: 'list', type: 'Item[]' }], Item: item }, domain, primaryType: 'Wide', message: { list: Array.from({ length: 5000 }, () => ({})) } });
    const start = Date.now();
    expect(decodeTypedData(json, { self: ME })).toMatchObject({ kind: 'typed-data', primaryType: 'Wide' });
    expect(Date.now() - start).toBeLessThan(200);
  });
});
