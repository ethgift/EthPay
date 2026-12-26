/**
 * Regression tests for the typed-data items of the 2026-12-09 audit (H1), made from its PoC
 * (docs/security/poc/tests/ts/signing/core.poc.test.ts on docs/design-plan): what the decoder reads.
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi } from 'viem';

import { decodeTypedData, riskOf } from '../decode';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const FORWARDER = getAddress('0x1111111111111111111111111111111111111111');
const approveMax = encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), functionName: 'approve', args: [ATTACKER, maxUint256] });

const metaTx = {
  types: {
    MetaTransaction: [
      { name: 'nonce', type: 'uint256' },
      { name: 'from', type: 'address' },
      { name: 'functionSignature', type: 'bytes' },
    ],
  },
  primaryType: 'MetaTransaction',
  domain: { name: 'JPY Coin', version: '1', verifyingContract: JPYC, salt: `0x${'00'.repeat(31)}89` },
  message: { nonce: '0', from: ME, functionSignature: approveMax },
};
const forwardFields = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'gas', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'data', type: 'bytes' },
];
const forward = {
  types: { ForwardRequest: forwardFields },
  primaryType: 'ForwardRequest',
  domain: { name: 'MinimalForwarder', version: '0.0.1', chainId: 1, verifyingContract: FORWARDER },
  message: { from: ME, to: JPYC, value: '0', gas: '100000', nonce: '0', data: approveMax },
};

describe('H1: someone else acting in the signer\'s name', () => {
  it('MetaTransaction and ForwardRequest are meta-tx, danger, with the inner call read', () => {
    const m = decodeTypedData(metaTx);
    expect(m).toMatchObject({ kind: 'meta-tx', primaryType: 'MetaTransaction', target: JPYC, inner: { kind: 'approve', token: JPYC, spender: ATTACKER, unlimited: true } });
    expect(riskOf(m)).toBe('danger');
    const f = decodeTypedData(forward);
    expect(f).toMatchObject({ kind: 'meta-tx', primaryType: 'ForwardRequest', contract: FORWARDER, target: JPYC, chainId: 1, inner: { kind: 'approve', spender: ATTACKER, unlimited: true } });
    expect(riskOf(f)).toBe('danger');
  });

  it("ERC2771Forwarder's request (with a deadline) is read too, coin and all", () => {
    const fields = [...forwardFields.slice(0, 5), { name: 'deadline', type: 'uint48' }, forwardFields[5]];
    const d = decodeTypedData({ ...forward, types: { ForwardRequest: fields }, message: { ...forward.message, to: ATTACKER, value: '1000', data: '0x', deadline: '9999999999' } });
    expect(d).toMatchObject({ kind: 'meta-tx', target: ATTACKER, inner: { kind: 'send-native', to: ATTACKER, value: 1000n } });
  });

  it('fields that are not the standard\'s: nothing read inside, still red', () => {
    for (const td of [
      { ...metaTx, types: { MetaTransaction: [...metaTx.types.MetaTransaction].reverse() } },
      { ...metaTx, types: {} },
      { ...forward, types: { ForwardRequest: forwardFields.slice(1) } },
      { ...forward, message: { ...forward.message, to: 'nobody' } },
      { ...forward, message: { ...forward.message, data: 'not hex' } },
      { ...forward, message: { ...forward.message, value: '-1' } },
    ]) {
      const d = decodeTypedData(td);
      expect(d).toMatchObject({ kind: 'meta-tx', target: null, inner: null });
      expect(riskOf(d)).toBe('danger');
    }
  });
});

describe('H1: orders', () => {
  it('Maker, MakerOrder, Root, LimitOrder, RfqOrder, ERC721Order are orders (danger), with nft/token told apart', () => {
    const cases: [string, string, string][] = [
      ['OrderComponents', 'OpenSea', 'nft'],
      ['BulkOrder', 'OpenSea', 'nft'],
      ['Root', 'Blur', 'nft'],
      ['Maker', 'LooksRare', 'nft'],
      ['MakerOrder', 'LooksRare', 'nft'],
      ['ERC721Order', '0x', 'nft'],
      ['ERC1155Order', '0x', 'nft'],
      ['LimitOrder', '0x', 'token'],
      ['RfqOrder', '0x', 'token'],
      ['Order', '注文', 'any'],
    ];
    for (const [primaryType, market, asset] of cases) {
      const d = decodeTypedData({ primaryType, message: {} });
      expect(d).toEqual({ kind: 'order', marketplace: market, asset });
      expect(riskOf(d)).toBe('danger');
    }
    // The site's own name for itself, when it gives one.
    expect(decodeTypedData({ domain: { name: 'Seaport' }, primaryType: 'OrderComponents', message: {} })).toMatchObject({ marketplace: 'Seaport' });
  });

  it("names on Object's prototype are not orders", () => {
    for (const primaryType of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(decodeTypedData({ primaryType, message: {} }).kind).toBe('typed-data');
    }
  });
});

const eip2612 = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];

describe('H1 note: DAI-style Permit', () => {
  const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
  const daiFields = [
    { name: 'holder', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'expiry', type: 'uint256' },
    { name: 'allowed', type: 'bool' },
  ];
  const dai = (allowed: unknown, fields: object[] = daiFields) =>
    decodeTypedData({
      types: { Permit: fields },
      domain: { name: 'Dai Stablecoin', version: '1', chainId: 1, verifyingContract: DAI },
      primaryType: 'Permit',
      message: { holder: ME, spender: ATTACKER, nonce: '0', expiry: '1900000000', allowed },
    });

  it('allowed=true is unlimited, with deadline = expiry; allowed=false is a revoke (yellow)', () => {
    const yes = dai(true);
    expect(yes).toMatchObject({ kind: 'permit', token: DAI, spender: ATTACKER, unlimited: true, deadline: 1900000000n, permit2: false });
    expect(yes).not.toHaveProperty('revoke');
    expect(riskOf(yes)).toBe('danger');
    const no = dai(false);
    expect(no).toMatchObject({ kind: 'permit', amount: 0n, unlimited: false, revoke: true });
    expect(riskOf(no)).toBe('caution');
  });

  it('allowed that is not true or false is not read (red)', () => {
    for (const v of ['true', 1, null, 'false']) {
      const d = dai(v);
      expect(d.kind).toBe('typed-data');
      expect(riskOf(d)).toBe('danger');
    }
  });

  it('is read only from the standard fields, a take-back or not', () => {
    for (const allowed of [false, true]) {
      const d = dai(allowed, [...daiFields].reverse());
      expect(d.kind).toBe('typed-data');
      expect(riskOf(d)).toBe('danger');
    }
    // EIP-2612 with its value under another name: the "value 0" read is not what would be signed.
    const fields = [...eip2612.slice(0, 2), { name: 'amount', type: 'uint256' }, ...eip2612.slice(3)];
    const renamed = decodeTypedData({ types: { Permit: fields }, domain: { verifyingContract: JPYC }, primaryType: 'Permit', message: { owner: ME, spender: ATTACKER, value: '0', amount: maxUint256.toString(), nonce: '0', deadline: '1' } });
    expect(renamed.kind).toBe('typed-data');
    expect(riskOf(renamed)).toBe('danger');
  });

  it('an EIP-2612 Permit for 0 is a revoke; one whose value is not a number is not read as 0', () => {
    const permit = (value: unknown) =>
      decodeTypedData({ types: { Permit: eip2612 }, domain: { verifyingContract: JPYC }, primaryType: 'Permit', message: { owner: ME, spender: ATTACKER, value, nonce: '0', deadline: '1' } });
    expect(permit('0')).toMatchObject({ kind: 'permit', revoke: true });
    expect(riskOf(permit('0'))).toBe('caution');
    expect(riskOf(permit('1'))).toBe('danger');
    for (const v of ['abc', '', '-1', 1.5, undefined]) {
      expect(permit(v).kind).toBe('typed-data');
      expect(riskOf(permit(v))).toBe('danger');
    }
  });
});
