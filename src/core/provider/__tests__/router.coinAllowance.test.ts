import { encodeFunctionData, maxUint256, parseAbi } from 'viem';

import { allowanceWithCoin } from '@/core/decode/decode';

import { ERR, route } from '../router';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ATTACKER = '0xbad0000000000000000000000000000000000bad';
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const on = { chainId: 1, connected: ME } as const;
const abi = parseAbi([
  'function approve(address,uint256)',
  'function increaseAllowance(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function approve(address,address,uint160,uint48)',
  'function transfer(address,uint256)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never);
const ETH5 = `0x${(5n * 10n ** 18n).toString(16)}`;

describe('an allowance with coin besides (audit M9, D42)', () => {
  it('M9: approve(attacker, max) + 5 ETH, and setApprovalForAll(attacker, true) + 5 ETH, are refused before anything is shown', () => {
    for (const data of [enc('approve', [ATTACKER, maxUint256]), enc('approve', [ATTACKER, 1n]), enc('increaseAllowance', [ATTACKER, 1n]), enc('setApprovalForAll', [ATTACKER, true]), enc('setApprovalForAll', [ATTACKER, false])]) {
      expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, value: ETH5, data }], on)).toEqual({ type: 'error', error: ERR.coinWithAllowance });
      // Upper-case hex, and a value of 1 wei, are no way round it.
      expect(allowanceWithCoin({ to: JPYC, value: '0x1', data: data.toUpperCase().replace('0X', '0x') })).toBe(true);
    }
    expect(route('eth_sendTransaction', [{ from: ME, to: PERMIT2, value: '1', data: enc('approve', [JPYC, ATTACKER, 1n, 1]) }], on)).toEqual({ type: 'error', error: ERR.coinWithAllowance });
  });

  it('the same calls without coin, and coin with any other call, go on to the sheet', () => {
    expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, data: enc('approve', [ATTACKER, maxUint256]) }], on)).toMatchObject({ type: 'sign' });
    expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, value: '0x0', data: enc('setApprovalForAll', [ATTACKER, true]) }], on)).toMatchObject({ type: 'sign' });
    expect(route('eth_sendTransaction', [{ from: ME, to: ATTACKER, value: ETH5 }], on)).toMatchObject({ type: 'sign' });
    expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, value: ETH5, data: enc('transfer', [ATTACKER, 1n]) }], on)).toMatchObject({ type: 'sign' });
  });

  it('an allowance with a value that cannot be read is refused as that (A4-H1), and is no way round this check', () => {
    const data = enc('approve', [ATTACKER, 1n]);
    expect(route('eth_sendTransaction', [{ from: ME, to: JPYC, value: 'zz', data }], on)).toEqual({ type: 'error', error: ERR.invalid });
    // Before, it was read as no coin, and sent as none.
    expect(allowanceWithCoin({ to: JPYC, value: 'zz', data })).toBe(true);
  });
});
