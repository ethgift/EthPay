/**
 * A4-I27, A4-I28: when a permission given by a signature ends. Two things were one: until when the signature can be
 * used (an EIP-2612 deadline, DAI's expiry, Permit2's sigDeadline and a transfer's deadline), and when the allowance
 * it gives ends (Permit2's expiration alone; the others last until they are taken back).
 */
import { getAddress } from 'viem';

import { ERR, route } from '@/core/provider/router';
import { typesOf, type Own } from '@/test/signatures';

import { decodeTypedData, PERMIT2 } from '../decode';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const SPENDER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const u = (name: string) => ({ name, type: 'uint256' });
const a = (name: string) => ({ name, type: 'address' });

const permit = (deadline: unknown) => ({
  types: { Permit: [a('owner'), a('spender'), u('value'), u('nonce'), u('deadline')] },
  primaryType: 'Permit',
  domain: { name: 'JPY Coin', chainId: 1, verifyingContract: JPYC },
  message: { owner: ME, spender: SPENDER, value: '5', nonce: '0', deadline },
});
const daiPermit = (expiry: unknown, allowed = true) => ({
  types: { Permit: [a('holder'), a('spender'), u('nonce'), u('expiry'), { name: 'allowed', type: 'bool' }] },
  primaryType: 'Permit',
  domain: { name: 'Dai Stablecoin', version: '1', chainId: 1, verifyingContract: DAI },
  message: { holder: ME, spender: SPENDER, nonce: '0', expiry, allowed },
});
const DETAILS = [a('token'), { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }];
const permit2Domain = { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 };
const single = (expiration: unknown, sigDeadline: unknown) => ({
  types: { PermitSingle: [{ name: 'details', type: 'PermitDetails' }, a('spender'), u('sigDeadline')], PermitDetails: DETAILS },
  primaryType: 'PermitSingle',
  domain: permit2Domain,
  message: { details: { token: JPYC, amount: '5', expiration, nonce: '0' }, spender: SPENDER, sigDeadline },
});
const batch = (expirations: unknown[], sigDeadline: unknown) => ({
  types: { PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, a('spender'), u('sigDeadline')], PermitDetails: DETAILS },
  primaryType: 'PermitBatch',
  domain: permit2Domain,
  message: { details: expirations.map((expiration, i) => ({ token: i % 2 ? DAI : JPYC, amount: '5', expiration, nonce: '0' })), spender: SPENDER, sigDeadline },
});
const transfer = (primaryType: Own, deadline: unknown) => ({
  types: typesOf(primaryType),
  primaryType,
  domain: permit2Domain,
  message: { permitted: primaryType.includes('Batch') ? [{ token: JPYC, amount: '5' }] : { token: JPYC, amount: '5' }, spender: SPENDER, nonce: '0', deadline, ...(primaryType.includes('Witness') ? { witness: { info: `0x${'00'.repeat(32)}` } } : null) },
});
const FORWARD = [a('from'), a('to'), u('value'), u('gas'), u('nonce'), { name: 'data', type: 'bytes' }];
const FORWARD_2771 = [...FORWARD.slice(0, 5), { name: 'deadline', type: 'uint48' }, FORWARD[5]];
const forward = (fields: object[], over: Record<string, unknown> = {}) => ({
  types: { ForwardRequest: fields },
  primaryType: 'ForwardRequest',
  domain: { name: 'Forwarder', version: '1', chainId: 1, verifyingContract: SPENDER },
  message: { from: ME, to: JPYC, value: '0', gas: '1', nonce: '0', data: '0x12345678', ...over },
});
const ends = (v: object) => {
  const d = decodeTypedData(v);
  if (d.kind !== 'permit') throw new Error(d.kind);
  return { deadline: d.deadline, expiration: d.expiration, once: d.once };
};

describe('A4-I27: when a signed permission ends', () => {
  it('an EIP-2612 or DAI Permit: only the signature has a limit', () => {
    expect(ends(permit('1900000000'))).toEqual({ deadline: 1900000000n, expiration: undefined, once: undefined });
    expect(ends(daiPermit('1900000000'))).toEqual({ deadline: 1900000000n, expiration: undefined, once: undefined });
  });

  it('DAI\'s expiry of 0 is no limit at all, not 1970; an EIP-2612 deadline of 0 is one that has passed', () => {
    expect(ends(daiPermit('0')).deadline).toBeUndefined();
    expect(ends(daiPermit(0)).deadline).toBeUndefined();
    expect(ends(permit('0')).deadline).toBe(0n);
  });

  it('a Permit2 allowance: the signature\'s limit and the allowance\'s end are told apart', () => {
    expect(ends(single('1900000000', '1800000000'))).toEqual({ deadline: 1800000000n, expiration: 1900000000n, once: undefined });
    // The latest of a batch: until then something can still be moved.
    expect(ends(batch(['1800000000', '1900000000', '0'], '1700000000'))).toEqual({ deadline: 1700000000n, expiration: 1900000000n, once: undefined });
    expect(ends(single('0', '1800000000')).expiration).toBe(0n);
  });

  it.each(['PermitTransferFrom', 'PermitBatchTransferFrom', 'PermitWitnessTransferFrom', 'PermitBatchWitnessTransferFrom'] as const)('%s is used once, and leaves no allowance', (form) => {
    expect(ends(transfer(form, '1800000000'))).toEqual({ deadline: 1800000000n, expiration: undefined, once: true });
  });

  it('a request carried out by someone else: a forwarder\'s deadline, when its form has one', () => {
    expect(decodeTypedData(forward(FORWARD_2771, { deadline: '1800000000' }))).toMatchObject({ kind: 'meta-tx', target: JPYC, deadline: 1800000000n });
    expect(decodeTypedData(forward(FORWARD))).not.toHaveProperty('deadline');
  });

  it('a time below 0 (which cannot be signed) is not a date', () => {
    expect(ends(permit('-99999999999999999999')).deadline).toBe(0n);
    expect(ends(single('1900000000', '-1')).deadline).toBe(0n);
  });
});

describe('A4-I27: a limit written longer than a uint256 is refused before it is read, as the others are (A2-L18)', () => {
  const sign = (td: object) => route('eth_signTypedData_v4', [ME, td], { chainId: 1, connected: ME });

  it.each([`${'0'.repeat(78)}1`, `0x${'0'.repeat(64)}1`, ['1800000000'], '7'.repeat(100_000)])('sigDeadline and a forwarder\'s deadline', (long) => {
    expect(sign(single('1900000000', long))).toEqual({ type: 'error', error: ERR.invalid });
    expect(sign(batch(['1900000000'], long))).toEqual({ type: 'error', error: ERR.invalid });
    expect(sign(forward(FORWARD_2771, { deadline: long }))).toEqual({ type: 'error', error: ERR.invalid });
  });

  it('those that fit go on to the sheet', () => {
    expect(sign(single('1900000000', '1800000000'))).toMatchObject({ type: 'sign' });
    expect(sign(batch(['1900000000'], (2n ** 256n - 1n).toString()))).toMatchObject({ type: 'sign' });
    expect(sign(forward(FORWARD_2771, { deadline: '1800000000' }))).toMatchObject({ type: 'sign' });
    expect(sign(forward(FORWARD))).toMatchObject({ type: 'sign' });
  });
});
