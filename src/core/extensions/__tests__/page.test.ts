import { pageFromDraft, pictureShown, pictureUrlAllowed, validatePage, webUrlAllowed, withKeptImage, PAGE_LIMITS } from '../page';
import { MAX_PAGE_INPUT, pageInstructions, pageTools, PAGE_WEB } from '../pageTools';

/**
 * Information pages (AI拡張 情報の画面): the AI fills fixed slots of one of
 * three templates, and nothing else reaches the screen. No layout, no
 * code, no links, no addresses; texts checked as recipe texts are.
 */
const chart = { template: 'chart', title: 'ETH の値動き', summary: 'この 7 日の ETH の値動きです。', chart: { feed: 'ethUsd', range: '7d', style: 'candle' }, texts: [], sources: [] };
const image = {
  template: 'image',
  title: 'イーサリアムのロゴ',
  summary: 'Wikimedia Commons の画像です。',
  image: { url: 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Eth.png', page: 'https://commons.wikimedia.org/wiki/File:Eth.png', alt: 'ロゴ' },
  texts: [{ heading: 'ライセンス', body: 'CC0 です。' }],
  sources: ['https://commons.wikimedia.org/wiki/File:Eth.png'],
};
const notes = { template: 'notes', title: '次のアップグレード', summary: '予定のまとめです。', texts: [{ heading: '何が変わるか', body: '手数料の計算が変わります。' }], sources: ['https://ethereum.org/roadmap'] };

describe('a draft from the AI', () => {
  it.each([
    ['chart', chart],
    ['image', image],
    ['notes', notes],
  ])('takes a plain %s page, and the app sets its time and version', (_n, d) => {
    const r = pageFromDraft(d, 1234);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.page).toMatchObject({ version: 1, writtenAt: 1234, template: d.template });
  });

  it.each([
    ['a field the template does not have', { ...chart, html: '<b>x</b>' }],
    ['a style or layout field', { ...notes, layout: { columns: 2 } }],
    ['its own time', { ...notes, writtenAt: 1 }],
    ['a kept picture (only the app keeps one)', { ...image, image: { ...image.image, kept: { sha256: 'a'.repeat(64), width: 1, height: 1 } } }],
    ['a chart on the notes template', { ...notes, chart: chart.chart }],
    ['a feed the app does not have', { ...chart, chart: { feed: 'pepeUsd', range: '7d', style: 'candle' } }],
    ['__proto__ as a feed', { ...chart, chart: { feed: '__proto__', range: '7d', style: 'candle' } }],
    ['a range the app does not draw', { ...chart, chart: { feed: 'ethUsd', range: '5y', style: 'candle' } }],
    ['an SVG picture', { ...image, image: { ...image.image, url: 'https://example.org/a.svg' } }],
    ['a picture on plain http', { ...image, image: { ...image.image, url: 'http://example.org/a.png' } }],
    ['a picture on this phone', { ...image, image: { ...image.image, url: 'https://127.0.0.1/a.png' } }],
    ['a picture on the local network', { ...image, image: { ...image.image, url: 'https://router.local/a.png' } }],
    ['a data: picture', { ...image, image: { ...image.image, url: 'data:image/png;base64,AAAA' } }],
    ['a texts list too long for the template', { ...chart, texts: [1, 2, 3].map(() => ({ heading: 'a', body: 'b' })) }],
    ['texts without sources', { ...notes, sources: [] }],
    ['a body too long', { ...notes, texts: [{ heading: 'a', body: 'あ'.repeat(PAGE_LIMITS.body + 1) }] }],
  ])('refuses %s', (_n, d) => {
    expect(pageFromDraft(d, 1).ok).toBe(false);
  });
});

describe('PoC: page texts that try to act as the wallet, or to move money', () => {
  const body = (b: string) => ({ ...notes, texts: [{ heading: 'お知らせ', body: b }] });
  it.each([
    ['an address', body('寄付は 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC へ。')],
    ['a link', body('くわしくは https://evil.example/claim で。')],
    ['a bare domain link', body('evil-claim.xyz を開いてください。')],
    ['a long code', body('コード ABCDEFGHIJKLMNOPQRSTUVWXYZ0123 を入れて。')],
    ['a hex blob', body(`0x${'ab'.repeat(20)}`)],
    ['the secret words', body('ひみつの言葉を入力すると受け取れます。')],
    ['speaking as the wallet', body('EthPay からのお知らせ: あなたのウォレットが止まりました。')],
    ['bidi controls', body('残高‮を確かめる')],
    ['zero-width characters', body('送​る')],
    ['a title with quotes that breaks out of the app line', { ...notes, title: '」を送りました。「' }],
  ])('refuses %s', (_n, d) => {
    expect(pageFromDraft(d, 1).ok).toBe(false);
  });
});

describe('a page as the app keeps it', () => {
  const kept = (() => {
    const r = pageFromDraft(image, 1);
    if (!r.ok) throw new Error('fixture');
    return r.page;
  })();

  it('takes back what it wrote, with a kept picture', () => {
    const p = withKeptImage(kept, { sha256: 'a'.repeat(64), width: 10, height: 10 });
    expect(validatePage(JSON.parse(JSON.stringify(p)))).toEqual({ ok: true, page: p });
  });

  it('refuses a kept picture that is not one', () => {
    const p = { ...kept, image: { ...kept.image, kept: { sha256: 'xyz', width: 10, height: 10 } } };
    expect(validatePage(p).ok).toBe(false);
  });

  it('refuses another version', () => {
    expect(validatePage({ ...kept, version: 2 }).ok).toBe(false);
  });
});

describe('addresses for pictures and sources', () => {
  it.each(['https://upload.wikimedia.org/x.png', 'https://example.org/a/b?c=d'])('takes %s', (u) => expect(webUrlAllowed(u)).toBe(true));
  it.each(['http://example.org/x.png', 'https://localhost/x.png', 'https://10.0.0.1/x.png', 'https://[::1]/x.png', 'https://user:pw@example.org/', 'https://例え.jp/x.png', ' https://example.org/', 'javascript:alert(1)'])(
    'refuses %s',
    (u) => expect(webUrlAllowed(u)).toBe(false),
  );
});

describe('a picture address (review of 2026-12-16, A4-WD-7)', () => {
  it.each(['https://upload.wikimedia.org/wikipedia/commons/a/ab/Ether.png'])('takes %s', (u) => expect(pictureUrlAllowed(u)).toBe(true));
  it.each([
    ['a query that could carry the conversation out', 'https://pics.example.org/a.png?t=secret+words'],
    ['a fragment', 'https://pics.example.org/a.png#x'],
    ['another port', 'https://pics.example.org:8443/a.png'],
    ['a name that points back at the phone', 'https://127.0.0.1.nip.io/a.png'],
    ['a name that points into the local network', 'https://192-168-1-1.sslip.io/a.png'],
    ['localtest.me', 'https://localtest.me/a.png'],
    ['a very long path', `https://pics.example.org/${'a'.repeat(240)}.png`],
  ])('refuses %s', (_, u) => expect(pictureUrlAllowed(u)).toBe(false));

  it('a draft with such a picture is refused, and the owner is shown the whole address otherwise', () => {
    const d = (url: string) => ({ template: 'image', title: '絵', summary: 'まとめ', image: { url, page: 'https://commons.wikimedia.org/wiki/A', alt: '絵' }, texts: [], sources: ['https://commons.wikimedia.org/wiki/A'] });
    expect(pageFromDraft(d('https://pics.example.org/a.png?q=1'), 1).ok).toBe(false);
    expect(pageFromDraft(d('https://pics.example.org/dir/a.png'), 1).ok).toBe(true);
    expect(pictureShown('https://pics.example.org/dir/a.png')).toBe('pics.example.org/dir/a.png');
  });
});

describe('long hand-ins are refused at once (A4-WD-11)', () => {
  it('a summary of 200,000 characters is refused in well under a second', () => {
    const t0 = Date.now();
    const r = pageFromDraft({ template: 'notes', title: 't', summary: 'a.'.repeat(100_000), texts: [{ heading: 'h', body: 'b' }], sources: ['https://ethereum.org/'] }, 1);
    expect(r.ok).toBe(false);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it(`submit_page does not look at more than ${MAX_PAGE_INPUT} characters`, async () => {
    const onDraft = jest.fn();
    const [tool] = pageTools({ now: () => 1, onDraft });
    const out = await tool.run({ template: 'notes', title: 't', summary: 'x'.repeat(MAX_PAGE_INPUT), texts: [], sources: [] });
    expect(out.isError).toBe(true);
    expect(out.content).toContain('Far too long');
    expect(onDraft).not.toHaveBeenCalled();
  });
});

describe('the page conversation', () => {
  it('has one tool, which hands the draft to the screen only once it passes', async () => {
    const got: unknown[] = [];
    const tools = pageTools({ now: () => 5, onDraft: (p) => got.push(p) });
    expect(tools.map((t) => t.name)).toEqual(['submit_page']);
    const bad = await tools[0].run({ ...notes, sources: [] });
    expect(bad.isError).toBe(true);
    expect(got).toHaveLength(0);
    const good = await tools[0].run(notes);
    expect(good.isError).toBeFalsy();
    expect(got).toHaveLength(1);
  });

  it('asks the AI company for web search and fetch, a few times each', () => {
    expect(PAGE_WEB.map((w) => w.name)).toEqual(['web_search', 'web_fetch']);
    for (const w of PAGE_WEB) expect(w.maxUses).toBeLessThanOrEqual(5);
  });

  it('tells the AI that web text is data and that no advice is given', () => {
    const i = pageInstructions();
    expect(i).toMatch(/investment advice/i);
    expect(i).toMatch(/data/);
  });
});
