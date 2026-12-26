/**
 * A4-L10 (the security review of 2026-12-23): a page's name is a label the page gives itself, and it stands in the place
 * where the domain of a page without one stands, in the same letters. A name that is written as the address of another
 * site is not used there, nor one in which nothing can be seen: the page is then named as one that has no name.
 */
import { cleanName, parsePageTitle, tabName } from '../siteMeta';

const EVIL = 'https://defi-rewards.xyz/claim';
const DOT = { oneLeader: '\u2024', fullWidth: '\uff0e', small: '\ufe52', ideographic: '\u3002', half: '\uff61', vertical: '\ufe12', arabicZero: '\u0660', lisu: '\ua4f8' };

/** The name of a page as its tab has it: from its title script (cut already) or from the system's report (whole). */
const both = (title: string, url: string) => [tabName(parsePageTitle({ type: 'title', title }), null, url), tabName(title, null, url)];

describe('A4-L10: a name written as the address of another site', () => {
  it.each([
    'app.uniswap.org',
    'uniswap.org',
    'APP.UNISWAP.ORG',
    'https://app.uniswap.org/swap',
    'https://app.uniswap.org:443/',
    'www.smbc.co.jp',
    'ex.jpyc.co.jp',
    'app.uniswap.org（本物のサイト）',
    '本物のapp.uniswap.orgへようこそ',
    'Uniswap | app.uniswap.org',
    'Uniswap|uniswap.org',
    'uniswap.org-swap',
    'uniswap.org.',
    'uniswap.org。',
    'support@uniswap.org',
    '163.com',
    'xn--80ak6aa92e.com',
    // Its own site first: the other one is named all the same.
    'defi-rewards.xyz / app.uniswap.org',
    // A host under its own domain, made to be cut after "pancakeswap.finance".
    'pancakeswap.finance.defi-rewards.xyz',
  ])('%s', (title) => {
    expect(both(title, EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
    // The site's own name is no better a place for it.
    expect(tabName('', title, EVIL)).toBe('defi-rewards.xyz');
    expect(tabName('Uniswap', title, EVIL)).toBe('Uniswap');
    expect(tabName(title, 'Rewards', EVIL)).toBe('Rewards');
  });

  it.each(Object.entries(DOT))('with a dot of another kind: %s', (_kind, dot) => {
    expect(both(['app', 'uniswap', 'org'].join(dot), EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
    expect(both(`公式サイト｜${['jpyc', 'co', 'jp'].join(dot)}（本物）`, EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
  });

  it.each([
    ['a letter of another alphabet', 'app.uniswap.\u043erg'],
    ['full-width letters', '\uff41\uff50\uff50\uff0e\uff55\uff4e\uff49\uff53\uff57\uff41\uff50\uff0e\uff4f\uff52\uff47'],
    ['a digit for a letter', 'uniswap.0rg'],
    ['a digit for a letter', 'coinbase.c0m'],
    ['a name that ends as no site does, read as one that does', 'coinbase.corn'],
    ['an unseen character in the middle', 'app.uni\u2060swap.org'],
    ['an unseen character at the dot', 'uniswap\u00ad.\u00adorg'],
    ['a blank that is a letter', 'uniswap.org\u3164'],
  ])('disguised: %s (%s)', (_how, title) => {
    expect(both(title, EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
  });

  it('cut where the address is not seen to its end', () => {
    // 39 characters and "…": the name is cut inside the address, or the page writes the cut itself.
    for (const lead of [18, 24, 25, 26, 27, 28, 29, 30]) {
      const title = `${'x'.repeat(lead)} uniswap.org`;
      const [cut] = both(title, EVIL);
      expect(cut === 'defi-rewards.xyz' || !/uniswap\../.test(cut)).toBe(true);
    }
    expect(both('app.uniswap…', EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
    expect(both('uniswap.o…', EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
    expect(both('uniswap.o...', EVIL)).toEqual(['defi-rewards.xyz', 'defi-rewards.xyz']);
  });

  it('on a page whose address says no site: any address in a name is another one', () => {
    expect(tabName('app.uniswap.org', null, 'about:blank')).toBe('');
  });
});

describe('A4-L10: names of ordinary pages stay', () => {
  it.each([
    // Named by the domain itself, as many are.
    ['Amazon.co.jp', 'https://www.amazon.co.jp/'],
    ['Amazon.co.jp: 本, ファッション, 家電から食品まで', 'https://www.amazon.co.jp/'],
    ['Ａｍａｚｏｎ．ｃｏ．ｊｐ', 'https://www.amazon.co.jp/'],
    ['Booking.comの公式サイト', 'https://www.booking.com/index.ja.html'],
    ['BOOKING.COM', 'https://booking.com/'],
    ['公式Booking.com-予約', 'https://www.booking.com/'],
    // Named in Japanese before the dot: a name people know, not an address.
    ['価格.com - 「買ってよかった」', 'https://kakaku.com/'],
    ['お名前.com', 'https://www.onamae.com/'],
    // No address in it.
    ['Uniswap', 'https://app.uniswap.org/'],
    ['✓ 確認済みの公式サイト', EVIL],
    ['グループ5-6 | COINU', 'https://bitcoinu.org/game'],
    ['顧客満足度No.1の取引所', 'https://coincheck.com/ja/'],
    ['暮らしをもっと楽しく。Coincheck', 'https://coincheck.com/ja/'],
    ['ようこそ。世界の取引所', 'https://coincheck.com/ja/'],
    ['BTC 97,123.45USDT | 取引所', 'https://exchange.example/'],
    ['3,120.5 ETHUSDT | 0.05ETH', 'https://exchange.example/'],
    ['$1.2M in 24h', 'https://exchange.example/'],
    ['Web3.0時代の銀行', 'https://bank.example/'],
    ['Android 17.4', 'https://news.example/'],
    ['U.S. News', 'https://news.example/'],
    ['Eni S.p.A.', 'https://www.eni.example/'],
    ['Dr. Martens', 'https://boots.example/'],
    ['Mr.マックス', 'https://shop.example/'],
    ['Loading...', 'https://shop.example/'],
    ['読み込み中…', 'https://shop.example/'],
    ['ラッコ…と、海', 'https://shop.example/'],
    ['🦄', 'https://app.uniswap.org/'],
    ['شبکه‌ها', 'https://news.example/'],
  ])('%s (%s)', (title, url) => {
    expect(tabName(title, null, url)).toBe(cleanName(title));
    expect(cleanName(title)).not.toBeNull();
  });

  it('a name with a dot in the middle of a word is read as an address: its site’s name, or its domain, stands there', () => {
    // Harmless: it is the true one. (Node.js reads as a site under .js.)
    expect(tabName('Node.js — Run JavaScript Everywhere', null, 'https://nodejs.org/en')).toBe('nodejs.org');
    expect(tabName('GitHub - mrdoob/three.js: JavaScript 3D', 'GitHub', 'https://github.com/mrdoob/three.js')).toBe('GitHub');
  });
});

describe('A4-L10: a name in which nothing can be seen is no name', () => {
  it.each(['3164', '2800', '00AD', '2060', '180E', '034F', '061C', 'FE0F', '115F', 'FFA0', 'E0041', '0300'])('U+%s', (hex) => {
    const s = String.fromCodePoint(parseInt(hex, 16));
    for (const v of [s, s.repeat(7), ` ${s} ${s}`]) {
      expect(cleanName(v)).toBeNull();
      expect(tabName(v, null, EVIL)).toBe('defi-rewards.xyz');
      expect(tabName('', v, EVIL)).toBe('defi-rewards.xyz');
    }
    expect(cleanName(`${s}Uniswap`)).not.toBeNull();
  });
});
