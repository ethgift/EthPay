/** What a page says about itself: read in a fake page, then checked and trimmed before it is kept. */
import { speaksAsWallet } from '@/core/provider/siteNotify';

import { cleanName, META_SCRIPT, nameHead, parsePageMeta, pickSiteName, tabName, type PageMeta } from '../siteMeta';

// The real check, watched: what cleanName hands it (audit A2-L27).
jest.mock('@/core/provider/siteNotify', () => {
  const actual = jest.requireActual('@/core/provider/siteNotify');
  return { ...actual, speaksAsWallet: jest.fn(actual.speaksAsWallet) };
});
const wallet = speaksAsWallet as jest.Mock;

/** `raw`, when given, gets each message as the page sent it. */
function runInPage(doc: { title?: string; metas?: Record<string, string>; links?: { href: string; rel: string; sizes?: string; type?: string }[] }, raw: string[] = []) {
  const posted: unknown[] = [];
  const document = {
    title: doc.title ?? '',
    querySelector: (sel: string) => {
      const content = doc.metas?.[sel];
      return content === undefined ? null : { content };
    },
    querySelectorAll: () => (doc.links ?? []).map((l) => ({ href: l.href, rel: l.rel, type: l.type ?? '', getAttribute: (n: string) => (n === 'sizes' ? (l.sizes ?? null) : null) })),
  };
  const window = {
    ReactNativeWebView: {
      postMessage: (m: string) => {
        raw.push(m);
        posted.push(JSON.parse(m));
      },
    },
  };
  new Function('window', 'document', META_SCRIPT)(window, document);
  return posted;
}

describe('META_SCRIPT', () => {
  it("posts the site's name, the title and the icon links", () => {
    const [msg] = runInPage({
      title: 'JPYC EX',
      metas: { 'meta[property="og:site_name"]': 'JPYC EX' },
      links: [{ href: 'https://jpyc.co.jp/favicon.ico', rel: 'icon' }],
    });
    expect(parsePageMeta(msg)).toEqual({
      siteName: 'JPYC EX',
      title: 'JPYC EX',
      icons: [{ href: 'https://jpyc.co.jp/favicon.ico', rel: 'icon', sizes: '', type: '' }],
    });
  });

  it('falls back to application-name, and posts even when the page says nothing', () => {
    expect(parsePageMeta(runInPage({ metas: { 'meta[name="application-name"]': 'Uniswap' } })[0])?.siteName).toBe('Uniswap');
    expect(parsePageMeta(runInPage({})[0])).toEqual({ siteName: null, title: null, icons: [] });
  });

  // Audit A2-L27: the app drops a message over 1 MiB unread. Its own stays small, and reads as the whole one would.
  it('sends only what the app reads: names to 512 characters, no icon address over 2,000', () => {
    const doc = {
      title: 'ｔ'.repeat(1_000_000),
      metas: { 'meta[property="og:site_name"]': `  ${'s'.repeat(509)}😀${'s'.repeat(1_000_000)}` },
      links: [
        { href: `data:image/png;base64,${'A'.repeat(3_000_000)}`, rel: 'icon' },
        { href: 'https://big.example/icon.png', rel: 'icon', sizes: '32x32', type: 'image/png' },
        { href: `https://big.example/${'p'.repeat(1981)}`, rel: 'apple-touch-icon' },
        { href: `https://big.example/${'p'.repeat(1980)}`, rel: 'apple-touch-icon' },
      ],
    };
    const raw: string[] = [];
    const [msg] = runInPage(doc, raw);
    expect(raw[0].length).toBeLessThan(16 * 1024);
    const m = msg as { siteName: string; title: string; icons: { href: string }[] };
    expect(m.title).toBe('ｔ'.repeat(512));
    // Never half of a pair: the emoji at the 512th place is left out whole.
    expect(m.siteName).toBe(`  ${'s'.repeat(509)}`);
    // The whole message, as a page sent it before: the app makes the same of both.
    const whole = { type: 'meta', siteName: doc.metas['meta[property="og:site_name"]'], title: doc.title, icons: doc.links.map((l) => ({ href: l.href, rel: l.rel, sizes: l.sizes ?? '', type: l.type ?? '' })) };
    expect(parsePageMeta(msg)).toEqual(parsePageMeta(whole));
    expect(parsePageMeta(msg)?.icons.map((i) => i.href)).toEqual(['https://big.example/icon.png', `https://big.example/${'p'.repeat(1980)}`]);
  });

  it('sends no rel, sizes or type over 100 characters, which the app reads as none all the same', () => {
    const huge = 'x'.repeat(1_000_000);
    const doc = {
      links: [
        { href: 'https://big.example/a.png', rel: `icon ${'x'.repeat(95)}`, sizes: `${'1'.repeat(98)}x1`, type: `image/${'p'.repeat(94)}` },
        { href: 'https://big.example/b.png', rel: `icon ${'x'.repeat(96)}`, sizes: `${'1'.repeat(99)}x1`, type: `image/${'p'.repeat(95)}` },
        ...Array.from({ length: 10 }, (_, i) => ({ href: `https://big.example/${i}.png`, rel: `icon ${huge}`, sizes: huge, type: huge })),
      ],
    };
    const raw: string[] = [];
    const [msg] = runInPage(doc, raw);
    expect(raw[0].length).toBeLessThan(16 * 1024);
    const icons = (msg as { icons: { href: string; rel: string; sizes: string; type: string }[] }).icons;
    // 100 characters are sent; 101 are not.
    expect(icons[0]).toEqual(doc.links[0]);
    expect(icons[1]).toEqual({ href: 'https://big.example/b.png', rel: '', sizes: '', type: '' });
    expect(icons.slice(2).every((l) => l.rel === '' && l.sizes === '' && l.type === '')).toBe(true);
    // The whole message, as a page sent it before: the app makes the same of both.
    const whole = { type: 'meta', siteName: '', title: '', icons: doc.links };
    expect(parsePageMeta(msg)).toEqual(parsePageMeta(whole));
  });
});

describe('cleanName', () => {
  it('makes one tidy line', () => {
    expect(cleanName('  JPYC \n EX\t')).toBe('JPYC EX');
    expect(cleanName('')).toBeNull();
    expect(cleanName('   ')).toBeNull();
    expect(cleanName(42)).toBeNull();
  });

  it('drops characters that hide or reorder text', () => {
    expect(cleanName('Uni‮swap​')).toBe('Uni swap');
  });

  it('cuts long names by characters, not bytes', () => {
    const long = cleanName('あ'.repeat(80));
    expect(Array.from(long ?? '')).toHaveLength(40);
    expect(long?.endsWith('…')).toBe(true);
    expect(cleanName('😀'.repeat(41))?.endsWith('😀…')).toBe(true);
  });

  // Audit A2-L27 (PoC G02-03-code/metaCost.test.ts): a page's name of millions of characters was worked over whole,
  // speaksAsWallet included, before 40 of them were kept.
  it('reads no more than the first 512 characters of a name, however long', () => {
    wallet.mockClear();
    expect(cleanName('あ'.repeat(4_000_000))).toBe(`${'あ'.repeat(39)}…`);
    expect(wallet).toHaveBeenCalledTimes(1);
    expect((wallet.mock.calls[0][0] as string).length).toBeLessThanOrEqual(512);
    // Still never a name that speaks as the wallet.
    expect(cleanName(`EthPay ${'あ'.repeat(4_000_000)}`)).toBeNull();
  });

  it('never keeps half of a pair where it cuts', () => {
    expect(nameHead('a'.repeat(511) + '😀😀')).toBe('a'.repeat(511));
    expect(nameHead('a'.repeat(510) + '😀😀')).toBe('a'.repeat(510) + '😀');
    expect(nameHead('a'.repeat(512) + '😀')).toBe('a'.repeat(512));
    expect(nameHead('😀'.repeat(300))).toBe('😀'.repeat(256));
    // Short ones are kept as they are, whatever they end with.
    expect(nameHead('a\ud83d')).toBe('a\ud83d');
    wallet.mockClear();
    cleanName(' '.repeat(490) + 'b'.repeat(21) + '😀'.repeat(5));
    expect(wallet).toHaveBeenCalledWith('b'.repeat(21));
  });
});

describe('parsePageMeta', () => {
  it('only reads messages of its own kind', () => {
    expect(parsePageMeta({ type: 'request', id: 1 })).toBeNull();
    expect(parsePageMeta(null)).toBeNull();
    expect(parsePageMeta('meta')).toBeNull();
  });

  it('trusts nothing beyond the shape', () => {
    const m = parsePageMeta({
      type: 'meta',
      siteName: { toString: () => 'x' },
      title: 'T',
      icons: [null, 7, { href: 5 }, { href: 'x'.repeat(2001), rel: 'icon' }, { href: 'https://a.example/i.png', rel: 9, sizes: '1x1' }, ...new Array(30).fill({ href: 'https://a.example/more.png', rel: 'icon' })],
    });
    expect(m?.siteName).toBeNull();
    expect(m?.icons.length).toBeLessThanOrEqual(12);
    expect(m?.icons[0]).toEqual({ href: 'https://a.example/i.png', rel: '', sizes: '1x1', type: '' });
  });
});

describe('pickSiteName', () => {
  const meta = (siteName: string | null, title: string | null): PageMeta => ({ siteName, title, icons: [] });

  it("takes the site's own name first", () => {
    expect(pickSiteName(meta('JPYC EX', 'ログイン | JPYC EX'), 'old', false)).toBe('JPYC EX');
  });

  it('takes a page title only on the front page, or when nothing is known yet', () => {
    expect(pickSiteName(meta(null, 'Uniswap Interface'), null, false)).toBe('Uniswap Interface');
    expect(pickSiteName(meta(null, 'Swap | Uniswap'), 'Uniswap Interface', false)).toBe('Uniswap Interface');
    expect(pickSiteName(meta(null, 'Uniswap'), 'Uniswap Interface', true)).toBe('Uniswap');
    expect(pickSiteName(meta(null, null), 'Kept', true)).toBe('Kept');
  });
});

describe('tabName: the one name a tab goes by (tab tree, address sheet, bookmark)', () => {
  const url = 'https://bitcoinu.org/game/?block=5&group=6';
  it("the page's title, else its site's name, else its host", () => {
    expect(tabName('グループ5-6 | COINU', 'COINU', url)).toBe('グループ5-6 | COINU');
    expect(tabName('', 'COINU', url)).toBe('COINU');
    expect(tabName(undefined, null, url)).toBe('bitcoinu.org');
    expect(tabName(undefined, undefined, 'about:blank')).toBe('');
  });

  it('cleaned as any name: never a name that speaks as the wallet', () => {
    expect(tabName('EthPay', null, url)).toBe('bitcoinu.org');
    expect(tabName(' a \n b ', null, url)).toBe('a b');
  });
});
