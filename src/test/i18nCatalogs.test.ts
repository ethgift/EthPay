/**
 * Every text on a screen goes through t() / tr() / msg(), and every language's catalog has each of them, with the
 * same `{slots}` (docs/I18N.md). scripts/i18n.js reads the code as these tests do.
 */
import { catalogOf, LANGUAGES, type Language } from '@/i18n';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const i18n = require('../../scripts/i18n.js') as {
  readAll(): { rel: string; keys: { key: string; at: string }[]; left: { at: string; text: string }[]; bad: { at: string; why: string }[] }[];
  slots(text: unknown): string[];
};

const files = i18n.readAll();
const keys = new Map<string, string[]>();
for (const f of files) for (const { key, at } of f.keys) keys.set(key, [...(keys.get(key) ?? []), at]);
const others = LANGUAGES.filter((l): l is Exclude<Language, 'ja'> => l !== 'ja');

describe('the texts on screens', () => {
  it('leaves no Japanese outside t(), tr() and msg()', () => {
    expect(files.flatMap((f) => f.left.map((l) => `${l.at}  ${l.text}`))).toEqual([]);
  });

  it('gives msg() its text', () => {
    expect(files.flatMap((f) => f.bad.map((b) => `${b.at}  ${b.why}`))).toEqual([]);
  });

  it('finds the texts', () => {
    expect(keys.size).toBeGreaterThan(1000);
  });
});

describe.each(others)('the %s catalog', (lang) => {
  const cat = catalogOf(lang);

  it('has every text', () => {
    expect([...keys.keys()].filter((k) => !(k in cat))).toEqual([]);
  });

  it('has no text the code no longer uses', () => {
    expect(Object.keys(cat).filter((k) => !keys.has(k))).toEqual([]);
  });

  it('keeps each text’s slots', () => {
    const wrong = Object.entries(cat).filter(([k, v]) => JSON.stringify(i18n.slots(k)) !== JSON.stringify(i18n.slots(v)));
    expect(wrong.map(([k]) => k)).toEqual([]);
  });

  it('gives every plural text an "other" form, and no empty text', () => {
    const wrong = Object.entries(cat).filter(([, v]) => (typeof v === 'string' ? !v.trim() : !v.other?.trim()));
    expect(wrong.map(([k]) => k)).toEqual([]);
  });

  it('keeps no Japanese kana', () => {
    // Chinese shares the kanji; kana in a translation is a text left untranslated.
    const wrong = Object.entries(cat).filter(([, v]) => /[぀-ヿ]/.test(JSON.stringify(v)));
    expect(wrong.map(([k]) => k)).toEqual([]);
  });
});
