import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { ShopOnChain } from '@/core/shop/contract/chain';
import { encodeMenu } from '@/core/shop/contract/menu';
import type { Shop, ShopEntry } from '@/core/shop/shop';

import { menuDue, useMenuUpdate, type MenuUpdate } from '../shopChain';

/**
 * Audit L22 (what was left): a staff phone takes in a menu its owner published only after staff have seen what it
 * changes and tapped to take it. Until then nothing is written, and the register knows a new menu is due.
 */
const mockShops: { list: ShopEntry[] } = { list: [] };
jest.mock('@/wallet/protectedStores', () => ({
  getShopsStore: () => ({
    get: () => mockShops.list,
    update: (fn: (l: ShopEntry[]) => ShopEntry[]) => {
      mockShops.list = fn(mockShops.list);
    },
  }),
}));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
const mockBytes: { read: () => Promise<Hex | null>; calls: number } = { read: async () => null, calls: 0 };
jest.mock('@/core/shop/contract/chain', () => ({
  ...jest.requireActual('@/core/shop/contract/chain'),
  readMenuBytes: () => {
    mockBytes.calls += 1;
    return mockBytes.read();
  },
}));

const ID = '1111111111111111';
const CONTRACT = '0x1111111111111111111111111111111111111111' as Address;
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ZERO = '0x0000000000000000000000000000000000000000' as Address;
const HASH = `0x${'AA'.repeat(32)}` as Hex;
const shop = (contract: Partial<NonNullable<Shop['contract']>> = {}): Shop => ({
  version: 1,
  name: 'ことり珈琲',
  chainId: 31337,
  token: null,
  items: [{ id: '00000001', name: 'コーヒー', price: '450' }],
  contract: { address: CONTRACT, till: 2, role: 'staff', owner: ME, payout: ME, menuVersion: 1, offs: { '1': '100' }, ...contract },
  locked: false,
});
const onChain = (version: number, hash: Hex = HASH): ShopOnChain => ({
  name: 'ことり珈琲',
  owner: ME,
  pendingOwner: ZERO,
  payout: ME,
  pendingPayout: ZERO,
  payoutReadyAt: 0,
  ownerReadyAt: 0,
  closed: false,
  tokens: [ZERO],
  tills: [],
  kinds: [],
  orderCount: 0,
  menu: { version, block: 5n, hash },
});
const published = encodeMenu({ items: [{ id: 'x', name: 'コーヒー', price: '1' }], contract: { address: CONTRACT, till: 0, role: 'owner', offs: { '1': '950' } } });

function mount(s: Shop, chain: ShopOnChain, onTaken = jest.fn()) {
  mockShops.list = [{ id: ID, shop: s, createdAt: 0, updatedAt: 0 }];
  return renderHook(({ sh, ch }: { sh: Shop; ch: ShopOnChain }) => useMenuUpdate(ID, sh, NETWORKS.local, ch, onTaken), { initialProps: { sh: s, ch: chain } });
}

beforeEach(() => {
  mockBytes.read = async () => published;
  mockBytes.calls = 0;
});

it('reads a new menu and offers it with its changes; nothing is written until it is taken', async () => {
  const onTaken = jest.fn();
  const r = await mount(shop(), onChain(2), onTaken);
  await act(async () => {});
  const got = r.result.current as Extract<MenuUpdate, { phase: 'due' }>;
  expect(got.phase).toBe('due');
  expect(got.changes).toEqual({ items: [{ kind: 'price', name: 'コーヒー', from: 450n, to: 1n }], offs: [{ kind: 1, from: 100n, to: 950n }] });
  expect(mockShops.list[0].shop.items).toEqual([{ id: '00000001', name: 'コーヒー', price: '450' }]);
  expect(mockShops.list[0].shop.contract?.menuVersion).toBe(1);
  expect(onTaken).not.toHaveBeenCalled();

  expect(got.take()).toBe(true);
  expect(mockShops.list[0].shop.items).toEqual([{ id: '00000001', name: 'コーヒー', price: '1' }]);
  expect(mockShops.list[0].shop.contract).toMatchObject({ menuVersion: 2, menuHash: HASH.toLowerCase(), offs: { '1': '950' } });
  expect(onTaken).toHaveBeenCalledTimes(1);
});

it('says it is reading until the menu is read, and when it cannot be read, offers to read again', async () => {
  let answer: (v: Hex | null) => void = () => {};
  mockBytes.read = () => new Promise((resolve) => (answer = resolve));
  const r = await mount(shop(), onChain(2));
  expect(r.result.current.phase).toBe('reading');
  await act(async () => answer(null));
  const failed = r.result.current as Extract<MenuUpdate, { phase: 'unreadable' }>;
  expect(failed.phase).toBe('unreadable');
  mockBytes.read = async () => published;
  await act(async () => failed.retry());
  await act(async () => {});
  expect(r.result.current.phase).toBe('due');
  expect(mockBytes.calls).toBe(2);
});

it('takes what was offered, not a later menu the chain names meanwhile', async () => {
  const r = await mount(shop(), onChain(2));
  await act(async () => {});
  const offered = r.result.current as Extract<MenuUpdate, { phase: 'due' }>;
  r.rerender({ sh: shop(), ch: onChain(3, `0x${'bb'.repeat(32)}`) });
  await act(async () => {});
  offered.take();
  expect(mockShops.list[0].shop.contract).toMatchObject({ menuVersion: 2, menuHash: HASH.toLowerCase() });
  expect(menuDue(mockShops.list[0].shop.contract, onChain(3, `0x${'bb'.repeat(32)}`))).toBe(true);
});

it('is due on another version, or another hash where one was kept; never on the owner’s own phone', () => {
  expect(menuDue(shop().contract, onChain(1))).toBe(false);
  expect(menuDue(shop().contract, onChain(2))).toBe(true);
  expect(menuDue(shop({ menuHash: HASH.toLowerCase() as Hex }).contract, onChain(1))).toBe(false);
  expect(menuDue(shop({ menuHash: HASH.toLowerCase() as Hex }).contract, onChain(1, `0x${'bb'.repeat(32)}`))).toBe(true);
  expect(menuDue(shop({ menuVersion: undefined }).contract, onChain(1))).toBe(true);
  expect(menuDue(shop({ menuVersion: undefined }).contract, onChain(0))).toBe(false);
  expect(menuDue(shop({ role: 'owner' }).contract, onChain(2))).toBe(false);
});
