/**
 * An allowance of 0 takes back the one before it: read as that, and yellow by Permit2 too (the owner's decision D38 of
 * 2026-12-09, for a signature: a take-back that is red teaches that red can be swiped). By Uniswap/permit2's own source
 * (AllowanceTransfer.sol, Allowance.sol, PermitHash.sol, read on 2026-12-25) an amount of 0 is stored as it is given.
 * Only what is sure to be one: not a contract that has no more than Permit2's function or form, nor what adds nothing.
 */
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { permit, PERMIT2, permitBatch, permitSingle, signed, SOON } from '@/test/signatures';

import { decodeTransaction, riskOf, takesBack, type Decoded } from '../decode';

const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const SERVICE = getAddress('0x5e4e65926BA27467555EB562121fac00D24E9dD2');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const MAX = 2n ** 256n - 1n;
const abi = parseAbi([
  'function approve(address,uint256)',
  'function increaseAllowance(address,uint256)',
  'function approveAndCall(address,uint256,bytes)',
]);
const byPermit2 = parseAbi(['function approve(address,address,uint160,uint48)']);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const p2 = (amount: bigint) => encodeFunctionData({ abi: byPermit2, functionName: 'approve', args: [USDC, THIEF, amount, Number(SOON)] });
const read = (to: Address, data: Hex): Decoded => decodeTransaction({ to, data, value: 0n });

describe('a call', () => {
  it.each<[string, Decoded]>([
    ['the token’s own', read(USDC, f('approve', THIEF, 0n))],
    ['Permit2’s', read(PERMIT2, p2(0n))],
  ])('%s: a take-back, and yellow', (_name, d) => {
    expect(takesBack(d)).toBe(true);
    expect(riskOf(d)).toBe('caution');
  });
  it.each<[string, Decoded, string]>([
    ['of 1', read(USDC, f('approve', THIEF, 1n)), 'caution'],
    ['of 1 by Permit2', read(PERMIT2, p2(1n)), 'danger'],
    ['of all', read(USDC, f('approve', THIEF, MAX)), 'danger'],
    ['0 more than before', read(USDC, f('increaseAllowance', THIEF, 0n)), 'caution'],
    ['of 0, and the spender is called', read(USDC, f('approveAndCall', THIEF, 0n, '0x01')), 'caution'],
    ['of 1, at a contract that only has Permit2’s function', read(SERVICE, p2(1n)), 'danger'],
  ])('%s: none', (_name, d, risk) => {
    expect(d.kind).toBe('approve');
    expect(takesBack(d)).toBe(false);
    expect(riskOf(d)).toBe(risk);
  });
  // (As an allowance it was red and could stand before the others: 「0 JPYC まで使う許可」. A check of 2026-12-25.)
  it('of 0, at a contract that only has Permit2’s function: a call like any other there that is not read', () => {
    const d = read(SERVICE, p2(0n));
    expect([d.kind, takesBack(d), riskOf(d)]).toEqual(['contract-call', false, 'caution']);
  });
});

describe('a signature', () => {
  it.each<[string, Decoded]>([
    ['the token’s own', permit(USDC, THIEF, 0n)],
    ['Permit2’s for one token', permitSingle(THIEF, [USDC, 0n])],
    ['Permit2’s for several', permitBatch(THIEF, [[USDC, 0n], [WETH, 0n]])],
  ])('%s: a take-back, and yellow', (_name, d) => {
    expect(d).toMatchObject({ kind: 'permit', revoke: true });
    expect(riskOf(d)).toBe('caution');
  });
  it.each<[string, Decoded]>([
    ['of which one row gives something', permitBatch(THIEF, [[USDC, 0n], [WETH, 1n]])],
    ['for another contract than Permit2', permitSingle(THIEF, [USDC, 0n], SERVICE)],
    ['for several, for another contract than Permit2', permitBatch(THIEF, [[USDC, 0n], [WETH, 0n]], SERVICE)],
    [
      'that is used once: nothing is taken back by it',
      signed(
        PERMIT2,
        { PermitTransferFrom: 'TokenPermissions permitted, address spender, uint256 nonce, uint256 deadline', TokenPermissions: 'address token, uint256 amount' },
        { permitted: { token: USDC, amount: '0' }, spender: THIEF, nonce: '0', deadline: `${SOON}` },
      ),
    ],
  ])('%s: none, and red', (_name, d) => {
    expect(d.kind).toBe('permit');
    expect(d).not.toHaveProperty('revoke');
    expect(riskOf(d)).toBe('danger');
  });
  it('with a field that Permit2 has not: nothing of it is read, and red', () => {
    const d = signed(
      PERMIT2,
      { PermitSingle: 'PermitDetails details, address spender, uint256 sigDeadline', PermitDetails: 'address token, uint160 amount, uint48 expiration, uint48 nonce, uint160 more' },
      { details: { token: USDC, amount: '0', expiration: `${SOON}`, nonce: '0', more: '5' }, spender: THIEF, sigDeadline: `${SOON}` },
    );
    expect([d.kind, riskOf(d)]).toEqual(['typed-data', 'danger']);
  });
});
