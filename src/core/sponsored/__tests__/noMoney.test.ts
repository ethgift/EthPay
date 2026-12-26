/**
 * D159 (audit A3B-L7), the register's side of 「手数料はお店」: a transaction of the register's is told as money that
 * came only by the order's own Transfer in its receipt.
 */
import { encodeAbiParameters, encodeEventTopics, erc20Abi, erc721Abi, getAddress, type Address, type Hex, type Log } from 'viem';

import type { Order } from '../payment';
import { paysOrder } from '../submit';

// Made-up addresses: no real funds.
const SHOP = getAddress('0x5110000000000000000000000000000000000005');
const CUSTOMER = getAddress('0xc0570000000000000000000000000000000000c0');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const OTHER = getAddress('0xbad0000000000000000000000000000000000bad');
const ORDER: Order = { chainId: 1, token: JPYC, amount: 1050n * 10n ** 18n, shop: SHOP };

const log = (address: Address, topics: Hex[], data: Hex): Log =>
  ({ address, topics, data, blockHash: `0x${'11'.repeat(32)}`, blockNumber: 1n, logIndex: 0, transactionHash: `0x${'22'.repeat(32)}`, transactionIndex: 0, removed: false }) as unknown as Log;
const transfer = (o: { token?: Address; from?: Address; to?: Address; value?: bigint } = {}) =>
  log(
    o.token ?? JPYC,
    encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: o.from ?? CUSTOMER, to: o.to ?? SHOP } }) as Hex[],
    encodeAbiParameters([{ type: 'uint256' }], [o.value ?? ORDER.amount]),
  );

describe('D159: the money of the order, in the receipt', () => {
  it('is the token’s Transfer of exactly the amount to the shop, from whoever, among other logs', () => {
    expect(paysOrder([transfer()], ORDER)).toBe(true);
    expect(paysOrder([transfer({ from: OTHER })], ORDER)).toBe(true);
    expect(paysOrder([log(OTHER, [`0x${'33'.repeat(32)}`], '0x'), transfer()], ORDER)).toBe(true);
    // An address written in other letters' case is the same address.
    expect(paysOrder([transfer({ to: SHOP.toLowerCase() as Address })], ORDER)).toBe(true);
  });

  it('is not there: no logs (the delegation was skipped), another token, another recipient, another amount', () => {
    expect(paysOrder([], ORDER)).toBe(false);
    expect(paysOrder([transfer({ token: OTHER })], ORDER)).toBe(false);
    expect(paysOrder([transfer({ to: OTHER })], ORDER)).toBe(false);
    expect(paysOrder([transfer({ to: CUSTOMER })], ORDER)).toBe(false);
    expect(paysOrder([transfer({ value: ORDER.amount - 1n })], ORDER)).toBe(false);
    expect(paysOrder([transfer({ value: ORDER.amount + 1n })], ORDER)).toBe(false);
  });

  it('is not made by look-alikes: an NFT’s Transfer of the same number, a log cut short, another event', () => {
    const nft = log(JPYC, encodeEventTopics({ abi: erc721Abi, eventName: 'Transfer', args: { from: CUSTOMER, to: SHOP, tokenId: ORDER.amount } }) as Hex[], '0x');
    expect(paysOrder([nft], ORDER)).toBe(false);
    const t = transfer();
    expect(paysOrder([{ ...t, data: '0x' } as Log], ORDER)).toBe(false);
    expect(paysOrder([{ ...t, topics: t.topics.slice(0, 2) } as Log], ORDER)).toBe(false);
    const approval = log(JPYC, encodeEventTopics({ abi: erc20Abi, eventName: 'Approval', args: { owner: CUSTOMER, spender: SHOP } }) as Hex[], encodeAbiParameters([{ type: 'uint256' }], [ORDER.amount]));
    expect(paysOrder([approval], ORDER)).toBe(false);
  });
});
