/**
 * Shared fixtures for the AI check tests of the sheet (no jest.mock here: each test file declares its own mocks).
 */
import { encodeFunctionData, erc20Abi, getAddress, type Address } from 'viem';

import { decodeTransaction } from '@/core/decode/decode';
import type { Assessment } from '@/core/extensions/sigCheck';
import type { SendRecord } from '@/core/history/history';

import type { SheetRequest } from '@/components/browser/RequestSheet';

export const SELF = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
export const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as Address;
export const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' as Address;
export const SPENDER = '0x2222222222222222222222222222222222222222';
export const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const approveData = `0x095ea7b3${SPENDER.slice(2).padStart(64, '0')}${'f'.repeat(64)}` as const;
export const unlimited = (): SheetRequest => ({
  kind: 'sign',
  host: 'drain.example',
  decoded: decodeTransaction({ to: USDC, data: approveData }),
  isTransaction: true,
  fee,
  feeSymbol: 'ETH',
  self: SELF,
  raw: { method: 'eth_sendTransaction', tx: { to: USDC, value: 0n, data: approveData } },
});

// Address poisoning (audit M16): the same head and tail as someone the owner paid, another middle.
export const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
export const FAKE = (() => {
  for (let i = 0; ; i++) {
    const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'd')}93bc`);
    if (a.slice(0, 6) === REAL.slice(0, 6) && a.slice(-4) === REAL.slice(-4)) return a;
  }
})();
export const sentTo = (to: Address): SendRecord => ({ hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: SELF, to, amount: String(1000n * 10n ** 18n), at: 1, status: 'confirmed' });
const poisonData = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [FAKE, 10n ** 21n] });
export const poisoned = (): SheetRequest => ({
  kind: 'sign',
  host: 'pay.example',
  decoded: decodeTransaction({ to: JPYC, data: poisonData }),
  isTransaction: true,
  fee,
  feeSymbol: 'ETH',
  self: SELF,
  raw: { method: 'eth_sendTransaction', tx: { to: JPYC, value: 0n, data: poisonData } },
});

export const ok = (a: Assessment) => async () => ({ ok: true, assessment: a, usage: { input: 1, output: 1 }, provider: 'claude', searched: 1 });
