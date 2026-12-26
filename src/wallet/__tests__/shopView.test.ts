import type { Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { ShopOnChain } from '@/core/shop/contract/chain';

import { agreedAfter, agreedView, shopChange, tillStatus } from '../shopChain';

/**
 * Audit L22: what a register believes about its shop (that the factory made it, its owner and payout, its tills'
 * keys, its menu, its coupons) is what two RPCs say alike, where the network has two. One RPC that says otherwise
 * stops the register; one that answers alone is not enough.
 */
const SHOP = '0x1111111111111111111111111111111111111111' as Address;
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const TILL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const ZERO = '0x0000000000000000000000000000000000000000' as Address;
const shop = (over: Partial<ShopOnChain> = {}): ShopOnChain => ({
  name: 'ことり珈琲',
  owner: ME,
  pendingOwner: ZERO,
  payout: ME,
  pendingPayout: ZERO,
  payoutReadyAt: 0,
  ownerReadyAt: 0,
  closed: false,
  tokens: [ZERO],
  tills: [{ till: 1, signer: TILL }],
  kinds: [],
  orderCount: 3,
  menu: { version: 1, block: 5n, hash: `0x${'11'.repeat(32)}` },
  ...over,
});

type Fake = { made?: boolean; shop?: ShopOnChain; silent?: boolean };
jest.mock('@/core/shop/contract/chain', () => ({
  ...jest.requireActual('@/core/shop/contract/chain'),
  isFactoryShop: async (c: Fake) => {
    if (c.silent) throw new Error('offline');
    return c.made ?? true;
  },
  readShop: async (c: Fake) => c.shop ?? shop(),
  readRules: async () => [],
}));
const clients = (...f: Fake[]) => f as unknown as ChainClient[];
const status = async (...f: Fake[]) => {
  const data = await agreedView(clients(...f), 31337, SHOP, null);
  return tillStatus({ data, status: 'ok', refresh: () => {} }, 1, TILL, { owner: ME, payout: ME });
};

it('one RPC is enough on a network that has one', async () => {
  expect(await status({})).toBe('ok');
});

it('takes what two RPCs say alike', async () => {
  expect(await status({}, {})).toBe('ok');
  // The count of orders may move between the two answers.
  expect(await status({}, { shop: shop({ orderCount: 4 }) })).toBe('ok');
  const view = await agreedView(clients({ shop: shop({ payout: TILL }) }, {}, {}), 31337, SHOP, null);
  expect(view.shop?.payout).toBe(ME);
});

it.each([
  ['the factory made it', { made: false }],
  ['the payout', { shop: shop({ payout: TILL }) }],
  ['a till’s key', { shop: shop({ tills: [{ till: 1, signer: ME }] }) }],
  ['the menu', { shop: shop({ menu: { version: 1, block: 5n, hash: `0x${'22'.repeat(32)}` } }) }],
  ['the owner', { shop: shop({ owner: TILL }) }],
])('stops when two RPCs differ on %s', async (_what, other) => {
  expect(await status({}, other)).toBe('split');
});

it('does not go on one answer when two were asked', async () => {
  await expect(agreedView(clients({}, { silent: true }), 31337, SHOP, null)).rejects.toThrow();
  await expect(agreedView(clients(), 31337, SHOP, null)).rejects.toThrow();
});

describe('a shop saved before its owner and payout were kept (audit R2-L15)', () => {
  const view = { data: { verified: true, shop: shop({ payout: TILL }), rules: [] }, status: 'ok' as const, refresh: () => {} };

  it('stops until they are confirmed: nothing to compare with is not taken as right', () => {
    expect(tillStatus(view, 1, TILL, {})).toBe('unconfirmed');
    expect(tillStatus(view, 1, TILL, { owner: ME })).toBe('unconfirmed');
    expect(tillStatus(view, 1, TILL, { owner: ME, payout: TILL })).toBe('ok');
    // What is kept and differs is said first.
    expect(tillStatus(view, 1, TILL, { owner: TILL })).toBe('owner-changed');
  });

  it('shows both as the chain says them, and keeps both once taken', () => {
    const change = shopChange(view.data.shop, {});
    expect(change).toEqual({ kind: 'unconfirmed', owner: ME, payout: TILL });
    expect(agreedAfter(change!)).toEqual({ owner: ME, payout: TILL });
    expect(agreedAfter({ kind: 'payout-changed', was: ME, now: TILL })).toEqual({ payout: TILL });
  });
});
