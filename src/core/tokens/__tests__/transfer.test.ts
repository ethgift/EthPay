import { decodeFunctionData, erc20Abi } from 'viem';

import { buildTransfer, checkRecipient, maxSendable } from '../transfer';
import { tokensFor } from '../registry';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
// By what they are, not by their place in the list: the list changes (COINU is not on it for now).
const jpyc = tokensFor('ethereum').find((t) => t.symbol === 'JPYC')!;
const eth = tokensFor('ethereum').find((t) => t.address === null)!;

describe('transfers', () => {
  it('checks the recipient', () => {
    expect(checkRecipient(TO.toLowerCase(), [jpyc])).toEqual({ ok: true, address: TO });
    expect(checkRecipient('0x70997970C51812dc3A010C7d01b50e0d17dc79c8', [jpyc])).toEqual({ ok: false, reason: 'checksum' });
    expect(checkRecipient('0x1234', [jpyc])).toEqual({ ok: false, reason: 'format' });
    expect(checkRecipient('0x0000000000000000000000000000000000000000', [])).toEqual({ ok: false, reason: 'zero' });
    expect(checkRecipient(jpyc.address!, [jpyc])).toEqual({ ok: false, reason: 'token-contract' });
    expect(checkRecipient(ME, [], ME)).toEqual({ ok: false, reason: 'self' });
  });

  it('builds ETH and ERC-20 transfers', () => {
    expect(buildTransfer(eth, ME, TO, 5n)).toEqual({ from: ME, to: TO, value: 5n });
    const tx = buildTransfer(jpyc, ME, TO, 1200n);
    expect(tx.to).toBe(jpyc.address);
    expect(tx.value).toBe(0n);
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data! })).toEqual({ functionName: 'transfer', args: [TO, 1200n] });
    expect(() => buildTransfer(eth, ME, TO, 0n)).toThrow(RangeError);
  });

  it('keeps the fee back only for the network currency', () => {
    expect(maxSendable(eth, 100n, 30n)).toBe(70n);
    expect(maxSendable(eth, 10n, 30n)).toBe(0n);
    expect(maxSendable(jpyc, 100n, 30n)).toBe(100n);
  });
});
