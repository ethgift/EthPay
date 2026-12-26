import { parseWebUrl } from '../siteUrl';
import {
  addRecent,
  cleanNote,
  DEFAULT_FAVORITES,
  defaultNote,
  DEFAULTS_VERSION,
  findFavorite,
  isLast,
  keptSiteOf,
  moveFavorite,
  mustStay,
  opensOutside,
  pageKey,
  parseBrowser,
  removeFavorite,
  saveFavorite,
  toUrl,
  type BrowserData,
} from '../bookmarks';

const empty: BrowserData = { favorites: [], recent: [] };
const link = (url: string, title = 't', at = 1) => ({ url, title, at });
/** The recent addresses, a long one by its start and length, so that a failure does not print megabytes. */
const shown = (d: BrowserData) => d.recent.map((r) => (r.url.length > 200 ? `${r.url.slice(0, 40)}… (${r.url.length})` : r.url));

describe('pageKey', () => {
  it('treats the front page with and without the slash as one page', () => {
    expect(pageKey('https://jpyc.co.jp')).toBe('https://jpyc.co.jp/');
    expect(pageKey('https://JPYC.co.jp/')).toBe('https://jpyc.co.jp/');
    expect(pageKey('https://jpyc.co.jp?lang=ja')).toBe('https://jpyc.co.jp/?lang=ja');
  });

  it('ignores the #fragment but not the path or the query', () => {
    expect(pageKey('https://a.example/x?y=1#top')).toBe('https://a.example/x?y=1');
    expect(pageKey('https://a.example/x')).not.toBe(pageKey('https://a.example/y'));
    expect(pageKey('https://a.example/x?y=1')).not.toBe(pageKey('https://a.example/x?y=2'));
  });
});

describe('bookmarks', () => {
  it('finds the built-in bookmark from the address the page really has', () => {
    const d = parseBrowser(null);
    expect(d.favorites).toEqual(DEFAULT_FAVORITES);
    expect(findFavorite(d, 'https://jpyc.co.jp/')?.title).toBe('JPYC');
    expect(findFavorite(d, 'https://jpyc.co.jp/#about')?.title).toBe('JPYC');
    expect(findFavorite(d, 'https://jpyc.co.jp/login')).toBeNull();
  });

  // The owner's decision D17, 2026-12-24 (until then: the page for requests and reports, in the app's own browser).
  it('gives a new phone EthPay\'s own site, its front page, as the last built-in bookmark', () => {
    const d = parseBrowser(null);
    expect(d.favorites.map((f) => f.title)).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay公式']);
    expect(findFavorite(d, 'https://ethpay.dev')?.title).toBe('EthPay公式');
    expect(findFavorite(d, 'https://ethpay.dev/#top')?.title).toBe('EthPay公式');
    expect(findFavorite(d, 'https://ethpay.dev/feedback/')).toBeNull();
  });

  it('opens that one, and no other, in the phone\'s browser', () => {
    expect(DEFAULT_FAVORITES.filter((f) => opensOutside(f.url)).map((f) => f.url)).toEqual(['https://ethpay.dev/']);
    for (const url of ['https://ethpay.dev/feedback/', 'https://ethpay.dev/en/', 'http://ethpay.dev/', 'https://www.ethpay.dev/', 'https://ethpay.dev.example/', 'https://my.example/']) {
      expect([url, opensOutside(url)]).toEqual([url, false]);
    }
  });

  // The owner, 2026-12-17: COINU, JPYC and EthPay's own card cannot be taken out, and EthPay's is always the last.
  // (Until then a saved list was kept as it was: the EthPay card was not forced on, nor back after it was removed.)
  it('always has COINU, JPYC and the EthPay card, the EthPay card last: a list kept without them gets them back', () => {
    const titles = (raw: string) => parseBrowser(raw).favorites.map((f) => f.title);
    const before = JSON.stringify({ favorites: [link('https://bitcoinu.org', 'COINU', 0), link('https://jpyc.co.jp', 'JPYC', 0)], recent: [] });
    expect(titles(before)).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay公式']);
    expect(titles(JSON.stringify({ favorites: [], recent: [], defaults: DEFAULTS_VERSION }))).toEqual(['COINU', 'JPYC', 'EthPay公式']);
    // One kept in another place, under another name: it keeps its name, and goes to the end.
    const moved = { favorites: [link('https://ethpay.dev/', '開発者へ', 3), link('https://my.example/', 'じぶんの', 5)], recent: [], defaults: DEFAULTS_VERSION };
    expect(parseBrowser(JSON.stringify(moved)).favorites).toEqual([
      DEFAULT_FAVORITES[0],
      DEFAULT_FAVORITES[1],
      link('https://my.example/', 'じぶんの', 5),
      link('https://ethpay.dev/', '開発者へ', 3),
    ]);
    // A list already so is read as it is.
    const d = parseBrowser(null);
    expect(parseBrowser(JSON.stringify(d))).toEqual(d);
  });

  it('does not take out the EthPay card, nor COINU or JPYC while it is the only page of its site; the others can go', () => {
    let d = saveFavorite(parseBrowser(null), link('https://my.example/', 'じぶんの'));
    for (const url of ['https://bitcoinu.org/', 'https://jpyc.co.jp#x', 'https://ethpay.dev/']) {
      expect([url, mustStay(d.favorites, url)]).toEqual([url, true]);
      expect(removeFavorite(d, url)).toBe(d);
    }
    for (const url of ['https://app.uniswap.org', 'https://app.aave.com', 'https://my.example/']) {
      expect([url, mustStay(d.favorites, url)]).toEqual([url, false]);
    }
    d = removeFavorite(removeFavorite(removeFavorite(d, 'https://app.uniswap.org'), 'https://app.aave.com/'), 'https://my.example');
    expect(d.favorites.map((f) => f.title)).toEqual(['COINU', 'JPYC', 'EthPay公式']);
  });
});

// The owner, 2026-12-17 (evening): COINU and JPYC are kept by the site, not by the page. "Bookmark COINU's マイページ,
// then take the front page out" must work; the last page of the site must not go.
describe('the kept sites: at least one page of each', () => {
  const titles = (d: BrowserData) => d.favorites.map((f) => f.title);
  const withMyPage = () => saveFavorite(parseBrowser(null), link('https://bitcoinu.org/mypage', 'マイページ'));

  it('reads a page of the same registrable domain over https as the kept site, and nothing else', () => {
    for (const url of ['https://bitcoinu.org', 'https://bitcoinu.org/mypage?tab=1#x', 'https://www.bitcoinu.org/', 'https://BITCOINU.org/']) {
      expect([url, keptSiteOf(url)]).toEqual([url, 'bitcoinu.org']);
    }
    for (const url of ['https://jpyc.co.jp/', 'https://ex.jpyc.co.jp/mypage', 'https://corporate.jpyc.co.jp']) {
      expect([url, keptSiteOf(url)]).toEqual([url, 'jpyc.co.jp']);
    }
    // Not the site: a look-alike, another domain, plain http, another port, a name before "@", EthPay's own.
    for (const url of [
      'https://bitcoinu.org.evil.example/',
      'https://evil-bitcoinu.org/',
      'https://jpyc.jp/',
      'https://jpyc.co.jp.example/',
      'http://bitcoinu.org/',
      'https://bitcoinu.org:8443/',
      'https://bitcoinu.org@evil.example/',
      'https://ethpay.dev/feedback/',
      'https://app.uniswap.org/',
    ]) {
      expect([url, keptSiteOf(url)]).toEqual([url, null]);
    }
  });

  it('lets the front page go when the マイページ of the same site is kept, and then keeps the マイページ', () => {
    let d = withMyPage();
    expect(titles(d)).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'マイページ', 'EthPay公式']);
    expect(mustStay(d.favorites, 'https://bitcoinu.org')).toBe(false);
    expect(mustStay(d.favorites, 'https://bitcoinu.org/mypage')).toBe(false);
    d = removeFavorite(d, 'https://bitcoinu.org/');
    expect(titles(d)).toEqual(['JPYC', 'Uniswap', 'Aave', 'マイページ', 'EthPay公式']);
    // The last page of the site now: refused, the list as it was.
    expect(mustStay(d.favorites, 'https://bitcoinu.org/mypage')).toBe(true);
    expect(removeFavorite(d, 'https://bitcoinu.org/mypage')).toBe(d);
    // JPYC's front page is still its site's only page; another site's page does not count for it.
    expect(removeFavorite(d, 'https://jpyc.co.jp')).toBe(d);
  });

  it('counts a page on a subdomain of the site (JPYC EX for JPYC), but not plain http or a look-alike', () => {
    const base = parseBrowser(null);
    for (const other of ['http://jpyc.co.jp/login', 'https://jpyc.co.jp.example/', 'https://jpyc.jp/']) {
      const d = saveFavorite(base, link(other, 'other'));
      expect([other, removeFavorite(d, 'https://jpyc.co.jp')]).toEqual([other, d]);
    }
    const ex = saveFavorite(base, link('https://ex.jpyc.co.jp/', 'JPYC EX'));
    const d = removeFavorite(ex, 'https://jpyc.co.jp');
    expect(titles(d)).toEqual(['COINU', 'Uniswap', 'Aave', 'JPYC EX', 'EthPay公式']);
    expect(removeFavorite(d, 'https://ex.jpyc.co.jp/')).toBe(d);
  });

  it('refuses the last one whichever page it is, and lets either of two go first', () => {
    let d = withMyPage();
    d = removeFavorite(d, 'https://bitcoinu.org/mypage');
    expect(titles(d)).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay公式']);
    expect(removeFavorite(d, 'https://bitcoinu.org')).toBe(d);
  });

  it('on the next start (an app update too) neither brings the front page back nor adds the site again', () => {
    const d = removeFavorite(withMyPage(), 'https://bitcoinu.org/');
    const again = parseBrowser(JSON.stringify(d));
    expect(titles(again)).toEqual(['JPYC', 'Uniswap', 'Aave', 'マイページ', 'EthPay公式']);
    expect(again.favorites.filter((f) => keptSiteOf(f.url) === 'bitcoinu.org')).toHaveLength(1);
    expect(parseBrowser(JSON.stringify(again))).toEqual(again);
    // A list from an older app that has never had the later set of built-in bookmarks: they are added, COINU is not.
    const older = parseBrowser(JSON.stringify({ favorites: d.favorites.filter((f) => !/uniswap|aave/.test(f.url)), recent: [], defaults: 1 }));
    expect(titles(older)).toEqual(['JPYC', 'マイページ', 'Uniswap', 'Aave', 'EthPay公式']);
  });

  it('brings back the built-in page of a site with no page left at all (a list written by hand, or by an older app)', () => {
    const none = parseBrowser(JSON.stringify({ favorites: [link('https://ex.jpyc.co.jp/', 'JPYC EX', 3)], recent: [], defaults: DEFAULTS_VERSION }));
    expect(titles(none)).toEqual(['COINU', 'JPYC EX', 'EthPay公式']);
    // Plain http is not the site: COINU's front page comes back beside it.
    const http = parseBrowser(JSON.stringify({ favorites: [link('http://bitcoinu.org/mypage', 'm', 3)], recent: [], defaults: DEFAULTS_VERSION }));
    expect(titles(http)).toEqual(['COINU', 'JPYC', 'm', 'EthPay公式']);
  });
});

describe('bookmarks, more', () => {
  it('puts a new page before the EthPay card, which stays last', () => {
    const d = saveFavorite(parseBrowser(null), link('https://my.example/', 'じぶんの'));
    expect(d.favorites.map((f) => f.title)).toEqual(['COINU', 'JPYC', 'Uniswap', 'Aave', 'じぶんの', 'EthPay公式']);
    expect(isLast('https://ethpay.dev/#top')).toBe(true);
    expect(isLast('https://ethpay.dev/feedback/')).toBe(false);
  });

  it('adds a page with the name given', () => {
    const d = saveFavorite(empty, link('https://a.example/swap', '  スワップ  '));
    expect(d.favorites).toEqual([{ url: 'https://a.example/swap', title: 'スワップ', at: 1 }]);
  });

  it('renames a page already kept, in its place', () => {
    let d = saveFavorite(empty, link('https://a.example/', 'A'));
    d = saveFavorite(d, link('https://b.example/', 'B'));
    d = saveFavorite(d, link('https://a.example', 'えー', 9));
    expect(d.favorites.map((f) => f.title)).toEqual(['えー', 'B']);
    expect(d.favorites[0].url).toBe('https://a.example/');
  });

  it('removes only that page', () => {
    let d = saveFavorite(empty, link('https://a.example/', 'A'));
    d = saveFavorite(d, link('https://a.example/pool', 'Pool'));
    d = removeFavorite(d, 'https://a.example#x');
    expect(d.favorites.map((f) => f.title)).toEqual(['Pool']);
  });
});

// The owner's list of 2026-12-17. A wrong or look-alike host here would send every new owner to it: the exact
// addresses are pinned, as checked against the projects' own sites (docs/BROWSER_HOME.md).
describe('the built-in bookmarks', () => {
  it('are exactly these pages, in this order', () => {
    expect(DEFAULT_FAVORITES.map((f) => [f.title, f.url])).toEqual([
      ['COINU', 'https://bitcoinu.org'],
      ['JPYC', 'https://jpyc.co.jp'],
      ['Uniswap', 'https://app.uniswap.org'],
      ['Aave', 'https://app.aave.com'],
      ['EthPay公式', 'https://ethpay.dev/'],
    ]);
  });

  it('are on these hosts and registrable domains, over https, on the default port', () => {
    const sites = DEFAULT_FAVORITES.map((f) => {
      const p = parseWebUrl(f.url);
      if (!p.ok) throw new Error(f.url);
      return [new URL(f.url).protocol, new URL(f.url).hostname, p.url.registrable, p.url.port];
    });
    expect(sites).toEqual([
      ['https:', 'bitcoinu.org', 'bitcoinu.org', null],
      ['https:', 'jpyc.co.jp', 'jpyc.co.jp', null],
      ['https:', 'app.uniswap.org', 'uniswap.org', null],
      ['https:', 'app.aave.com', 'aave.com', null],
      ['https:', 'ethpay.dev', 'ethpay.dev', null],
    ]);
  });

  it('carry no referral code, affiliate parameter, user name or fragment: a plain address only', () => {
    for (const f of DEFAULT_FAVORITES) {
      const u = new URL(f.url);
      expect([f.url, u.search, u.hash, u.username, u.password]).toEqual([f.url, '', '', '', '']);
      expect(f.url).toMatch(/^[\x21-\x7e]+$/);
      expect(f.url).not.toMatch(/ref|utm_|aff|partner|campaign/i);
    }
    // Front pages, all of them.
    expect(DEFAULT_FAVORITES.filter((f) => new URL(f.url).pathname !== '/')).toEqual([]);
  });

  it('have no description of their own: the app describes each, in the owner\'s words', () => {
    expect(DEFAULT_FAVORITES.every((f) => f.note === undefined)).toBe(true);
    expect(DEFAULT_FAVORITES.map((f) => defaultNote(f.url))).toEqual([
      'デジタルゴールドをマイニング',
      'JPYCの発行/償還',
      'トークンの交換（売買）',
      'トークンのレンディング（貸し借り）',
      '外部ブラウザで開きます',
    ]);
  });

  it('describe the page itself only: not another page of the site, a subdomain, or a look-alike', () => {
    expect(defaultNote('https://app.uniswap.org/')).toBe('トークンの交換（売買）');
    expect(defaultNote('https://APP.uniswap.org/#/swap')).toBe('トークンの交換（売買）');
    for (const url of [
      'https://app.uniswap.org/swap',
      'https://app.uniswap.org/?ref=x',
      'https://uniswap.org/',
      'https://app.uniswap.org.example/',
      'https://app-uniswap.org/',
      'http://app.uniswap.org/',
      'https://app.aave.com:8443/',
      'https://aave.com/',
      'https://ethpay.dev/feedback/',
    ]) {
      expect([url, defaultNote(url)]).toEqual([url, null]);
    }
  });
});

describe('the built-in bookmarks on a phone that already has a list', () => {
  const old = (favorites: unknown[], more: object = {}) => JSON.stringify({ favorites, recent: [], ...more });
  const titles = (d: BrowserData) => d.favorites.map((f) => f.title);

  it('adds Uniswap and Aave once, at the end, and remembers that it did', () => {
    const d = parseBrowser(old([link('https://jpyc.co.jp', 'JPYC', 0), link('https://my.example/', 'じぶんの', 5)]));
    // (COINU and the EthPay card, missing from this list, come back too: they cannot be taken out.)
    expect(titles(d)).toEqual(['COINU', 'JPYC', 'じぶんの', 'Uniswap', 'Aave', 'EthPay公式']);
    expect(d.defaults).toBe(DEFAULTS_VERSION);
    expect(d.favorites.slice(3, 5)).toEqual(DEFAULT_FAVORITES.filter((f) => /uniswap|aave/.test(f.url)));
    // Read again as it was written: nothing more.
    expect(parseBrowser(JSON.stringify(d))).toEqual(d);
  });

  // D17: the app no longer leads to the page for requests and reports (docs/store/STORE_DECLARATIONS.md).
  it('takes the page for requests and reports out once, whatever it was called, and leaves one kept of it later', () => {
    const before = old([link('https://ethpay.dev/feedback/', '開発者へ', 3), link('https://my.example/', 'じぶんの', 5)], { defaults: 2 });
    const d = parseBrowser(before);
    expect(d.favorites.map((f) => [f.title, f.url])).toEqual([
      ['COINU', 'https://bitcoinu.org'],
      ['JPYC', 'https://jpyc.co.jp'],
      ['じぶんの', 'https://my.example/'],
      ['EthPay公式', 'https://ethpay.dev/'],
    ]);
    expect(d.defaults).toBe(DEFAULTS_VERSION);
    const kept = saveFavorite(d, link('https://ethpay.dev/feedback/', 'フォーム', 9));
    expect(titles(kept)).toEqual(['COINU', 'JPYC', 'じぶんの', 'フォーム', 'EthPay公式']);
    expect(parseBrowser(JSON.stringify(kept))).toEqual(kept);
  });

  it('never brings back one its owner took out afterwards', () => {
    const d = removeFavorite(parseBrowser(old([])), 'https://app.uniswap.org/');
    expect(titles(d)).toEqual(['COINU', 'JPYC', 'Aave', 'EthPay公式']);
    expect(titles(parseBrowser(JSON.stringify(d)))).toEqual(['COINU', 'JPYC', 'Aave', 'EthPay公式']);
    const none = removeFavorite(d, 'https://app.aave.com');
    expect(titles(parseBrowser(JSON.stringify(none)))).toEqual(['COINU', 'JPYC', 'EthPay公式']);
  });

  it('does not add a site its owner already bookmarked, whatever the page or the name', () => {
    const d = parseBrowser(old([link('https://app.uniswap.org/swap', 'スワップ', 3)]));
    expect(titles(d)).toEqual(['COINU', 'JPYC', 'スワップ', 'Aave', 'EthPay公式']);
    // Another host of the same project is another site: the built-in one is still added.
    expect(titles(parseBrowser(old([link('https://uniswap.org/', 'U', 3)])))).toEqual(['COINU', 'JPYC', 'U', 'Uniswap', 'Aave', 'EthPay公式']);
  });

  it('reads a count that is no count as the first set, and a later one as it is', () => {
    const all = ['COINU', 'JPYC', 'Uniswap', 'Aave', 'EthPay公式'];
    for (const defaults of ['2', null, -1, 0, NaN]) expect(titles(parseBrowser(old([], { defaults })))).toEqual(all);
    expect(titles(parseBrowser(old([], { defaults: 2 })))).toEqual(['COINU', 'JPYC', 'EthPay公式']);
    const later = parseBrowser(old([], { defaults: 7 }));
    expect([titles(later), later.defaults]).toEqual([['COINU', 'JPYC', 'EthPay公式'], 7]);
  });
});

describe('a bookmark\'s description', () => {
  it('is kept with the bookmark as typed, one line, at most 60 characters', () => {
    const d = saveFavorite(empty, { ...link('https://a.example/', 'A'), note: '  よく使う\n取引所  ' });
    expect(d.favorites).toEqual([{ url: 'https://a.example/', title: 'A', at: 1, note: 'よく使う 取引所' }]);
    expect(cleanNote('あ'.repeat(100))).toBe('あ'.repeat(60));
    expect(Array.from(cleanNote('😀'.repeat(100)))).toHaveLength(60);
  });

  it('keeps no control or direction-turning character', () => {
    expect(cleanNote('a\u202eb\u0000c\u200bd\u2066e\ufefff')).toBe('a b c d e f');
    expect(cleanNote(' \t\n ')).toBe('');
  });

  it('changes with the name, in the bookmark\'s place; saved without one, the app describes the bookmark again', () => {
    let d = saveFavorite(empty, { ...link('https://a.example/', 'A'), note: 'はじめ' });
    d = saveFavorite(d, link('https://b.example/', 'B'));
    d = saveFavorite(d, { ...link('https://a.example', 'えー', 9), note: 'つぎ' });
    expect(d.favorites).toEqual([
      { url: 'https://a.example/', title: 'えー', at: 1, note: 'つぎ' },
      { url: 'https://b.example/', title: 'B', at: 1 },
    ]);
    d = saveFavorite(d, link('https://a.example/', 'えー'));
    expect(d.favorites[0]).toEqual({ url: 'https://a.example/', title: 'えー', at: 1 });
    expect('note' in d.favorites[0]).toBe(false);
  });

  it('can be cleared: an empty one is kept as empty (the site\'s domain is shown, not the app\'s words)', () => {
    const d = saveFavorite(parseBrowser(null), { ...link('https://jpyc.co.jp', 'JPYC', 0), note: '' });
    expect(findFavorite(d, 'https://jpyc.co.jp/')?.note).toBe('');
    expect(findFavorite(parseBrowser(JSON.stringify(d)), 'https://jpyc.co.jp/')?.note).toBe('');
  });

  it('is read back cleaned, and a description that is no text is dropped', () => {
    const raw = JSON.stringify({
      favorites: [
        { url: 'https://a.example/', title: 'A', at: 1, note: `x\u202e${'y'.repeat(200)}` },
        { url: 'https://b.example/', title: 'B', at: 1, note: 7 },
        { url: 'https://c.example/', title: 'C', at: 1 },
      ],
      recent: [],
      defaults: DEFAULTS_VERSION,
    });
    const [a, b, c] = parseBrowser(raw).favorites.filter((f) => f.url.includes('.example'));
    expect(a.note).toBe(`x ${'y'.repeat(58)}`);
    expect('note' in b).toBe(false);
    expect('note' in c).toBe(false);
  });
});

describe('moveFavorite', () => {
  const three = ['A', 'B', 'C'].reduce((d, n) => saveFavorite(d, link(`https://${n.toLowerCase()}.example/`, n)), empty);
  const names = (d: BrowserData) => d.favorites.map((f) => f.title).join('');

  it('puts a bookmark at another place, the others closing up round it', () => {
    expect(names(moveFavorite(three, 'https://a.example/', 2))).toBe('BCA');
    expect(names(moveFavorite(three, 'https://c.example', 0))).toBe('CAB');
    expect(names(moveFavorite(three, 'https://a.example/#x', 1))).toBe('BAC');
  });

  it('keeps to the row: a place past either end is the end', () => {
    expect(names(moveFavorite(three, 'https://b.example/', 99))).toBe('ACB');
    expect(names(moveFavorite(three, 'https://b.example/', -3))).toBe('BAC');
  });

  it('changes nothing for the same place or a page that is not kept', () => {
    expect(moveFavorite(three, 'https://b.example/', 1)).toBe(three);
    expect(moveFavorite(three, 'https://z.example/', 0)).toBe(three);
  });

  // The owner, 2026-12-17.
  it('never moves the EthPay card, and puts nothing behind it', () => {
    const d = parseBrowser(null);
    for (const to of [0, 2, 99]) expect(moveFavorite(d, 'https://ethpay.dev/', to)).toBe(d);
    const end = (url: string, to: number) => moveFavorite(d, url, to).favorites.map((f) => f.title).join(' ');
    expect(end('https://bitcoinu.org', 4)).toBe('JPYC Uniswap Aave COINU EthPay公式');
    expect(end('https://bitcoinu.org', 99)).toBe('JPYC Uniswap Aave COINU EthPay公式');
    expect(end('https://app.aave.com', 0)).toBe('Aave COINU JPYC Uniswap EthPay公式');
    expect(moveFavorite(d, 'https://app.aave.com', 4)).toBe(d);
  });
});

describe('addRecent', () => {
  it('keeps one line per site, newest first, as its front page (D118)', () => {
    let d = addRecent(empty, link('https://a.example/one'));
    d = addRecent(d, link('https://b.example/'));
    d = addRecent(d, link('https://a.example/two?session=abc#token=xyz'));
    expect(d.recent.map((r) => r.url)).toEqual(['https://a.example/', 'https://b.example/']);
  });

  it('keeps no page, query or fragment of a site, a sign-in token among them (D118, audit A2-L28)', () => {
    const d = addRecent(empty, link('https://app.example:8443/callback?code=secret#id_token=abc'));
    expect(d.recent[0]).toEqual(link('https://app.example:8443/'));
    expect(JSON.stringify(d)).not.toMatch(/secret|abc|callback/);
  });

  it('counts another subdomain as another site', () => {
    let d = addRecent(empty, link('https://jpyc.co.jp/'));
    d = addRecent(d, link('https://ex.jpyc.co.jp/'));
    expect(d.recent).toHaveLength(2);
  });

  it('keeps at most twenty', () => {
    let d = empty;
    for (let i = 0; i < 30; i++) d = addRecent(d, link(`https://s${i}.example/`));
    expect(d.recent).toHaveLength(20);
    expect(d.recent[0].url).toBe('https://s29.example/');
  });

  // Audit A2-L28: a site could leave twenty addresses of 2 MiB here, all written again at every page load.
  it('keeps an over-long address as its site\'s front page', () => {
    const d = addRecent(empty, link(`https://evil.example/#${'a'.repeat(100_000)}`));
    expect(shown(d)).toEqual(['https://evil.example/']);
    expect(addRecent(d, link(`https://evil.example:8443/x?${'b'.repeat(100_000)}`)).recent[0].url).toBe('https://evil.example:8443/');
  });

  it('keeps an address of any length as its front page (kept whole up to 8,192 characters before D118)', () => {
    const head = 'https://a.example/x?q=';
    const of = (n: number) => head + 'y'.repeat(n - head.length);
    expect(addRecent(empty, link(of(2_048))).recent[0].url).toBe('https://a.example/');
    expect(addRecent(empty, link(of(8_192))).recent[0].url).toBe('https://a.example/');
    expect(shown(addRecent(empty, link(of(8_193))))).toEqual(['https://a.example/']);
  });

  it('leaves the list as it was for an over-long address with no site', () => {
    const d = addRecent(empty, link('https://a.example/'));
    // A "\" before ? or # (core/browser/siteUrl refuses it), and a host that alone is over-long (no real one is).
    expect(shown(addRecent(d, link(`https://evil.example\\${'a'.repeat(100_000)}`)))).toEqual(['https://a.example/']);
    expect(shown(addRecent(d, link(`https://${'a.'.repeat(5_000)}example/`)))).toEqual(['https://a.example/']);
  });
});

describe('parseBrowser', () => {
  it('reads a list kept before D118 back as front pages: no page, query or fragment stays', () => {
    const raw = JSON.stringify({
      favorites: [],
      recent: [link('https://a.example/login?token=secret', 'a.example'), link('https://b.example/x#y', 'b.example'), link('https://a.example/', 'a.example')],
    });
    const d = parseBrowser(raw);
    expect(d.recent).toEqual([link('https://a.example/', 'a.example'), link('https://b.example/', 'b.example')]);
    expect(JSON.stringify(d)).not.toContain('secret');
  });

  it('reads an over-long recent address back as its site\'s front page, so the next write is small (audit A2-L28)', () => {
    const swollen = `https://s1.evil.example/#${'a'.repeat(2 * 1024 * 1024 - 32)}`;
    const raw = JSON.stringify({
      favorites: DEFAULT_FAVORITES,
      recent: [link(swollen, 's1.evil.example'), link(`https://evil.example\\${'a'.repeat(10_000)}`), link('https://a.example/two', 'a.example')],
    });
    const d = parseBrowser(raw);
    expect(shown(d)).toEqual(['https://s1.evil.example/', 'https://a.example/']);
    expect(d.recent[0]).toEqual(link('https://s1.evil.example/', 's1.evil.example'));
    expect(d.favorites).toEqual(DEFAULT_FAVORITES);
    expect(JSON.stringify(d).length).toBeLessThan(1_000);
  });
});

describe('toUrl', () => {
  it('opens addresses as they are and searches for anything else', () => {
    expect(toUrl('jpyc.co.jp')).toBe('https://jpyc.co.jp');
    expect(toUrl('https://a.example/x')).toBe('https://a.example/x');
    expect(toUrl('コイヌ とは')).toBe(`https://www.google.com/search?q=${encodeURIComponent('コイヌ とは')}`);
    expect(toUrl('   ')).toBeNull();
  });
});
