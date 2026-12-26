import { createElement } from 'react';

import { groupThousands, parseTypedAmount } from '@/core/tokens/amount';
import { formatDate, formatMonthDay, formatMonthDayTime } from '@/i18n/dates';

import { groupMark, language, languageForPhone, LANGUAGES, msg, setLanguage, t, tr } from '../index';

afterEach(() => setLanguage('ja'));

describe('languageForPhone', () => {
  it('takes the first of the phone’s languages the app has', () => {
    expect(languageForPhone([{ languageCode: 'ko' }, { languageCode: 'de', regionCode: 'CH' }, { languageCode: 'en' }])).toBe('de');
  });

  it('falls back to English', () => {
    expect(languageForPhone([{ languageCode: 'ko' }, { languageCode: 'ms' }])).toBe('en');
    expect(languageForPhone([])).toBe('en');
  });

  it('tells the two Chinese scripts apart, by script and else by region', () => {
    expect(languageForPhone([{ languageCode: 'zh', languageScriptCode: 'Hant', regionCode: 'SG' }])).toBe('zh-Hant');
    expect(languageForPhone([{ languageCode: 'zh', languageScriptCode: 'Hans', regionCode: 'HK' }])).toBe('zh-Hans');
    expect(languageForPhone([{ languageCode: 'zh', regionCode: 'HK' }])).toBe('zh-Hant');
    expect(languageForPhone([{ languageCode: 'zh', regionCode: 'SG' }])).toBe('zh-Hans');
  });
});

describe('t', () => {
  it('gives the Japanese key back in Japanese, with its slots filled', () => {
    expect(language()).toBe('ja');
    expect(t('{n}分前に送りました', { n: 5 })).toBe('5分前に送りました');
  });

  it('leaves a slot with no value as it is', () => {
    expect(t('{n}分前に送りました')).toBe('{n}分前に送りました');
  });

  it('falls back to English, then to the Japanese, for a text a catalog lacks', () => {
    setLanguage('de');
    expect(t('どの言葉の表にもない文')).toBe('どの言葉の表にもない文');
  });

  it('marks a text with msg and gives it back as it is', () => {
    expect(msg('送る')).toBe('送る');
  });
});

describe('tr', () => {
  it('puts parts to draw into the text, in order', () => {
    const bold = createElement('b', null, '5 ETH');
    const out = tr('{amount} を送ります', { amount: bold });
    expect(out).toHaveLength(2);
    expect(out[1]).toBe(' を送ります');
  });
});

describe('amounts in other languages', () => {
  it('groups thousands with "’" where "," is the decimal mark, and keeps "." for decimals', () => {
    expect(groupThousands('1234567.5')).toBe('1,234,567.5');
    setLanguage('de');
    expect(groupMark()).toBe('’');
    expect(groupThousands('1234567.5')).toBe('1’234’567.5');
  });

  it('reads a typed "," as the decimal mark in Deutsch, Français and Italiano, and refuses "," with "."', () => {
    expect(parseTypedAmount('1,5', 2)).toBe(15n * 100n);
    setLanguage('fr');
    expect(parseTypedAmount('1,5', 2)).toBe(150n);
    expect(parseTypedAmount('1’000,5', 2)).toBe(100050n);
    expect(parseTypedAmount('1.000,5', 2)).toBeNull();
    expect(parseTypedAmount('1,000,5', 2)).toBeNull();
    expect(parseTypedAmount('2.25', 2)).toBe(225n);
  });
});

describe('dates', () => {
  const at = new Date(2026, 11, 24, 9, 5).getTime();

  it('keeps the Japanese forms', () => {
    expect(formatMonthDay(at)).toBe('12月24日');
    expect(formatDate(at)).toBe('2026年12月24日');
    expect(formatMonthDayTime(at)).toBe('12月24日 09:05');
  });

  it('writes other languages’ forms', () => {
    setLanguage('en');
    expect(formatMonthDay(at)).toBe('Dec 24');
    expect(formatDate(at)).toBe('Dec 24, 2026');
    setLanguage('de');
    expect(formatMonthDayTime(at)).toBe('24. Dez., 09:05');
  });

  it('A4-J249: what is no date throws in no language', () => {
    for (const lang of LANGUAGES) {
      setLanguage(lang);
      for (const odd of [1e300, NaN, Infinity]) for (const write of [formatMonthDay, formatDate, formatMonthDayTime]) expect(() => write(odd)).not.toThrow();
    }
  });
});
