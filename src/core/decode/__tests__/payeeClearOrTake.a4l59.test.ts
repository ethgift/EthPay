/**
 * A4-L59: Uniswap V4's CLEAR_OR_TAKE (currency, amountMax) gives up what is owed when it is amountMax or less, and only
 * hands it to the caller when it is more. It was read as "to the caller" whatever the amount: with the largest one, all
 * that came out of the owner's own position was thrown away on a blue sheet.
 */
import { concatHex, encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { decodeTransaction, riskOf } from '../decode';
import { uniswapPayee, withPayee } from '../payee';

const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const PM4 = getAddress('0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const abi = parseAbi(['function modifyLiquidities(bytes unlockData, uint256 deadline)']);
const run = (list: [Hex, Hex][]) =>
  encodeFunctionData({ abi, functionName: 'modifyLiquidities', args: [encodeAbiParameters(parseAbiParameters('bytes, bytes[]'), [concatHex(list.map(([a]) => a)), list.map(([, p]) => p)]), 9999999999n] });
const takeOut: [Hex, Hex] = ['0x01', encodeAbiParameters(parseAbiParameters('uint256, uint256, uint128, uint128, bytes'), [7n, 10n ** 18n, 0n, 0n, '0x'])];
const clearOrTake = (currency: Hex, most: bigint): [Hex, Hex] => ['0x13', encodeAbiParameters(parseAbiParameters('address, uint256'), [currency, most])];
const risk = (data: Hex) => riskOf(withPayee(decodeTransaction({ to: PM4, data }), { to: PM4, data }, ME));

describe('A4-L59: CLEAR_OR_TAKE', () => {
  it.each([1n, 10n ** 18n, 2n ** 256n - 1n])('with an amount it may give up (%s): not read, red', (most) => {
    const data = run([takeOut, clearOrTake(JPYC, 0n), clearOrTake(USDC, most)]);
    expect(uniswapPayee(PM4, data, ME)).toEqual({ kind: 'unread' });
    expect(risk(data)).toBe('danger');
  });

  it('with 0 nothing can be given up: to the caller, as before', () => {
    const data = run([takeOut, clearOrTake(JPYC, 0n), clearOrTake(USDC, 0n)]);
    // (Whether the pool's own code takes a part does not stand in the call: D22.)
    expect(uniswapPayee(PM4, data, ME)).toEqual({ kind: 'ok' });
    expect(risk(data)).toBe('caution');
  });

  it('its amount cannot be read: not read', () => {
    expect(uniswapPayee(PM4, run([takeOut, ['0x13', '0x']]), ME)).toEqual({ kind: 'unread' });
  });
});
