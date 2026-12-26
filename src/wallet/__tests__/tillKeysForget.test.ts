import { secureStorage } from '@/core/vault/secureStorage';

import { adoptTillKey, deleteTillKey, ensureTillKey, forgetTillKeys, OPENING_TILL, PENDING_TILL, replaceTillKey } from '../tillKeys';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

const items = () => Object.keys((secureStorage as unknown as { dump(): Record<string, string> }).dump()).sort();
const list = async () => JSON.parse((await secureStorage.get('shopTills.v1')) ?? 'null') as unknown;

beforeEach(async () => {
  for (const k of items()) await secureStorage.delete(k);
});

// Audit A2-L50: the Keychain cannot list its items, and on iOS they outlive the app. The shops this phone has a till
// key for are kept on a list, so that a new install can erase every till key an earlier install left.
it('a new install erases every till key of this phone, the waiting ones and the list', async () => {
  // Made at the same moment: the list is written one at a time, so neither is lost.
  await Promise.all([ensureTillKey('aaaa000000000001'), ensureTillKey('bbbb000000000002')]);
  await replaceTillKey(PENDING_TILL);
  await ensureTillKey(OPENING_TILL);
  await adoptTillKey(OPENING_TILL, 'cccc000000000003');
  await ensureTillKey(OPENING_TILL);
  expect((await list()) as string[]).toEqual(expect.arrayContaining(['aaaa000000000001', 'bbbb000000000002', 'cccc000000000003']));
  expect(((await list()) as string[]).length).toBe(3);
  expect(items()).toEqual([
    'shopTill.aaaa000000000001',
    'shopTill.bbbb000000000002',
    'shopTill.cccc000000000003',
    'shopTill.opening',
    'shopTill.pending',
    'shopTills.v1',
  ]);

  await forgetTillKeys();
  expect(items()).toEqual([]);
});

it("a shop's key deleted is taken off the list", async () => {
  await ensureTillKey('aaaa000000000001');
  await ensureTillKey('bbbb000000000002');
  await deleteTillKey('aaaa000000000001');
  expect(await list()).toEqual(['bbbb000000000002']);
  expect(items()).toEqual(['shopTill.bbbb000000000002', 'shopTills.v1']);
});

it('a list with entries that are not shop ids, or no list at all, still lets the erasing finish', async () => {
  await secureStorage.set('shopTill.dddd000000000004', 'placeholder-not-a-key');
  await secureStorage.set('shopTills.v1', JSON.stringify(['dddd000000000004', 5, 'not an id', 'x'.repeat(65), {}]));
  await forgetTillKeys();
  expect(items()).toEqual([]);
  await secureStorage.set('shopTill.pending', 'placeholder-not-a-key');
  await secureStorage.set('shopTills.v1', '{not json');
  await forgetTillKeys();
  expect(items()).toEqual([]);
});
