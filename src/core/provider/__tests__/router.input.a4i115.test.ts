import { encodeFunctionData, erc20Abi, parseAbi } from 'viem';

import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const POOL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ask = (tx: Record<string, unknown>) => route('eth_sendTransaction', [{ from: ME, to: POOL, ...tx }], { chainId: 1, connected: ME });
const deposit = encodeFunctionData({ abi: parseAbi(['function depositFor(address who) payable']), args: [ME] });
const sign = (data: unknown, value = 0n) => ({ type: 'sign', request: { method: 'eth_sendTransaction', tx: { to: POOL, value, data } } });
const invalid = { type: 'error', error: ERR.invalid };

/**
 * A4-I115 (the security review of 2026-12-23): `input`, the specification's name for what a transaction calls, was
 * dropped, and a deposit of 1 ETH was shown and signed as a plain send of 1 ETH.
 */
describe('a transaction whose call is written as `input` (A4-I115)', () => {
  it('is read as the same one written as `data`', () => {
    const value = '0xde0b6b3a7640000';
    expect(ask({ value, input: deposit })).toEqual(ask({ value, data: deposit }));
    expect(ask({ value, input: deposit })).toEqual(sign(deposit, 10n ** 18n));
  });

  it.each([undefined, null, ''])('beside data %p it is the call', (data) => {
    expect(ask({ data, input: deposit })).toEqual(sign(deposit));
  });

  it('both, the same bytes: one call, whatever the case of the letters', () => {
    expect(ask({ data: deposit, input: `0x${deposit.slice(2).toUpperCase()}` })).toEqual(sign(deposit));
  });

  it.each([
    ['0x', deposit],
    [deposit, '0x'],
    [deposit, `${deposit}00`],
    ['0x', 7],
    [deposit, { a: 1 }],
  ])('both and not the same (%p, %p): refused', (data, input) => {
    expect(ask({ data, input })).toEqual(invalid);
  });

  it.each(['0x123', 'deposit', 7, {}, true])('%p as input is no whole bytes: refused, as it is as data', (input) => {
    expect(ask({ input })).toEqual(invalid);
    expect(ask({ data: input })).toEqual(invalid);
  });

  it.each([undefined, null, ''])('%p as input changes nothing', (input) => {
    expect(ask({ input })).toEqual(sign(undefined));
    expect(ask({ data: deposit, input })).toEqual(sign(deposit));
  });

  it('an allowance with coin is refused under this name too (D42)', () => {
    const approve = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [POOL, 1n] });
    expect(ask({ value: '0x1', input: approve })).toEqual({ type: 'error', error: ERR.coinWithAllowance });
  });
});
