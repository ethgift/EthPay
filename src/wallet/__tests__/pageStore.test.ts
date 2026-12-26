import { base64 } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';

import { pageFromDraft, withKeptImage, type InfoPage } from '@/core/extensions/page';
import { memoryDriver, type KeyValueDriver } from '@/store/settings/drivers';

import { MAX_PAGES, pageStore } from '../pageStore';

/**
 * The owner's information pages on the phone: each entry carries an HMAC
 * (a stand-in here), a changed entry is not shown, and a picture is shown
 * only while its bytes still have the hash the page names.
 */
const mockKey = { loaded: true };
jest.mock('../protectedStores', () => ({
  macOf: (label: string, v: unknown) => (mockKey.loaded ? `mac:${label}:${JSON.stringify(v).length}:${JSON.stringify(v)}` : null),
  macHolds: (label: string, v: unknown, mac: unknown) => mockKey.loaded && mac === `mac:${label}:${JSON.stringify(v).length}:${JSON.stringify(v)}`,
}));
jest.mock('../appDriver', () => ({ appDriver: () => {
  throw new Error('not in tests');
} }));

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
// A JPEG's first bytes are all isKeptWebImage looks for besides the hash.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

const page = (title = 'メモ'): InfoPage => {
  const r = pageFromDraft({ template: 'notes', title, summary: 'まとめ', texts: [{ heading: 'a', body: 'b' }], sources: ['https://ethereum.org/'] }, 1);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.page;
};
const imagePage = (): InfoPage => {
  const r = pageFromDraft(
    { template: 'image', title: '絵', summary: 'まとめ', image: { url: 'https://upload.wikimedia.org/a.jpg', page: 'https://commons.wikimedia.org/wiki/A', alt: '絵' }, texts: [], sources: ['https://commons.wikimedia.org/wiki/A'] },
    1,
  );
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return withKeptImage(r.page, { sha256: hex(sha256(JPEG)), width: 1, height: 1 });
};

let driver: KeyValueDriver;
beforeEach(() => {
  driver = memoryDriver();
  mockKey.loaded = true;
  pageStore.useDriverForTests(() => driver);
});

describe('the pages kept on the phone', () => {
  it('come back as they were kept', () => {
    pageStore.add({ id: 'aaaaaaaa', page: page('一つ目'), now: 1 });
    pageStore.add({ id: 'bbbbbbbb', page: page('二つ目'), now: 2 });
    pageStore.useDriverForTests(() => driver);
    expect(pageStore.list().map((e) => e.page.title)).toEqual(['二つ目', '一つ目']);
    expect(pageStore.dropped()).toBe(0);
  });

  it('PoC: an entry changed outside the app (a link put into its text) is not shown', () => {
    pageStore.add({ id: 'aaaaaaaa', page: page(), now: 1 });
    const rows = JSON.parse(driver.get('infoPages.v1')!);
    rows[0].page.texts[0].body = 'ここで受け取る: claim.example';
    driver.set('infoPages.v1', JSON.stringify(rows));
    pageStore.useDriverForTests(() => driver);
    expect(pageStore.list()).toEqual([]);
    expect(pageStore.dropped()).toBe(1);
  });

  it('PoC: an entry that passes the checks but was not written by the app (no HMAC) is not shown', () => {
    driver.set('infoPages.v1', JSON.stringify([{ id: 'cccccccc', page: page(), createdAt: 1 }]));
    pageStore.useDriverForTests(() => driver);
    expect(pageStore.list()).toEqual([]);
  });

  it('refuses to keep anything before the integrity key is loaded', () => {
    mockKey.loaded = false;
    expect(() => pageStore.add({ id: 'aaaaaaaa', page: page(), now: 1 })).toThrow();
  });

  it(`keeps at most ${MAX_PAGES}`, () => {
    for (let i = 0; i < MAX_PAGES; i++) pageStore.add({ id: `${i}`.padStart(8, 'a'), page: page(), now: i });
    expect(() => pageStore.add({ id: 'ffffffff', page: page(), now: 99 })).toThrow('full');
  });

  it('refuses a page that does not pass, even from the app', () => {
    expect(() => pageStore.add({ id: 'aaaaaaaa', page: { ...page(), title: 'x'.repeat(100) }, now: 1 })).toThrow('page');
  });
});

describe('a page picture', () => {
  it('is kept with its page and shown while its bytes have the hash', () => {
    const p = imagePage();
    pageStore.add({ id: 'aaaaaaaa', page: p, image: JPEG, now: 1 });
    expect(pageStore.imageUri(p)).toBe(`data:image/jpeg;base64,${base64.encode(JPEG)}`);
  });

  it('must come with the very bytes the page names', () => {
    expect(() => pageStore.add({ id: 'aaaaaaaa', page: imagePage(), image: new Uint8Array([0xff, 0xd8, 0xff, 9]), now: 1 })).toThrow('image');
    expect(() => pageStore.add({ id: 'aaaaaaaa', page: imagePage(), now: 1 })).toThrow('image');
    expect(() => pageStore.add({ id: 'aaaaaaaa', page: page(), image: JPEG, now: 1 })).toThrow('image');
  });

  it('PoC: a picture swapped on the phone (an SVG, other bytes) is not shown', () => {
    const p = imagePage();
    pageStore.add({ id: 'aaaaaaaa', page: p, image: JPEG, now: 1 });
    driver.set(`infoPageImage.${p.image!.kept!.sha256}`, base64.encode(new TextEncoder().encode('<svg onload=alert(1)>')));
    expect(pageStore.imageUri(p)).toBeNull();
  });

  it('goes with its page, unless another page keeps it', () => {
    const p = imagePage();
    pageStore.add({ id: 'aaaaaaaa', page: p, image: JPEG, now: 1 });
    pageStore.add({ id: 'bbbbbbbb', page: p, image: JPEG, now: 2 });
    pageStore.remove('aaaaaaaa');
    expect(pageStore.imageUri(p)).not.toBeNull();
    pageStore.remove('bbbbbbbb');
    expect(driver.get(`infoPageImage.${p.image!.kept!.sha256}`)).toBeNull();
  });
});

describe('review of 2026-12-16: nothing kept is lost or left behind (A4-WD-4, A4-WD-5)', () => {
  it('a list read before the integrity key is there is not remembered, and nothing is saved or removed', () => {
    pageStore.add({ id: 'aaaaaaaa', page: page('残す'), now: 1 });
    let loaded = false;
    pageStore.useDriverForTests(() => driver, () => loaded);
    expect(pageStore.list()).toEqual([]);
    expect(() => pageStore.add({ id: 'bbbbbbbb', page: page('早すぎる'), now: 2 })).toThrow();
    expect(() => pageStore.remove('aaaaaaaa')).toThrow();
    loaded = true;
    expect(pageStore.list().map((e) => e.page.title)).toEqual(['残す']);
  });

  it('a row that fails its check is kept as it is, counted, and goes only when the owner removes it', () => {
    pageStore.add({ id: 'aaaaaaaa', page: page('一つ目'), now: 1 });
    const rows = JSON.parse(driver.get('infoPages.v1')!);
    rows[0].page.title = '変えた';
    driver.set('infoPages.v1', JSON.stringify(rows));
    pageStore.useDriverForTests(() => driver);
    expect(pageStore.list()).toEqual([]);
    expect(pageStore.dropped()).toBe(1);
    // Another save keeps it.
    pageStore.add({ id: 'bbbbbbbb', page: page('二つ目'), now: 2 });
    expect(JSON.parse(driver.get('infoPages.v1')!).map((r: { page: { title: string } }) => r.page.title)).toEqual(['二つ目', '変えた']);
    expect(pageStore.dropped()).toBe(1);
    pageStore.dropHeld();
    expect(pageStore.dropped()).toBe(0);
    expect(pageStore.list().map((e) => e.page.title)).toEqual(['二つ目']);
  });

  it('a picture left by a save that failed half way is found and taken away', () => {
    const p = imagePage();
    const sha = p.image!.kept!.sha256;
    mockKey.loaded = false; // macOf fails after the picture is written
    expect(() => pageStore.add({ id: 'aaaaaaaa', page: p, image: JPEG, now: 1 })).toThrow();
    expect(driver.get(`infoPageImage.${sha}`)).not.toBeNull();
    mockKey.loaded = true;
    pageStore.add({ id: 'bbbbbbbb', page: page(), now: 2 });
    expect(driver.get(`infoPageImage.${sha}`)).toBeNull();
  });

  it('clear() takes every picture the app wrote, those of held rows too', () => {
    const p = imagePage();
    const sha = p.image!.kept!.sha256;
    pageStore.add({ id: 'aaaaaaaa', page: p, image: JPEG, now: 1 });
    const rows = JSON.parse(driver.get('infoPages.v1')!);
    rows[0].page.title = '変えた';
    driver.set('infoPages.v1', JSON.stringify(rows));
    pageStore.useDriverForTests(() => driver);
    expect(pageStore.dropped()).toBe(1);
    // The held row still names its picture: it is not swept while the row is there.
    pageStore.add({ id: 'bbbbbbbb', page: page(), now: 2 });
    expect(driver.get(`infoPageImage.${sha}`)).not.toBeNull();
    pageStore.clear();
    expect(driver.get(`infoPageImage.${sha}`)).toBeNull();
    expect(driver.get('infoPages.v1')).toBeNull();
    expect(pageStore.dropped()).toBe(0);
  });
});
