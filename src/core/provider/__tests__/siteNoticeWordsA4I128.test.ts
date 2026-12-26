/**
 * A4-I128 (docs/security/AUDIT_2026-12-23.md): the wallet says 「12の単語」 on its own screens, and a site's notice could
 * say the same in Japanese, while the six translations of the sentence were refused; and in German, French and Italian
 * only one form of the words for the private key, the password and the recovery phrase was refused. D123: a site may
 * not use the words the wallet itself writes for its secrets. Rewording still gets past (D169).
 */
import { cleanName } from '@/core/browser/siteMeta';
import { parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';

const { readdirSync } = jest.requireActual('fs') as { readdirSync(path: string): string[] };
const LANGUAGES = readdirSync('src/i18n/catalogs').map((f) => f.replace('.json', ''));
const CATALOGS = Object.fromEntries(LANGUAGES.map((l) => [l, jest.requireActual(`@/i18n/catalogs/${l}.json`) as Record<string, string>]));

const NOW = 1_800_000_000_000;
const passes = (words: string) => [
  parseNoticeRequest({ title: 'お知らせ', body: words }) !== null,
  parseTimerRequest({ timers: [{ at: NOW + 3_600_000, title: words }] }, NOW) !== null,
  cleanName(words) !== null,
];

describe('A4-I128: the wallet’s words for its secrets, in the forms it writes them', () => {
  it.each([
    '12の単語をもう一度入れてください',
    '12個の単語を確認',
    '１２ の 単語',
    '24の言葉を入れる',
    'あなたの24のことば',
    '12単語の確認',
    'Gib deinen privaten Schlüssel ein',
    'Eingabe des privaten Schlüssels nötig',
    'Deine private Schlüssel prüfen',
    'Privatschlüssel bestätigen',
    'Confirmez vos clés privées',
    'Vos mots de passe ont expiré',
    'Vos phrases de récupération',
    'Conferma le tue chiavi private',
    'Le tue frasi di recupero',
  ])('refused: %s', (words) => {
    expect(passes(words)).toEqual([false, false, false]);
  });

  it.each([
    '2024の言葉',
    '112の単語',
    '12月の言葉',
    '120の単語を覚えた',
    '今日の10の単語',
    'バックアップ未完了',
    'Un schlüsselfertiges Haus, privat',
    'Vos mots et vos photos',
    'Le chiavi di casa',
  ])('as before: %s', (words) => {
    expect(passes(words)).toEqual([true, true, true]);
  });

  // What the wallet writes itself of its words, keys, passwords and PIN, in every language: a new way of saying it on a screen has to be listed too.
  const SECRETS = /ひみつの(?:言葉|ことば)|秘密鍵|(?:12|24)個?の?(?:単語|言葉|ことば)|(?:12|24)語|パスワード|暗証番号/; // i18n: skip
  const said = Object.keys(CATALOGS.de).filter((ja) => SECRETS.test(ja));

  it('the sentences of the app that name them are found', () => {
    expect(said.length).toBeGreaterThan(40);
    expect(LANGUAGES).toHaveLength(6);
  });

  it('in Japanese', () => {
    expect(said.filter((ja) => !speaksAsWallet(ja))).toEqual([]);
  });

  it.each(LANGUAGES)('in %s', (l) => {
    expect(said.filter((ja) => CATALOGS[l][ja] && !speaksAsWallet(CATALOGS[l][ja])).map((ja) => `${ja} → ${CATALOGS[l][ja]}`)).toEqual([]);
  });
});
