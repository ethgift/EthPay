import { sha256 } from '@noble/hashes/sha2.js';

import { pageFromDraft, withKeptImage, type InfoPage } from '@/core/extensions/page';
import { memoryDriver, type KeyValueDriver } from '@/store/settings/drivers';

import { pageStore } from '@/wallet/pageStore';

/**
 * Review of the fixes, C5-3 (turned round): before the fix, since fd761bc, remove() and sweep() delete only pictures named in the new index (infoPageImages.v1); remove()
 * no longer deletes the removed row's own picture by its hash as before. A picture the index does not name stays for
 * good: every picture written before the index existed (a build before fd761bc), and every picture of the moment the
 * index cannot be read (index() gives [], and the next sweep() writes that empty list back, forgetting all of them).
 */
const mockKey = { loaded: true };
jest.mock('@/wallet/protectedStores', () => ({
  macOf: (label: string, v: unknown) => (mockKey.loaded ? `mac:${label}:${JSON.stringify(v)}` : null),
  macHolds: (label: string, v: unknown, mac: unknown) => mockKey.loaded && mac === `mac:${label}:${JSON.stringify(v)}`,
  integrityLoaded: () => mockKey.loaded,
}));
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => {
    throw new Error('not in tests');
  },
}));

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, 0xff, 0xd9]);
const withImage = (n: number): InfoPage => {
  const r = pageFromDraft(
    { template: 'image', title: `絵${n}`, summary: 'まとめ', image: { url: 'https://upload.wikimedia.org/a.jpg', page: 'https://commons.wikimedia.org/wiki/A', alt: '絵' }, texts: [], sources: ['https://commons.wikimedia.org/wiki/A'] },
    1,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return withKeptImage(r.page, { sha256: hex(sha256(jpeg(n))), width: 1, height: 1 });
};
const imgKey = (n: number) => `infoPageImage.${hex(sha256(jpeg(n)))}`;

let driver: KeyValueDriver;
beforeEach(() => {
  driver = memoryDriver();
  mockKey.loaded = true;
  pageStore.useDriverForTests(() => driver, () => mockKey.loaded);
});

describe('pictures the index did not name are deleted with their pages (review of the fixes, C5-3)', () => {
  it('a page saved before the index existed: removing it takes its picture', () => {
    pageStore.add({ id: 'aaaaaaaa', page: withImage(1), image: jpeg(1), now: 1 });
    driver.delete('infoPageImages.v1');
    pageStore.useDriverForTests(() => driver, () => true);
    expect(pageStore.list()).toHaveLength(1);
    pageStore.remove('aaaaaaaa');
    expect(driver.get(imgKey(1))).toBeNull();
  });

  it('an index that cannot be read is rebuilt from the rows', () => {
    pageStore.add({ id: 'aaaaaaaa', page: withImage(1), image: jpeg(1), now: 1 });
    pageStore.add({ id: 'bbbbbbbb', page: withImage(2), image: jpeg(2), now: 2 });
    driver.set('infoPageImages.v1', '{oops');
    pageStore.useDriverForTests(() => driver, () => true);
    pageStore.add({ id: 'cccccccc', page: withImage(3), image: jpeg(3), now: 3 });
    pageStore.remove('aaaaaaaa');
    pageStore.remove('bbbbbbbb');
    expect(driver.get(imgKey(1))).toBeNull();
    expect(driver.get(imgKey(2))).toBeNull();
    expect(driver.get(imgKey(3))).not.toBeNull();
  });

  it('a held row removed with dropHeld takes its picture, also one the index does not name', () => {
    pageStore.add({ id: 'aaaaaaaa', page: withImage(1), image: jpeg(1), now: 1 });
    const rows = JSON.parse(driver.get('infoPages.v1')!);
    rows[0].mac = 'changed';
    driver.set('infoPages.v1', JSON.stringify(rows));
    driver.delete('infoPageImages.v1');
    pageStore.useDriverForTests(() => driver, () => true);
    expect(pageStore.dropped()).toBe(1);
    pageStore.dropHeld();
    expect(driver.get(imgKey(1))).toBeNull();
  });
});
