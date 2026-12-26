/**
 * A2-L31 (docs/security/AUDIT_2026-12-11.md), its typed-data form: bytes of odd length in a MetaTransaction or a
 * ForwardRequest are hashed with a 0 put in front (viem's hashTypedData), so read as they stand, the call is one digit
 * off. The call is left unread (the existing red 中身は読めません); whom it goes to is still read. From the PoC
 * docs/security/poc/2026-12-11/tests/F02-06-impact/quoteGate.poc.test.ts (the typed-data case).
 */
import { encodeFunctionData, erc20Abi, getAddress, hashTypedData, maxUint256, type Hex } from 'viem';

import { decodeTypedData, riskOf } from '../decode';

// Public development addresses (Hardhat/Foundry), a well-known token and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const FORWARDER = getAddress('0x1111111111111111111111111111111111111111');
const REAL = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [ATTACKER, maxUint256] });
/** The same call with its first hex digit left off: 0x95ea7b30… (odd length). */
const ODD = `0x${REAL.slice(3)}` as Hex;
const json = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const metaTx = (functionSignature: Hex) => ({
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'verifyingContract', type: 'address' },
      { name: 'salt', type: 'bytes32' },
    ],
    MetaTransaction: [
      { name: 'nonce', type: 'uint256' },
      { name: 'from', type: 'address' },
      { name: 'functionSignature', type: 'bytes' },
    ],
  } as const,
  primaryType: 'MetaTransaction' as const,
  domain: { name: 'Token', version: '1', verifyingContract: JPYC, salt: `0x${'00'.repeat(31)}89` as Hex },
  message: { nonce: 0n, from: ME, functionSignature },
});
const forward = (data: Hex) => ({
  types: {
    EIP712Domain: [
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
    ],
    ForwardRequest: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'gas', type: 'uint256' },
      { name: 'nonce', type: 'uint256' },
      { name: 'data', type: 'bytes' },
    ],
  } as const,
  primaryType: 'ForwardRequest' as const,
  domain: { name: 'MinimalForwarder', version: '0.0.1', chainId: 1n, verifyingContract: FORWARDER },
  message: { from: ME, to: JPYC, value: 0n, gas: 100_000n, nonce: 0n, data },
});

describe('A2-L31: odd-length bytes in a MetaTransaction or a ForwardRequest', () => {
  it('what is signed is the approve(attacker, max) with a 0 put in front, not the call the odd string reads as', () => {
    expect(ODD.length % 2).toBe(1);
    expect(hashTypedData(metaTx(ODD))).toBe(hashTypedData(metaTx(REAL)));
    expect(hashTypedData(forward(ODD))).toBe(hashTypedData(forward(REAL)));
  });

  it('a MetaTransaction: its call is left unread, its contract still named, red', () => {
    const d = decodeTypedData(json(metaTx(ODD)), { self: ME });
    // Its domain names Polygon by its salt: the network it names (D112 ②).
    expect(d).toEqual({ kind: 'meta-tx', primaryType: 'MetaTransaction', contract: JPYC, target: JPYC, inner: null, chainId: 137 });
    expect(riskOf(d)).toBe('danger');
  });

  it('a ForwardRequest: the same, with its to still named', () => {
    const d = decodeTypedData(json(forward(ODD)), { self: ME });
    expect(d).toEqual({ kind: 'meta-tx', primaryType: 'ForwardRequest', contract: FORWARDER, target: JPYC, inner: null, chainId: 1 });
    expect(riskOf(d)).toBe('danger');
  });

  it('whole bytes read as before: the unlimited approve, and 0x as no call', () => {
    expect(decodeTypedData(json(metaTx(REAL)), { self: ME })).toMatchObject({ kind: 'meta-tx', target: JPYC, inner: { kind: 'approve', token: JPYC, spender: ATTACKER, unlimited: true } });
    expect(decodeTypedData(json(forward(REAL)), { self: ME })).toMatchObject({ kind: 'meta-tx', target: JPYC, inner: { kind: 'approve', token: JPYC, spender: ATTACKER, unlimited: true } });
    expect(decodeTypedData(json(forward('0x')), { self: ME })).toMatchObject({ kind: 'meta-tx', target: JPYC, inner: { kind: 'send-native', to: JPYC, value: 0n } });
  });
});
