import { catalogOf } from '@/i18n';

import { GUIDE, guideIndex, labelsFor, MAX_READ, readGuide, searchGuide } from '../guide';
import data from '../guide.json';
import { MAX_SECTION, parseGuide } from '../parse';
import { guideInstructions, guideTools } from '../tools';

const { readdirSync, readFileSync } = jest.requireActual('fs') as {
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
};

const DIR = 'docs/guide';
const files = () =>
  readdirSync(DIR)
    .filter((n) => /^\d\d-[a-z0-9-]+\.md$/.test(n))
    .map((name) => ({ name, text: readFileSync(`${DIR}/${name}`, 'utf8') }));

describe('the guide the app carries', () => {
  it('follows the format, and the app carries what docs/guide says (run `npm run guide` after changing it)', () => {
    const { sections, problems } = parseGuide(files());
    expect(problems).toEqual([]);
    expect(sections.length).toBeGreaterThan(30);
    expect(data).toEqual(JSON.parse(JSON.stringify({ sections })));
  });

  it('every label it quotes in 「」 is a text of the app, so the AI names what the user really sees', () => {
    // The app's texts: the Japanese keys of the translations, and the Japanese written in the code (the screens not
    // translated yet). Spaces and line breaks are left out on both sides.
    const flat = (s: string) => s.replace(/\s|\\n/g, '');
    const keys = new Set(Object.keys(catalogOf('en')).map(flat));
    const code: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        if (n === '__tests__' || n === '__fixtures__' || n === '__poc__') continue;
        const p = `${dir}/${n}`;
        if (/\.(ts|tsx)$/.test(n)) code.push(readFileSync(p, 'utf8'));
        else if (!n.includes('.')) walk(p);
      }
    };
    walk('src');
    const source = flat(code.join('\n'));
    const missing: string[] = [];
    for (const s of GUIDE) {
      for (const m of s.body.matchAll(/「([^」\n]{1,200})」/g)) {
        const label = flat(m[1]);
        // A label with a value in it is written with the value as {…} (or …), and a title drawn from several pieces
        // with spaces between them: each piece around the values must be a text of the app.
        const parts = m[1]
          .split(/\{[^}]*\}|…|\s+/)
          .map(flat)
          .filter((x) => x.length >= 2);
        const known = keys.has(label) || source.includes(label) || (parts.length > 0 && parts.every((x) => source.includes(x)));
        if (!known) missing.push(`${s.id}: 「${m[1]}」`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('names no audit numbers, files or functions of the app', () => {
    const bad = GUIDE.filter((s) => /\b(A\d-[A-Z]+-?\d+|R\d-L\d+|L\d{1,3}\b|D\d{2,3}\b)|\.tsx?\b|src\//.test(s.body + s.summary + s.heading)).map((s) => s.id);
    expect(bad).toEqual([]);
  });
});

describe('the parser', () => {
  it('reads sections, and refuses what breaks the format', () => {
    const ok = parseGuide([{ name: '10-a.md', text: '# 部\n\n## 見出し {#one}\n要約：何が書いてあるか\n\n本文\n\n## 次 {#two}\n\n要約：次\n本文2\n' }]);
    expect(ok.problems).toEqual([]);
    expect(ok.sections).toEqual([
      { id: 'one', part: '部', heading: '見出し', summary: '何が書いてあるか', body: '本文' },
      { id: 'two', part: '部', heading: '次', summary: '次', body: '本文2' },
    ]);
    const bad = parseGuide([
      { name: '10-a.md', text: 'no title' },
      { name: '20-b.md', text: '# 部\nloose text\n## 見出し {#one}\n本文' },
      { name: '30-c.md', text: `# 部\n## A {#one}\n要約：x\n${'あ'.repeat(MAX_SECTION + 1)}\n## B {#Bad}\n要約：y\nz` },
    ]);
    expect(bad.problems.join('\n')).toMatch(/first line/);
    expect(bad.problems.join('\n')).toMatch(/text before the first section/);
    expect(bad.problems.join('\n')).toMatch(/no "要約："/);
    expect(bad.problems.join('\n')).toMatch(/used twice/);
    expect(bad.problems.join('\n')).toMatch(/split it/);
    expect(bad.problems.join('\n')).toMatch(/## heading \{#id\}/);
  });
});

describe('reading it, a section at a time', () => {
  it('the list has every section once, and no section body', () => {
    const index = guideIndex();
    for (const s of GUIDE) expect(index).toContain(`- ${s.id}: ${s.heading}`);
    expect(index.length).toBeLessThan(GUIDE.reduce((n, s) => n + s.body.length, 0) / 5);
  });

  it('reads the sections asked for, whole; says which ids are not there', () => {
    const [a, b] = GUIDE;
    const r = readGuide([a.id, b.id, 'no-such'], 'ja');
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain(a.body);
    expect(r.content).toContain(b.body);
    expect(r.content).toContain('No such section: no-such');
    expect(readGuide(['no-such'], 'ja').isError).toBe(true);
  });

  it("gives the labels it quotes as the user sees them in their language, and none in Japanese", () => {
    const key = Object.keys(catalogOf('de')).find((k) => k === '送る') ?? Object.keys(catalogOf('de'))[0];
    const de = catalogOf('de')[key];
    expect(labelsFor(`「${key}」を押す。「アプリにない文」`, 'de')).toEqual([`「${key}」 = 「${typeof de === 'string' ? de : de.other}」`]);
    expect(labelsFor(`「${key}」`, 'ja')).toEqual([]);
  });

  it('also for a label with a line break (written "\\n", as in the code) or with 「」 inside it', () => {
    const de = catalogOf('de');
    const show = (k: string) => {
      const v = de[k];
      return (typeof v === 'string' ? v : v.other).replace(/\n/g, '\\n');
    };
    const broken = Object.keys(de).find((k) => k.includes('\n') && !k.includes('「'))!;
    const nested = Object.keys(de).find((k) => k.includes('「') && !k.includes('\n'))!;
    const written = broken.replace(/\n/g, '\\n');
    expect(labelsFor(`「${written}」と「${nested}」`, 'de')).toEqual([`「${written}」 = 「${show(broken)}」`, `「${nested}」 = 「${show(nested)}」`]);
  });

  it('finds sections by words', () => {
    const s = GUIDE.find((x) => x.heading.length >= 2)!;
    expect(searchGuide(s.heading, 'ja').content).toContain(s.id);
    expect(searchGuide('   ', 'ja').isError).toBe(true);
  });

  it('the tools check what the AI sends', async () => {
    const [read, search] = guideTools({ language: () => 'en' });
    expect((await read.run({ ids: 'x' })).isError).toBe(true);
    expect((await read.run({ ids: Array.from({ length: MAX_READ + 1 }, () => GUIDE[0].id) })).isError).toBe(true);
    expect((await read.run({ ids: [GUIDE[0].id] })).content).toContain(GUIDE[0].body);
    expect((await search.run({ query: 'x'.repeat(201) })).isError).toBe(true);
    expect((await search.run(null)).isError).toBe(true);
  });

  it('the instructions carry the list, not the guide', () => {
    const text = guideInstructions({ index: guideIndex(), language: 'fr' });
    expect(text).toContain(guideIndex());
    expect(text).toContain('"fr"');
    for (const s of GUIDE.slice(0, 5)) expect(text).not.toContain(s.body);
  });
});
