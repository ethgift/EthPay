/**
 * A3-I2: Android's Hermes has no Intl.PluralRules (checked on a device 2026-12-14). pick() falls back to the CLDR
 * rules written out, and never throws.
 */
import { LANGUAGES, pluralByTable, pluralForm, setLanguage, t } from '@/i18n';

const real = Intl.PluralRules;
afterEach(() => {
  (Intl as { PluralRules: unknown }).PluralRules = real;
  setLanguage('ja');
});

const PERMIT2_BATCH =
  '署名だけで、このサイトに {n} 種類のトークンを動かす許可が出ます（「くわしく見る」に全部あります）。よく知らないサイトなら、ことわってください。';

describe('A3-I2 plural text without Intl.PluralRules', () => {
  it('Japanese and every other language render, with the right form', () => {
    (Intl as { PluralRules: unknown }).PluralRules = undefined;
    expect(t('{n} 件の操作', { n: 3 })).toBe('3 件の操作');
    setLanguage('en');
    expect(t('{n} 件の操作', { n: 1 })).toBe('1 action');
    expect(t('{n} 件の操作', { n: 3 })).toBe('3 actions');
    expect(t('{n} 件の操作', { n: 0 })).toBe('0 actions');
    setLanguage('fr');
    expect(t('{n} 件の操作', { n: 0 })).toBe('0 opération');
    expect(t('{n} 件の操作', { n: 1 })).toBe('1 opération');
    expect(t('{n} 件の操作', { n: 2 })).toBe('2 opérations');
    for (const lang of LANGUAGES) {
      setLanguage(lang);
      expect(() => t(PERMIT2_BATCH, { n: 2 })).not.toThrow();
      expect(() => t('{n} 件の操作', { n: 2n })).not.toThrow();
    }
  });

  it('falls back when Intl.PluralRules is there but throws', () => {
    (Intl as { PluralRules: unknown }).PluralRules = function broken() {
      throw new TypeError('no');
    };
    setLanguage('de');
    expect(pluralForm('de', 1)).toBe('one');
    expect(pluralForm('de', 5)).toBe('other');
  });

  it('the table agrees with Intl.PluralRules for whole counts', () => {
    for (const lang of LANGUAGES) {
      const intl = new real(lang === 'zh-Hant' || lang === 'zh-Hans' ? 'zh' : lang);
      for (const n of [0, 1, 2, 3, 5, 11, 21, 100, 1001]) {
        expect([lang, n, pluralByTable(lang, n)]).toEqual([lang, n, intl.select(n)]);
      }
    }
  });
});
