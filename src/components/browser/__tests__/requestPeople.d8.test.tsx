/**
 * Another account of this same wallet that a request pays (the review of the owner's decision D8 of 2026-12-24): the
 * sheet says that it is the owner's, and by which name, where it said 「受け取り先があなたではありません」. It stays red, and
 * is asked about after the swipe, as before.
 */
import { getAddress, type Address } from 'viem';

import { bodyOf, drawn, f, ME, multi, POOL, read, seen, SERVICE, THIEF, twice, USDC } from '@/test/drawRequest';
import { has, nobodySays, sources } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

const RED = 'スワイプで許可する';
const M = 10n ** 6n;
// A public development address, no real funds.
const SECOND = getAddress('0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65');
const mine = sources as { own: { address: Address; name: string }[] };
const pay = (to: Address, usdc = 5n) => f('withdraw', USDC, usdc * M, to);

beforeEach(() => {
  Object.assign(has, nobodySays());
  mine.own = [{ address: ME, name: 'Main' }, { address: SECOND, name: 'サブ' }];
});
afterEach(() => void (mine.own = []));

it('it is said to be the owner’s, by its name, and whole; red as before', async () => {
  const x = await drawn(read(POOL, pay(SECOND)), true, seen());
  const said = bodyOf(x.closed);
  expect(said).toEqual(['このサイトの操作を実行しますか？', '受け取り先', 'サブ', '0x15d3 4AAf 5426 7DB7 D7c3', '6783 9AAf 71A0 0a2C 6A65', '受け取り先は、あなたの別のアカウントです。', '出ていく量：5 USDC', RED]);
  for (const all of [x.closed, x.open]) expect(twice(all)).toEqual([]);
});
it('also where all of several are; not where one of them is somebody else’s', async () => {
  const both = bodyOf((await drawn(read(SERVICE, multi(pay(SECOND), pay(SECOND, 7n))), true, seen())).closed).join('\n');
  expect(both).toContain('受け取り先は、あなたの別のアカウントです。');
  const one = bodyOf((await drawn(read(SERVICE, multi(pay(SECOND), pay(THIEF, 7n))), true, seen())).closed).join('\n');
  expect(one).toContain('受け取り先があなたではない操作です。2 人が受け取ります。');
  expect(one).not.toContain('あなたの別のアカウントです');
  // The name stands with its address all the same.
  expect(one).toContain('受け取り先\nサブ\n0x15d3');
});
