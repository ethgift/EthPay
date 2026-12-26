/**
 * A2-L18, round 6: viem takes whatever the node answers for a fee or gas price too (`BigInt(…)`, no bound, no sign
 * check). chainFee is what every such read goes through: a number below 0 or above a uint256 throws, as a read that
 * throws does; a max fee per gas under its own tip (a base fee below 0) too. Every number a chain can charge comes back
 * as it was.
 */
import { maxUint256 } from 'viem';

import { chainFee } from '../balances';

const GWEI = 10n ** 9n;

describe('A2-L18 round 6: chainFee', () => {
  it.each([
    ['-1', -1n],
    ["'-' and 40,000 nines", -BigInt('9'.repeat(40_000))],
    ['2^256', 2n ** 256n],
    ['a 100,000-digit number', 10n ** 99_999n],
  ])('%s: no chain can charge it, it throws', (_label, value) => {
    expect(() => chainFee(value)).toThrow('No chain can charge this fee.');
  });

  it.each([
    ['0', 0n],
    ['1 gwei', GWEI],
    ['a large one', 10n ** 70n],
    ['maxUint256', maxUint256],
  ])('%s comes back as it was', (_label, value) => {
    expect(chainFee(value)).toBe(value);
  });

  it('a max fee per gas is never under its own tip: under it, the base fee was below 0', () => {
    expect(() => chainFee(GWEI - 1n, GWEI)).toThrow('No chain can charge this fee.');
    expect(chainFee(GWEI, GWEI)).toBe(GWEI);
    expect(chainFee(maxUint256, maxUint256)).toBe(maxUint256);
  });

  it('anything that is not a number is no fee either', () => {
    expect(() => chainFee(undefined as unknown as bigint)).toThrow('No chain can charge this fee.');
    expect(() => chainFee(null as unknown as bigint)).toThrow('No chain can charge this fee.');
  });
});
