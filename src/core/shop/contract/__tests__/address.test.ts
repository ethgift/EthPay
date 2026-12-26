import { encodeEventTopics, getAddress, type Log } from 'viem';

import { shopFactoryAbi } from '../abi';
import { cloneAddress, madeByFactory, shopAddressOf, SHOP_FACTORIES } from '../chain';

/**
 * Audit R2-L14: where a new shop will be is worked out on the phone, not asked of an RPC, and a shop counts as made
 * only when the factory logged it for this account. The address is the one the factory itself gives
 * (test_aShopsAddressCanBeWorkedOutWithoutAskingTheChain in contracts/test/Shop.t.sol).
 */
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SALT = `0x${'00'.repeat(31)}01` as const;
const FACTORY = SHOP_FACTORIES[31337];

describe('a shop’s address', () => {
  it('is the one the factory gives, worked out from its address alone', () => {
    expect(cloneAddress(FACTORY, OWNER, SALT)).toBe('0x04BBF0E6eF11529A9022B8dCC27c319440766E44');
    expect(shopAddressOf(31337, OWNER, SALT)).toBe('0x04BBF0E6eF11529A9022B8dCC27c319440766E44');
  });

  it('is another for another owner or salt, and none on a chain with no factory', () => {
    expect(shopAddressOf(31337, OTHER, SALT)).not.toBe(shopAddressOf(31337, OWNER, SALT));
    expect(shopAddressOf(31337, OWNER, `0x${'00'.repeat(31)}02`)).not.toBe(shopAddressOf(31337, OWNER, SALT));
    expect(shopAddressOf(1, OWNER, SALT)).toBeNull();
  });
});

describe('whether the factory made it', () => {
  const shop = shopAddressOf(31337, OWNER, SALT)!;
  const log = (p: { address?: string; shop?: string; owner?: string } = {}): Log =>
    ({
      address: getAddress(p.address ?? FACTORY),
      topics: encodeEventTopics({ abi: shopFactoryAbi, eventName: 'ShopCreated', args: { shop: getAddress(p.shop ?? shop), owner: getAddress(p.owner ?? OWNER) } }),
      data: '0x',
      blockNumber: 1n,
      blockHash: `0x${'cd'.repeat(32)}`,
      transactionHash: `0x${'ab'.repeat(32)}`,
      transactionIndex: 0,
      logIndex: 0,
      removed: false,
    }) as Log;

  it('takes only the factory’s own log, for this shop and this owner', () => {
    expect(madeByFactory(31337, [log()], shop, OWNER)).toBe(true);
    expect(madeByFactory(31337, [], shop, OWNER)).toBe(false);
    expect(madeByFactory(31337, [log({ owner: OTHER })], shop, OWNER)).toBe(false);
    expect(madeByFactory(31337, [log({ shop: OTHER })], shop, OWNER)).toBe(false);
    // The same event from another contract is not the factory's.
    expect(madeByFactory(31337, [log({ address: OTHER })], shop, OWNER)).toBe(false);
    expect(madeByFactory(1, [log()], shop, OWNER)).toBe(false);
  });
});
